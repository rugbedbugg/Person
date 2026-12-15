"""Sterile provider backends, offline (ADR 0020, C2).

No provider is called here: the sandboxed process is replaced by canned
outputs, except for the model-free sandbox self-check, which runs for real
where bubblewrap can.
"""

from __future__ import annotations

import json
import os
import shutil
import stat
import subprocess
from pathlib import Path
from typing import Any

import pytest
from person_cognition.deliberation import SterilityFailure
from person_cognition.deliberation import sterile as sterile_module
from person_cognition.deliberation.providers import (
    CODEX_DISABLED_FEATURES,
    BudgetExhausted,
    CallBudget,
    ClaudeCodeModel,
    CliModel,
    CodexModel,
    OpenAICompatibleModel,
)
from person_cognition.deliberation.sterile import Credential, Sandbox, SterilityError, self_check


@pytest.fixture
def credential(tmp_path: Path) -> Path:
    path = tmp_path / "credentials.json"
    path.write_text("{}", encoding="utf-8")
    return path


class Canned:
    """What the sandboxed CLI prints, per call, and what it was asked."""

    def __init__(self, *outputs: tuple[int, str, str] | type[BaseException]) -> None:
        self.outputs = list(outputs)
        self.argv: list[list[str]] = []
        self.stdin: list[str] = []

    def __call__(
        self, sandbox: Sandbox, argv: list[str], *, stdin: str, timeout_s: float
    ) -> subprocess.CompletedProcess[str]:
        self.argv.append(list(argv))
        self.stdin.append(stdin)
        output = self.outputs.pop(0)
        if isinstance(output, type):
            raise subprocess.TimeoutExpired(argv, timeout_s)
        code, stdout, stderr = output
        return subprocess.CompletedProcess(argv, code, stdout, stderr)


def lines(*events: dict[str, Any]) -> str:
    return "\n".join(json.dumps(event) for event in events)


ANSWER = {"assessment": {"summary": "ok", "premises": ["s1"]}}


def claude(tmp_path: Path, credential: Path, budget: int = 5) -> ClaudeCodeModel:
    return ClaudeCodeModel(
        model="claude-test",
        budget=CallBudget(budget),
        quarantine=tmp_path / "quarantine",
        credentials=credential,
    )


def codex(tmp_path: Path, credential: Path, budget: int = 5) -> CodexModel:
    return CodexModel(
        model="codex-test",
        budget=CallBudget(budget),
        quarantine=tmp_path / "quarantine",
        credentials=credential,
    )


CLAUDE_OK = lines(
    {"type": "system", "subtype": "init", "tools": [], "mcp_servers": [], "cwd": "/sandbox/work"},
    {
        "type": "result",
        "is_error": False,
        "structured_output": ANSWER,
        "usage": {"input_tokens": 9},
    },
)


def use(monkeypatch: pytest.MonkeyPatch, canned: Canned) -> Canned:
    def run(
        self: Sandbox, argv: list[str], *, stdin: str, timeout_s: float
    ) -> subprocess.CompletedProcess[str]:
        return canned(self, argv, stdin=stdin, timeout_s=timeout_s)

    monkeypatch.setattr(Sandbox, "run", run)
    # The canned process never runs, so a host without bubblewrap (CI) can
    # still test the adapters. Production fails closed without it.
    monkeypatch.setattr(sterile_module, "bubblewrap", lambda: "/nonexistent/bwrap")
    return canned


# ------------------------------------------------------------ Claude Code


