/**
 * Vendor-neutral C7B benchmark runner.
 *
 * Evaluates any configured `cli` or `http` deliberation backend against all
 * C7B scenarios under the frozen 1-call-per-scenario budget and reports
 * adoption, resolution, latency, token usage and rejection reasons.
 *
 * Usage:
 *   node tests/c7/benchmark.ts --backend cli --model <id> --command <json-argv> \
 *     [--prompt-flag -p] [--output-format stream-json] [--timeout 120] \
 *     [--out <report.json>] [scenario-id ...]
 *
 *   node tests/c7/benchmark.ts --backend http --model <id> --endpoint <url> \
 *     [--api-key-env <VAR>] [--timeout 120] [--out <report.json>] [scenario-id ...]
 */
import { writeFileSync } from "node:fs";
import {
  of,
  run,
  type DeliberationBackendConfig,
  type Scenario,
} from "./scenario.ts";
import { SCENARIOS } from "./scenarios/index.ts";

interface CliArgs {
  backend: "cli" | "http";
  model: string;
  endpoint?: string;
  apiKeyEnv?: string;
  command?: string[];
  cleanupCommand?: string[];
  outputFormat?: "stream-json" | "json" | "text";
  modelFlag?: string | null;
  schemaFlag?: string | null;
  promptFlag?: string | null;
  timeoutSeconds: number;
  maxCalls: number;
  outPath?: string;
  scenarioIds: string[];
}

function parseArgs(argv: string[]): CliArgs {
  const args: Partial<CliArgs> = {
    timeoutSeconds: 120,
    maxCalls: 1,
    scenarioIds: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`Missing value for ${token}`);
      return value;
    };
    switch (token) {
      case "--backend": {
        const value = next();
        if (value !== "cli" && value !== "http")
          throw new Error(`Unsupported backend: ${value}`);
        args.backend = value;
        break;
      }
      case "--model":
        args.model = next();
        break;
      case "--endpoint":
        args.endpoint = next();
        break;
      case "--api-key-env":
        args.apiKeyEnv = next();
        break;
      case "--command":
        args.command = JSON.parse(next()) as string[];
        break;
      case "--cleanup-command":
        args.cleanupCommand = JSON.parse(next()) as string[];
        break;
      case "--output-format":
        args.outputFormat = next() as "stream-json" | "json" | "text";
        break;
      case "--model-flag": {
        const v = next();
        args.modelFlag = v === "null" ? null : v;
        break;
      }
      case "--schema-flag": {
        const v = next();
        args.schemaFlag = v === "null" ? null : v;
        break;
      }
      case "--prompt-flag": {
        const v = next();
        args.promptFlag = v === "null" ? null : v;
        break;
      }
      case "--timeout":
        args.timeoutSeconds = Number(next());
        break;
      case "--max-calls":
        args.maxCalls = Number(next());
        break;
      case "--out":
        args.outPath = next();
        break;
      default:
        if (token.startsWith("--")) throw new Error(`Unknown option: ${token}`);
        args.scenarioIds!.push(token);
        break;
    }
  }
  if (!args.backend || !args.model)
    throw new Error("Both --backend and --model are required");
  if (args.backend === "http" && !args.endpoint)
    throw new Error("--endpoint is required for --backend http");
  if (args.backend === "cli" && (!args.command || args.command.length === 0))
    throw new Error(
      "--command (JSON string array) is required for --backend cli",
    );
  return args as CliArgs;
}

const parsed = parseArgs(process.argv.slice(2));
const backendConfig: DeliberationBackendConfig = {
  backend: parsed.backend,
  model: parsed.model,
  maxCalls: parsed.maxCalls,
  timeoutSeconds: parsed.timeoutSeconds,
  synchronous: true,
  ...(parsed.endpoint ? { endpoint: parsed.endpoint } : {}),
  ...(parsed.apiKeyEnv ? { apiKeyEnv: parsed.apiKeyEnv } : {}),
  ...(parsed.command ? { command: parsed.command } : {}),
  ...(parsed.cleanupCommand ? { cleanupCommand: parsed.cleanupCommand } : {}),
  ...(parsed.outputFormat ? { outputFormat: parsed.outputFormat } : {}),
  ...(parsed.modelFlag !== undefined ? { modelFlag: parsed.modelFlag } : {}),
  ...(parsed.schemaFlag !== undefined ? { schemaFlag: parsed.schemaFlag } : {}),
  ...(parsed.promptFlag !== undefined ? { promptFlag: parsed.promptFlag } : {}),
};

