import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArguments } from "../../apps/cli/src/bin/person.ts";
import {
  DashboardCollector,
  readCognitionSnapshot,
  renderDashboardFrame,
  type PersonDashboardSnapshot,
} from "../../apps/cli/src/dashboard.ts";
import { StatusWriter, statusPath } from "#node-runtime";

test("parseArguments accepts dashboard flags including repeatable --config and --dir", () => {
  const multi = parseArguments([
    "dashboard",
    "--config",
    "a.toml",
    "--config",
    "b.toml",
    "--interval",
    "250",
    "--once",
    "--no-color",
  ]);
  assert.equal(multi.command, "dashboard");
  assert.deepEqual(multi.configPaths, ["a.toml", "b.toml"]);
  assert.equal(multi.intervalMs, 250);
  assert.equal(multi.once, true);
  assert.equal(multi.noColor, true);

  const byDir = parseArguments(["dashboard", "--dir", "runs/ada"]);
  assert.equal(byDir.command, "dashboard");
  assert.equal(byDir.dashboardDirectory, "runs/ada");
  assert.equal(byDir.intervalMs, 500);

  assert.throws(() => parseArguments(["dashboard"]), /at least one --config/);
  assert.throws(
    () => parseArguments(["status", "--config", "a.toml", "--once"]),
    /only apply to person dashboard/,
  );
  assert.throws(
    () =>
      parseArguments(["status", "--config", "a.toml", "--config", "b.toml"]),
    /given twice/,
  );
});

test("readCognitionSnapshot aggregates affect, skills, deliberation, habits and ignores truncated tail", () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "person-dash-"));
  try {
    const journalDir = path.join(tmp, "journal");
    mkdirSync(journalDir, { recursive: true });
    const events = [
      {
        event_id: "e1",
        tick: 10,
        type: "affect_appraised",
        payload: {
          trigger: "hunger_rising",
          after: { valence: -0.25, unease: 0.4, control: 0.5 },
        },
      },
      {
        event_id: "e1",
        tick: 10,
        type: "affect_appraised",
        payload: {
          trigger: "duplicate_ignored",
          after: { valence: 0.9, unease: 0.0, control: 0.9 },
        },
      },
      {
        event_id: "e2",
        tick: 15,
        type: "skill_completed",
        payload: { executed_skill: "gather_wood", status: "SUCCEEDED" },
      },
      {
        event_id: "e3",
        tick: 20,
        type: "skill_completed",
        payload: { executed_skill: "hunt", status: "PREEMPTED" },
      },
      {
        event_id: "e4",
        tick: 25,
        type: "belief_revised",
        payload: { claim_id: "claim-wood-01" },
      },
      {
        event_id: "e5",
        tick: 30,
        type: "deliberation_requested",
        payload: { deliberation_id: "d1", reason: "repeated_failure" },
      },
      {
        event_id: "e6",
        tick: 32,
        type: "deliberation_completed",
        payload: {
          deliberation_id: "d1",
          model: "gemini-4-hydrogen-medium",
          latency_ms: 18500,
          verdict: "admitted",
          input_tokens: 12000,
          output_tokens: 1800,
        },
      },
      {
        event_id: "e7",
        tick: 33,
        type: "deliberation_adopted",
        payload: { deliberation_id: "d1", goal_type: "maintain_reserves" },
      },
      {
        event_id: "e8",
        tick: 35,
        type: "deliberation_requested",
        payload: { deliberation_id: "d2", reason: "novel_problem" },
      },
      {
        event_id: "e9",
        tick: 40,
        type: "habit_candidate_formed",
        payload: {},
      },
      {
        event_id: "e10",
        tick: 41,
        type: "habit_promoted",
        payload: {},
      },
      {
        event_id: "e11",
        tick: 42,
        type: "habit_invoked",
        payload: {},
      },
    ];
    const body =
      events.map((e) => JSON.stringify(e)).join("\n") + '\n{"event_id":"cut';
    writeFileSync(path.join(journalDir, "segment-000001.jsonl"), body, "utf8");

    const snap = readCognitionSnapshot(tmp);
    assert.equal(snap.journalExists, true);
    assert.equal(snap.totalEvents, 11);
    assert.deepEqual(snap.affect, {
      valence: -0.25,
      unease: 0.4,
      control: 0.5,
      lastTrigger: "hunger_rising",
      updatedTick: 10,
    });
    assert.equal(snap.beliefRevisions, 1);
    assert.equal(snap.skills.completed, 2);
    assert.equal(snap.skills.succeeded, 1);
    assert.equal(snap.skills.preempted, 1);
    assert.equal(snap.deliberation.requested, 2);
    assert.equal(snap.deliberation.completed, 1);
    assert.equal(snap.deliberation.admitted, 1);
    assert.equal(snap.deliberation.adopted, 1);
    assert.equal(snap.deliberation.inFlight, 1);
    assert.equal(snap.deliberation.inputTokens, 12000);
    assert.equal(snap.deliberation.outputTokens, 1800);
    assert.equal(snap.deliberation.lastModel, "gemini-4-hydrogen-medium");
    assert.equal(snap.deliberation.lastGoal, "maintain_reserves");
    assert.equal(snap.habits.candidates, 1);
    assert.equal(snap.habits.promoted, 1);
    assert.equal(snap.habits.invoked, 1);
    assert.ok(snap.recentEvents.length >= 6);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("DashboardCollector discovers multiple Persons from a runs directory and renders wide and narrow frames", () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "person-dash-dir-"));
  try {
    const adaWriter = new StatusWriter(
      statusPath(tmp, "civ-world", "person-000"),
      {
        personId: "person-000",
        botUsername: "PersonAda",
        worldId: "civ-world",
        connection: "ready",
        readiness: "running",
        health: 18,
        food: 16,
        tick: 1200,
        dimension: "overworld",
        position: { x: 10, y: 70, z: -4 },
        goalType: "gather_wood",
        skill: "gather_wood",
        decisions: 42,
      },
    );
    const bobWriter = new StatusWriter(
      statusPath(tmp, "civ-world", "person-001"),
      {
        personId: "person-001",
        botUsername: "PersonBob",
        worldId: "civ-world",
        connection: "ready",
        readiness: "running",
        health: 20,
        food: 20,
        tick: 1205,
        dimension: "overworld",
        position: { x: -8, y: 70, z: 12 },
        goalType: "maintain_reserves",
        skill: "craft_planks",
        decisions: 39,
      },
    );
    assert.ok(adaWriter.status.personId === "person-000");
    assert.ok(bobWriter.status.personId === "person-001");

    const collector = new DashboardCollector([], tmp);
    const snapshots: PersonDashboardSnapshot[] = collector.collect();
    assert.equal(snapshots.length, 2);

    const wide = renderDashboardFrame(snapshots, {
      width: 112,
      height: 32,
      selectedIndex: 1,
      intervalMs: 500,
      color: false,
    });
    assert.match(wide, /PERSON DASHBOARD \(2\/2 ready\)/);
    assert.match(wide, /Roster \(2\)/);
    assert.match(wide, /> PersonBob \(person-001\)/);
    assert.match(wide, /craft_planks/);

    const narrow = renderDashboardFrame(snapshots, {
      width: 80,
      height: 30,
      selectedIndex: 0,
      intervalMs: 500,
      color: false,
    });
    const firstLine = narrow.split("\n")[0] ?? "";
    assert.ok(
      firstLine.includes("[q] quit"),
      "narrow header should not clip quit hint",
    );
    assert.match(narrow, /gather_wood/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