def test_claude_is_invoked_with_every_capability_off_and_answers(
    tmp_path: Path, credential: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    canned = use(monkeypatch, Canned((0, CLAUDE_OK, "")))
    backend = claude(tmp_path, credential)
    response = backend.deliberate("INSTRUCTION", "CONTEXT", timeout_s=10)
    argv = canned.argv[0]
    for flag in (
        "-p",
        "--no-session-persistence",
        "--strict-mcp-config",
        "--disable-slash-commands",
    ):
        assert flag in argv, flag
    assert argv[argv.index("--tools") + 1] == ""
    assert argv[argv.index("--setting-sources") + 1] == ""
    assert argv[argv.index("--system-prompt") + 1] == "INSTRUCTION"
    assert "--bare" not in argv, "subscription auth needs OAuth"
    assert canned.stdin == ["CONTEXT"], "the context goes on stdin, alone"
    assert response.status == "answered" and json.loads(response.text) == ANSWER
    assert "sterile-v1" in response.backend_version
    assert backend.budget.completed == 1 and backend.budget.input_tokens == 9


@pytest.mark.parametrize(
    "event",
    [
        {"type": "system", "subtype": "init", "tools": ["Bash", "Read"], "mcp_servers": []},
        {"type": "system", "subtype": "init", "tools": [], "mcp_servers": [{"name": "x"}]},
        {"type": "system", "subtype": "init", "tools": [], "mcp_servers": [], "cwd": "/home/u"},
        {"type": "assistant", "message": {"content": [{"type": "tool_use", "name": "Read"}]}},
    ],
)
def test_a_claude_capability_where_none_may_exist_disables_the_backend(
    tmp_path: Path, credential: Path, monkeypatch: pytest.MonkeyPatch, event: dict[str, Any]
) -> None:
    canned = use(monkeypatch, Canned((0, lines(event), "")))
    backend = claude(tmp_path, credential)
    with pytest.raises(SterilityFailure) as raised:
        backend.deliberate("I", "C", timeout_s=10)
    assert backend.disabled is not None
    (quarantined,) = (tmp_path / "quarantine").iterdir()
    assert stat.S_IMODE(quarantined.stat().st_mode) == 0o600
    assert raised.value.output_sha256 and quarantined.name.startswith("sterility-failure-")
    with pytest.raises(SterilityFailure):
        backend.deliberate("I", "C", timeout_s=10)
    assert len(canned.argv) == 1 and backend.budget.attempted == 1, "nothing spawned once disabled"


@pytest.mark.parametrize(
    ("output", "reason"),
    [
        (
            (1, lines({"type": "result", "is_error": True, "result": "Usage limit reached"}), ""),
            "quota",
        ),
        ((1, "", "Error: not logged in. Please run /login"), "authentication"),
        ((1, "", "segfault"), "backend"),
        (subprocess.TimeoutExpired, "timeout"),
    ],
)
def test_claude_with_no_answer_is_typed_unavailability(
    tmp_path: Path,
    credential: Path,
    monkeypatch: pytest.MonkeyPatch,
    output: Any,
    reason: str,
) -> None:
    use(monkeypatch, Canned(output))
    response = claude(tmp_path, credential).deliberate("I", "C", timeout_s=10)
    assert response.status == "unavailable" and response.reason == reason


# ------------------------------------------------------------------ Codex


CODEX_OK = lines(
    {"type": "thread.started"},
    {"type": "item.completed", "item": {"type": "reasoning", "text": "private musing"}},
    {"type": "item.completed", "item": {"type": "agent_message", "text": json.dumps(ANSWER)}},
    {"type": "turn.completed", "usage": {"input_tokens": 5, "output_tokens": 7}},
)


def test_codex_is_ephemeral_with_every_extension_off_and_answers(
    tmp_path: Path, credential: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    canned = use(monkeypatch, Canned((0, CODEX_OK, "")))
    backend = codex(tmp_path, credential)
    response = backend.deliberate("INSTRUCTION", "CONTEXT", timeout_s=10)
    argv = canned.argv[0]
    for flag in ("--ephemeral", "--ignore-user-config", "--ignore-rules", "--json"):
        assert flag in argv, flag
    disabled = {argv[i + 1] for i, a in enumerate(argv) if a == "--disable"}
    assert disabled == set(CODEX_DISABLED_FEATURES) and "shell_tool" in disabled
    assert 'web_search="disabled"' in argv
    assert canned.stdin == ["INSTRUCTION\n\nCONTEXT"]
    assert response.status == "answered" and json.loads(response.text) == ANSWER
    assert backend.budget.output_tokens == 7


@pytest.mark.parametrize(
    "kind", ["command_execution", "mcp_tool_call", "web_search", "file_change", "todo_list"]
)
def test_a_codex_tool_event_is_a_sterility_failure_and_keeps_no_reasoning(
    tmp_path: Path, credential: Path, monkeypatch: pytest.MonkeyPatch, kind: str
) -> None:
    stream = lines(
        {"type": "item.completed", "item": {"type": "reasoning", "text": "private musing"}},
        {"type": "item.started", "item": {"type": kind, "command": "cat ~/.bashrc"}},
    )
    use(monkeypatch, Canned((0, stream, "")))
    backend = codex(tmp_path, credential)
    with pytest.raises(SterilityFailure) as raised:
        backend.deliberate("I", "C", timeout_s=10)
    assert raised.value.category == f"item_{kind}"
    (quarantined,) = (tmp_path / "quarantine").iterdir()
    assert "private musing" not in quarantined.read_text(encoding="utf-8")


def test_codex_over_quota_is_unavailable(
    tmp_path: Path, credential: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    use(monkeypatch, Canned((1, "", "stream error: 429 Too Many Requests")))
    response = codex(tmp_path, credential).deliberate("I", "C", timeout_s=10)
    assert response.status == "unavailable" and response.reason == "quota"


# ----------------------------------------------------------------- budget


def test_the_budget_is_enforced_before_anything_is_spawned(
    tmp_path: Path, credential: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    canned = use(monkeypatch, Canned((0, CLAUDE_OK, ""), (0, CLAUDE_OK, "")))
    backend = claude(tmp_path, credential, budget=2)
    backend.deliberate("I", "C", timeout_s=10)
    backend.deliberate("I", "C", timeout_s=10)
    with pytest.raises(BudgetExhausted):
        backend.deliberate("I", "C", timeout_s=10)
    assert len(canned.argv) == 2
    assert backend.budget.to_json()["attempted"] == 2


def test_a_sterility_failure_is_journalled_as_a_rejected_answer(
    tmp_path: Path, credential: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from person_cognition.deliberation import Deliberator, build_context

    use(
        monkeypatch,
        Canned((0, lines({"type": "system", "subtype": "init", "tools": ["Bash"]}), "")),
    )
    recorded: list[tuple[str, dict[str, Any]]] = []
    deliberator = Deliberator(
        mode="record_only",
        model=claude(tmp_path, credential),
        record=lambda kind, payload: recorded.append((kind, payload)),
    )
    context = build_context(
        reason="reflection",
        self_knowledge=None,
        world_available=None,
        situation=(),
        place=None,
        working_memory=[],
        beliefs=[],
        hypotheses=[],
        goals=[],
        projects=[],
        recent=[],
        capabilities=[],
        vocabulary={},
    )
    outcome = deliberator.deliberate(context, experienced_tick=0)
    assert outcome is not None and outcome.verdict is None
    kind, payload = recorded[-1]
    assert kind == "deliberation_completed" and payload["verdict"] == "rejected"
    assert payload["rejections"] == ["sterility_failure:tools_exposed"]
    assert payload["proposal"] is None and "Bash" not in json.dumps(payload)


# --------------------------------------------------------------- sandbox


def _bubblewrap_works() -> bool:
    if shutil.which("bwrap") is None:
        return False
    try:
        done = subprocess.run(
            [
                "bwrap",
                "--ro-bind",
                "/usr",
                "/usr",
                "--symlink",
                "usr/bin",
                "/bin",
                "--symlink",
                "usr/lib",
                "/lib",
                "--symlink",
                "usr/lib",
                "/lib64",
                "--unshare-all",
                "/usr/bin/true",
            ],
            capture_output=True,
            timeout=10,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return done.returncode == 0


@pytest.mark.skipif(not _bubblewrap_works(), reason="bubblewrap unavailable here")
def test_the_sandbox_sees_none_of_the_host_and_only_the_one_credential(
    credential: Path,
) -> None:
    report = self_check([Credential(credential, ".claude/.credentials.json")])
    assert report["exit"] == 0
    assert report["visible"] == [], "no home, repository, /home, /root or /run/user"
    assert report["hostname"] == "person-sandbox", "the machine's name stays outside"
    assert report["home_entries"] == [
        "/sandbox/home/.claude",
        "/sandbox/home/.claude/.credentials.json",
    ]
    assert set(report["environment"]) <= {"HOME", "LANG", "PATH", "PWD", "SHLVL", "TMPDIR", "_"}
    assert os.environ.get("HOME") not in json.dumps(report)


def test_a_known_codex_diagnostic_is_not_a_capability(
    tmp_path: Path, credential: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    notice = (
        "Code Mode is unavailable because code-mode host is disabled. "
        "Code mode will fail closed; enable `features.code_mode_host`."
    )
    stream = lines(
        {"type": "item.completed", "item": {"type": "error", "message": notice}},
        {"type": "item.completed", "item": {"type": "agent_message", "text": json.dumps(ANSWER)}},
        {"type": "turn.completed", "usage": {"input_tokens": 18000, "output_tokens": 500}},
    )
    use(monkeypatch, Canned((0, stream, "")))
    backend = codex(tmp_path, credential)
    response = backend.deliberate("I", "C", timeout_s=10)
    assert response.status == "answered" and backend.disabled is None
    assert backend.diagnostics and response.harness == "codex_exec"
    assert response.opaque_harness and response.input_tokens == 18000


@pytest.mark.parametrize(
    "item",
    [
        {"type": "error", "message": "something nobody has seen before"},
        {"type": "brand_new_item_kind"},
    ],
)
def test_an_unknown_codex_event_degrades_only_that_answer(
    tmp_path: Path, credential: Path, monkeypatch: pytest.MonkeyPatch, item: dict[str, Any]
) -> None:
    from person_cognition.deliberation import ProviderDegraded

    stream = lines(
        {"type": "item.completed", "item": item},
        {"type": "item.completed", "item": {"type": "agent_message", "text": json.dumps(ANSWER)}},
    )
    use(monkeypatch, Canned((0, stream, ""), (0, CODEX_OK, "")))
    backend = codex(tmp_path, credential)
    with pytest.raises(ProviderDegraded):
        backend.deliberate("I", "C", timeout_s=10)
    assert backend.disabled is None, "not a sterility failure"
    assert backend.deliberate("I", "C", timeout_s=10).status == "answered"


# ------------------------------------------------------------- app-server


def app_server(tmp_path: Path, credential: Path, session: list[dict[str, Any]]) -> Any:
    from person_cognition.deliberation.providers import CodexAppServerModel

    backend = CodexAppServerModel(
        model="codex-test",
        budget=CallBudget(5),
        quarantine=tmp_path / "quarantine",
        credentials=credential,
    )
    backend._session = lambda instruction, context: (session, "", 0)  # type: ignore[method-assign]
    return backend


def completed(item: dict[str, Any]) -> dict[str, Any]:
    return {"method": "item/completed", "params": {"item": item}}


def test_the_app_server_answers_with_our_instruction_as_its_base(
    tmp_path: Path, credential: Path
) -> None:
    from person_cognition.deliberation.providers import CodexAppServerModel

    argv = CodexAppServerModel(
        model="m", budget=CallBudget(1), quarantine=tmp_path, credentials=credential
    ).app_argv()
    assert "shell_tool" in argv and 'web_search="disabled"' in argv
    backend = app_server(
        tmp_path,
        credential,
        [
            {"id": 1, "result": {}},
            {"id": 2, "result": {"thread": {"id": "t"}}},
            completed({"type": "reasoning"}),
            completed({"type": "agentMessage", "text": json.dumps(ANSWER)}),
            {
                "method": "thread/tokenUsage/updated",
                "params": {"tokenUsage": {"last": {"inputTokens": 5127, "outputTokens": 259}}},
            },
            {"method": "turn/completed", "params": {}},
        ],
    )
    response = backend.deliberate("I", "C", timeout_s=10)
    assert response.status == "answered" and response.harness == "codex_app_server"
    assert response.input_tokens == 5127 and json.loads(response.text) == ANSWER


@pytest.mark.parametrize("kind", ["commandExecution", "mcpToolCall", "webSearch", "plan", "sleep"])
def test_an_app_server_tool_item_is_a_sterility_failure(
    tmp_path: Path, credential: Path, kind: str
) -> None:
    backend = app_server(
        tmp_path,
        credential,
        [
            {"id": 2, "result": {"thread": {"id": "t"}}},
            completed({"type": kind, "command": "ls ~"}),
        ],
    )
    with pytest.raises(SterilityFailure):
        backend.deliberate("I", "C", timeout_s=10)
    assert backend.disabled is not None
    (quarantined,) = (tmp_path / "quarantine").iterdir()
    assert "ls ~" not in quarantined.read_text(encoding="utf-8"), "only the stream's shape"


def test_an_app_server_refusal_is_unavailable(tmp_path: Path, credential: Path) -> None:
    backend = app_server(
        tmp_path, credential, [{"id": 2, "error": {"code": -32000, "message": "not logged in"}}]
    )
    assert backend.deliberate("I", "C", timeout_s=10).status == "unavailable"


def test_without_bubblewrap_no_sterile_backend_runs(
    tmp_path: Path, credential: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(sterile_module.shutil, "which", lambda name: None)
    with pytest.raises(SterilityError, match="bubblewrap"):
        claude(tmp_path, credential).deliberate("I", "C", timeout_s=10)


# ------------------------------------------- vendor-neutral HTTP and CLI


def test_http_backend_sends_structured_request_and_tracks_tokens(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: list[tuple[dict[str, Any], dict[str, str]]] = []
    monkeypatch.setenv("TEST_MODEL_TOKEN", "secret-token")
    backend = OpenAICompatibleModel(
        model="demo-model",
        endpoint="http://127.0.0.1:9999/v1/chat/completions",
        api_key_env="TEST_MODEL_TOKEN",
        budget=CallBudget(2),
        quarantine=tmp_path / "quarantine",
    )

    def fake_post(payload: dict[str, Any], headers: dict[str, str]) -> tuple[int, str]:
        seen.append((payload, headers))
        body = {
            "choices": [{"message": {"content": json.dumps(ANSWER)}}],
            "usage": {"prompt_tokens": 120, "completion_tokens": 35},
        }
        return 200, json.dumps(body)

    monkeypatch.setattr(backend, "_post", fake_post)
    response = backend.deliberate("INSTRUCTION", "CONTEXT", timeout_s=30)
    assert response.status == "answered"
    assert response.provider == "http"
    assert response.provider_owned_harness is False
    assert response.text is not None and json.loads(response.text) == ANSWER
    assert response.input_tokens == 120 and response.output_tokens == 35
    assert seen[0][1]["Authorization"] == "Bearer secret-token"
    assert "response_format" in seen[0][0]
    assert "tools" not in seen[0][0]


def test_http_backend_falls_back_when_response_format_is_unsupported(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    payloads: list[dict[str, Any]] = []
    backend = OpenAICompatibleModel(
        model="demo-model",
        endpoint="http://127.0.0.1:9999/v1/chat/completions",
        budget=CallBudget(2),
        quarantine=tmp_path / "quarantine",
    )

    def fake_post(payload: dict[str, Any], headers: dict[str, str]) -> tuple[int, str]:
        payloads.append(payload)
        if "response_format" in payload:
            return 400, '{"error":"response_format json_schema unsupported"}'
        return 200, json.dumps({"choices": [{"message": {"content": json.dumps(ANSWER)}}]})

    monkeypatch.setattr(backend, "_post", fake_post)
    response = backend.deliberate("I", "C", timeout_s=30)
    assert response.status == "answered"
    assert len(payloads) == 2 and "response_format" not in payloads[1]


def test_http_backend_rejects_tool_calls_as_sterility_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    backend = OpenAICompatibleModel(
        model="demo-model",
        endpoint="http://127.0.0.1:9999/v1/chat/completions",
        budget=CallBudget(2),
        quarantine=tmp_path / "quarantine",
    )
    monkeypatch.setattr(
        backend,
        "_post",
        lambda payload, headers: (
            200,
            json.dumps(
                {
                    "choices": [
                        {
                            "message": {
                                "content": "",
                                "tool_calls": [{"id": "1", "function": {"name": "shell"}}],
                            }
                        }
                    ]
                }
            ),
        ),
    )
    with pytest.raises(SterilityFailure):
        backend.deliberate("I", "C", timeout_s=30)
    assert backend.disabled == "tool_used"


def test_http_backend_reports_missing_key_and_quota(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("MISSING_KEY_ENV", raising=False)
    missing = OpenAICompatibleModel(
        model="demo-model",
        endpoint="http://127.0.0.1:9999/v1/chat/completions",
        api_key_env="MISSING_KEY_ENV",
        budget=CallBudget(2),
        quarantine=tmp_path / "quarantine",
    )
    assert missing.deliberate("I", "C", timeout_s=10).reason == "authentication"

    limited = OpenAICompatibleModel(
        model="demo-model",
        endpoint="http://127.0.0.1:9999/v1/chat/completions",
        budget=CallBudget(2),
        quarantine=tmp_path / "quarantine",
    )
    monkeypatch.setattr(limited, "_post", lambda p, h: (429, "rate limit exceeded"))
    assert limited.deliberate("I", "C", timeout_s=10).reason == "quota"


def test_cli_backend_parses_stream_json_and_uses_empty_workdir(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    recorded: list[tuple[list[str], Path, str | None]] = []
    backend = CliModel(
        model="demo-cli-model",
        command=("mock-cli", "--output-format", "stream-json"),
        prompt_flag="-p",
        budget=CallBudget(2),
        quarantine=tmp_path / "quarantine",
    )
    stream = lines(
        {"event": "init", "init": {"model": "demo-cli-model", "tools": []}},
        {"event": "step_update", "step_update": {"step_type": "user_input"}},
        {"event": "step_update", "step_update": {"step_type": "agent_response"}},
        {"event": "step_update", "step_update": {"step_type": "finish"}},
        {
            "event": "result",
            "result": {
                "status": "SUCCESS",
                "structured_output": ANSWER,
                "usage": {"input_tokens": 300, "output_tokens": 45},
            },
        },
    )

    def fake_run(
        argv: list[str], *, cwd: Path, stdin: str | None
    ) -> subprocess.CompletedProcess[str]:
        assert list(cwd.iterdir()) == [], "cli workdir must start empty"
        recorded.append((list(argv), cwd, stdin))
        return subprocess.CompletedProcess(argv, 0, stream, "")

    monkeypatch.setattr(backend, "_run_subprocess", fake_run)
    response = backend.deliberate("INSTRUCTION", "CONTEXT", timeout_s=30)
    assert response.status == "answered"
    assert response.provider == "cli"
    assert response.text is not None and json.loads(response.text) == ANSWER
    assert response.input_tokens == 300 and response.output_tokens == 45
    assert recorded[0][2] is None
    assert "-p" in recorded[0][0] and "--model" in recorded[0][0]
    assert not recorded[0][1].exists(), "temporary workdir must be cleaned up"


def test_cli_backend_fails_sterility_when_tool_step_executes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    backend = CliModel(
        model="demo-cli-model",
        command=("mock-cli", "--output-format", "stream-json"),
        budget=CallBudget(2),
        quarantine=tmp_path / "quarantine",
    )
    stream = lines(
        {"event": "step_update", "step_update": {"step_type": "user_input"}},
        {"event": "step_update", "step_update": {"step_type": "tool_call"}},
        {"event": "result", "result": {"status": "SUCCESS", "structured_output": ANSWER}},
    )
    monkeypatch.setattr(
        backend,
        "_run_subprocess",
        lambda argv, cwd, stdin: subprocess.CompletedProcess(argv, 0, stream, ""),
    )
    with pytest.raises(SterilityFailure):
        backend.deliberate("I", "C", timeout_s=30)
    assert backend.disabled == "tool_used_tool_call"
    assert list((tmp_path / "quarantine").iterdir())


def test_cli_backend_runs_cleanup_command_with_captured_session_id(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    cleaned: list[list[str]] = []
    backend = CliModel(
        model="demo-cli-model",
        command=("mock-cli", "--output-format", "stream-json"),
        cleanup_command=("mock-cli", "sessions", "delete", "--yes", "{session_id}"),
        budget=CallBudget(2),
        quarantine=tmp_path / "quarantine",
    )
    stream = lines(
        {"event": "init", "init": {"conversation_id": "conv-ephemeral-42", "tools": []}},
        {"event": "step_update", "step_update": {"step_type": "user_input"}},
        {"event": "step_update", "step_update": {"step_type": "agent_response"}},
        {"event": "result", "result": {"status": "SUCCESS", "structured_output": ANSWER}},
    )
    monkeypatch.setattr(
        backend,
        "_run_subprocess",
        lambda argv, cwd, stdin: subprocess.CompletedProcess(argv, 0, stream, ""),
    )

    def fake_cleanup_run(argv: list[str], **_kwargs: object) -> subprocess.CompletedProcess[str]:
        cleaned.append(list(argv))
        return subprocess.CompletedProcess(argv, 0, "", "")

    monkeypatch.setattr(subprocess, "run", fake_cleanup_run)
    response = backend.deliberate("I", "C", timeout_s=30)
    assert response.status == "answered"
    assert cleaned == [["mock-cli", "sessions", "delete", "--yes", "conv-ephemeral-42"]]