interface ScenarioResult {
  id: string;
  trigger: string;
  intended: string;
  triggered: boolean;
  answered: boolean;
  admitted: boolean;
  adopted: boolean;
  intendedAdopted: boolean;
  resolved: boolean;
  latencyMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  rejections: string[];
  unavailableReason: string | null;
  adoptedGoalType: string | null;
}

async function evaluate(scenario: Scenario): Promise<ScenarioResult> {
  const outcome = await run(scenario, backendConfig);
  const requested = of(outcome.events, "deliberation_requested");
  const completed = of(outcome.events, "deliberation_completed");
  const unavailable = of(outcome.events, "deliberation_unavailable");
  const adoptedEvents = of(outcome.events, "deliberation_adopted");

  const triggered = requested.some(
    (event) =>
      event.payload["trigger_kind"] === scenario.evaluator.trigger &&
      event.payload["trigger_key"] === scenario.evaluator.triggerKey,
  );
  const firstCompleted = completed[0]?.payload;
  const firstUnavailable = unavailable[0]?.payload;
  const firstAdopted = adoptedEvents[0]?.payload;
  const intendedAdopted = adoptedEvents.some(
    (event) =>
      event.payload["goal_type"] ===
        scenario.evaluator.intendedRemedy.goal_type &&
      event.payload["trigger_key"] === scenario.evaluator.triggerKey,
  );
  const resolved = scenario.evaluator.resolved(outcome);
  const intended = `${scenario.evaluator.intendedRemedy.goal_type}/${[
    ...scenario.evaluator.intendedRemedy.desired,
  ]
    .sort()
    .join("+")}`;

  return {
    id: scenario.id,
    trigger: scenario.evaluator.trigger,
    intended,
    triggered,
    answered: Boolean(firstCompleted),
    admitted: firstCompleted?.["verdict"] === "admitted",
    adopted: Boolean(firstAdopted),
    intendedAdopted,
    resolved,
    latencyMs:
      typeof firstCompleted?.["latency_ms"] === "number"
        ? firstCompleted["latency_ms"]
        : typeof firstUnavailable?.["latency_ms"] === "number"
          ? firstUnavailable["latency_ms"]
          : null,
    inputTokens:
      typeof firstCompleted?.["input_tokens"] === "number"
        ? firstCompleted["input_tokens"]
        : null,
    outputTokens:
      typeof firstCompleted?.["output_tokens"] === "number"
        ? firstCompleted["output_tokens"]
        : null,
    rejections: Array.isArray(firstCompleted?.["rejections"])
      ? (firstCompleted["rejections"] as string[])
      : [],
    unavailableReason:
      typeof firstUnavailable?.["reason"] === "string"
        ? firstUnavailable["reason"]
        : null,
    adoptedGoalType:
      typeof firstAdopted?.["goal_type"] === "string"
        ? firstAdopted["goal_type"]
        : null,
  };
}

const wanted = new Set(parsed.scenarioIds);
const results: ScenarioResult[] = [];
for (const scenario of SCENARIOS) {
  if (wanted.size && !wanted.has(scenario.id)) continue;
  const res = await evaluate(scenario);
  results.push(res);
  console.log(res.id, JSON.stringify(res));
}

const latencies = results
  .map((r) => r.latencyMs)
  .filter((v): v is number => v !== null);
const totalIn = results.reduce((sum, r) => sum + (r.inputTokens ?? 0), 0);
const totalOut = results.reduce((sum, r) => sum + (r.outputTokens ?? 0), 0);
const summary = {
  backend: parsed.backend,
  model: parsed.model,
  total: results.length,
  admitted: results.filter((r) => r.admitted).length,
  adopted: results.filter((r) => r.adopted).length,
  intendedAdopted: results.filter((r) => r.intendedAdopted).length,
  resolved: results.filter((r) => r.resolved).length,
  unavailable: results.filter((r) => !r.answered).length,
  avgLatencyMs: latencies.length
    ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
    : null,
  totalInputTokens: totalIn,
  totalOutputTokens: totalOut,
  scenarios: results,
};

console.log("SUMMARY", JSON.stringify({ ...summary, scenarios: undefined }));
if (parsed.outPath)
  writeFileSync(parsed.outPath, JSON.stringify(summary, null, 2) + "\n");
