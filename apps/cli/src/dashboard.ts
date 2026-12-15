import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { loadMinecraftConfig } from "#minecraft";
import {
  readStatus,
  stalenessSeconds,
  statusPath,
  type RuntimeStatus,
} from "#node-runtime";

export interface DashboardTarget {
  id: string;
  label: string;
  statusFile: string;
  evidenceDirectory: string | null;
}

export interface AffectSnapshot {
  valence: number;
  unease: number;
  control: number;
  lastTrigger: string | null;
  updatedTick: number | null;
}

export interface DeliberationStats {
  requested: number;
  completed: number;
  admitted: number;
  rejected: number;
  unavailable: number;
  adopted: number;
  discarded: number;
  inFlight: number;
  inputTokens: number;
  outputTokens: number;
  lastModel: string | null;
  lastLatencyMs: number | null;
  lastVerdict: string | null;
  lastGoal: string | null;
}

export interface HabitStats {
  candidates: number;
  promoted: number;
  invoked: number;
  breakdowns: number;
  demoted: number;
}

export interface SkillStats {
  completed: number;
  succeeded: number;
  failed: number;
  preempted: number;
}

export interface RecentEvent {
  tick: number | null;
  type: string;
  summary: string;
}

export interface CognitionSnapshot {
  journalExists: boolean;
  totalEvents: number;
  affect: AffectSnapshot | null;
  beliefRevisions: number;
  lastBeliefRevision: string | null;
  skills: SkillStats;
  deliberation: DeliberationStats;
  habits: HabitStats;
  recentEvents: RecentEvent[];
}

export interface PersonDashboardSnapshot {
  target: DashboardTarget;
  status: RuntimeStatus | null;
  ageSeconds: number | null;
  cognition: CognitionSnapshot | null;
}

export interface RenderOptions {
  width: number;
  height: number;
  selectedIndex: number;
  intervalMs: number;
  color: boolean;
  now?: number;
}

export interface DashboardOptions {
  configPaths: string[];
  directory?: string;
  intervalMs: number;
  once: boolean;
  color: boolean;
}

const FAILURE_STATUSES = new Set([
  "FAILED",
  "TIMED_OUT",
  "UNREACHABLE",
  "INVALIDATED",
  "DEATH",
  "DISCONNECTED",
]);

const MAX_RECENT_EVENTS = 24;

function blankCognition(journalExists: boolean): CognitionSnapshot {
  return {
    journalExists,
    totalEvents: 0,
    affect: null,
    beliefRevisions: 0,
    lastBeliefRevision: null,
    skills: { completed: 0, succeeded: 0, failed: 0, preempted: 0 },
    deliberation: {
      requested: 0,
      completed: 0,
      admitted: 0,
      rejected: 0,
      unavailable: 0,
      adopted: 0,
      discarded: 0,
      inFlight: 0,
      inputTokens: 0,
      outputTokens: 0,
      lastModel: null,
      lastLatencyMs: null,
      lastVerdict: null,
      lastGoal: null,
    },
    habits: {
      candidates: 0,
      promoted: 0,
      invoked: 0,
      breakdowns: 0,
      demoted: 0,
    },
    recentEvents: [],
  };
}

interface JournalCache {
  fingerprint: string;
  snapshot: CognitionSnapshot;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function pushRecent(list: RecentEvent[], entry: RecentEvent): void {
  list.push(entry);
  if (list.length > MAX_RECENT_EVENTS)
    list.splice(0, list.length - MAX_RECENT_EVENTS);
}

/**
 * Reads journal segments from an evidence directory into dashboard counters.
 *
 * Tolerates partial tail writes so polling never fails mid-append.
 */
export function readCognitionSnapshot(
  evidenceDirectory: string,
  cache?: Map<string, JournalCache>,
): CognitionSnapshot {
  const journalDir = path.join(evidenceDirectory, "journal");
  if (!existsSync(journalDir)) return blankCognition(false);

  let files: string[];
  try {
    files = readdirSync(journalDir)
      .filter((name) => name.endsWith(".jsonl"))
      .sort();
  } catch {
    return blankCognition(false);
  }

  const fingerprintParts: string[] = [];
  for (const file of files) {
    try {
      const stats = statSync(path.join(journalDir, file));
      fingerprintParts.push(`${file}:${stats.size}:${stats.mtimeMs}`);
    } catch {
      fingerprintParts.push(`${file}:missing`);
    }
  }
  const fingerprint = fingerprintParts.join("|");
  const cached = cache?.get(journalDir);
  if (cached && cached.fingerprint === fingerprint) return cached.snapshot;

  const snapshot = blankCognition(true);
  const seen = new Set<string>();
  const inFlightIds = new Set<string>();

  for (const file of files) {
    let raw: string;
    try {
      raw = readFileSync(path.join(journalDir, file), "utf8");
    } catch {
      continue;
    }
    if (!raw) continue;
    const lines = raw.split("\n");
    if (lines.at(-1) === "") lines.pop();

    for (const line of lines) {
      if (!line.trim()) continue;
      let event: Record<string, unknown>;
      try {
        const parsed = asRecord(JSON.parse(line));
        if (!parsed) continue;
        event = parsed;
      } catch {
        continue;
      }

      const eventId = asString(event["event_id"]);
      if (eventId) {
        if (seen.has(eventId)) continue;
        seen.add(eventId);
      }

      snapshot.totalEvents += 1;
      const type = asString(event["type"]) ?? "unknown";
      const tick = asNumber(event["tick"]);
      const payload = asRecord(event["payload"]) ?? {};

      applyJournalEvent(snapshot, inFlightIds, type, tick, payload);
    }
  }

  snapshot.deliberation.inFlight = inFlightIds.size;
  cache?.set(journalDir, { fingerprint, snapshot });
  return snapshot;
}

function applyJournalEvent(
  snapshot: CognitionSnapshot,
  inFlightIds: Set<string>,
  type: string,
  tick: number | null,
  payload: Record<string, unknown>,
): void {
  if (type === "affect_tonic" || type === "affect_appraised") {
    const after = asRecord(payload["after"]);
    if (after) {
      const valence = asNumber(after["valence"]) ?? 0;
      const unease = asNumber(after["unease"]) ?? 0;
      const control = asNumber(after["control"]) ?? 0;
      const trigger =
        type === "affect_appraised"
          ? asString(payload["trigger"])
          : (snapshot.affect?.lastTrigger ?? null);
      snapshot.affect = {
        valence,
        unease,
        control,
        lastTrigger: trigger,
        updatedTick: tick,
      };
    }
    return;
  }

  if (type === "belief_revised") {
    snapshot.beliefRevisions += 1;
    const claim =
      asString(payload["claim_id"]) ??
      asString(payload["fact"]) ??
      asString(payload["reason"]) ??
      "updated";
    snapshot.lastBeliefRevision = claim;
    pushRecent(snapshot.recentEvents, {
      tick,
      type: "belief",
      summary: `revised ${claim}`,
    });
    return;
  }

  if (type === "skill_completed") {
    snapshot.skills.completed += 1;
    const status = asString(payload["status"]) ?? "UNKNOWN";
    const skill =
      asString(payload["executed_skill"]) ??
      asString(payload["requested_skill"]) ??
      "unknown";
    if (status === "SUCCEEDED") snapshot.skills.succeeded += 1;
    else if (status === "PREEMPTED") snapshot.skills.preempted += 1;
    else if (FAILURE_STATUSES.has(status)) snapshot.skills.failed += 1;
    pushRecent(snapshot.recentEvents, {
      tick,
      type: "skill",
      summary: `${skill} -> ${status}`,
    });
    return;
  }

  if (type === "deliberation_requested") {
    snapshot.deliberation.requested += 1;
    const id = asString(payload["deliberation_id"]);
    if (id) inFlightIds.add(id);
    const reason = asString(payload["reason"]) ?? "triggered";
    pushRecent(snapshot.recentEvents, {
      tick,
      type: "delib+",
      summary: `requested (${reason})`,
    });
    return;
  }

  if (type === "deliberation_completed") {
    snapshot.deliberation.completed += 1;
    const id = asString(payload["deliberation_id"]);
    if (id) inFlightIds.delete(id);
    const verdict = asString(payload["verdict"]) ?? "unknown";
    if (verdict === "admitted") snapshot.deliberation.admitted += 1;
    else snapshot.deliberation.rejected += 1;
    const model = asString(payload["model"]);
    if (model) snapshot.deliberation.lastModel = model;
    const latency = asNumber(payload["latency_ms"]);
    if (latency !== null) snapshot.deliberation.lastLatencyMs = latency;
    snapshot.deliberation.lastVerdict = verdict;
    snapshot.deliberation.inputTokens += asNumber(payload["input_tokens"]) ?? 0;
    snapshot.deliberation.outputTokens +=
      asNumber(payload["output_tokens"]) ?? 0;
    const latencyText =
      latency !== null ? ` ${(latency / 1000).toFixed(1)}s` : "";
    pushRecent(snapshot.recentEvents, {
      tick,
      type: "delib",
      summary: `${verdict}${latencyText}`,
    });
    return;
  }

  if (type === "deliberation_unavailable") {
    snapshot.deliberation.unavailable += 1;
    const id = asString(payload["deliberation_id"]);
    if (id) inFlightIds.delete(id);
    const reason = asString(payload["reason"]) ?? "unavailable";
    snapshot.deliberation.lastVerdict = `unavailable:${reason}`;
    pushRecent(snapshot.recentEvents, {
      tick,
      type: "delib!",
      summary: `unavailable (${reason})`,
    });
    return;
  }

  if (type === "deliberation_adopted") {
    snapshot.deliberation.adopted += 1;
    const goal =
      asString(payload["goal_type"]) ?? asString(payload["goal_id"]) ?? "goal";
    snapshot.deliberation.lastGoal = goal;
    pushRecent(snapshot.recentEvents, {
      tick,
      type: "adopt",
      summary: `adopted ${goal}`,
    });
    return;
  }

  if (type === "deliberation_discarded") {
    snapshot.deliberation.discarded += 1;
    const reason = asString(payload["reason"]) ?? "discarded";
    pushRecent(snapshot.recentEvents, {
      tick,
      type: "drop",
      summary: `discarded (${reason})`,
    });
    return;
  }

  if (type === "habit_candidate_formed" || type === "habit_candidate_shadow") {
    snapshot.habits.candidates += 1;
    return;
  }
  if (type === "habit_promoted" || type === "habit_promotion_shadow") {
    snapshot.habits.promoted += 1;
    pushRecent(snapshot.recentEvents, {
      tick,
      type: "habit",
      summary: "promoted habit",
    });
    return;
  }
  if (type === "habit_invoked") {
    snapshot.habits.invoked += 1;
    pushRecent(snapshot.recentEvents, {
      tick,
      type: "habit",
      summary: "invoked habit",
    });
    return;
  }
  if (type === "habit_breakdown") {
    snapshot.habits.breakdowns += 1;
    pushRecent(snapshot.recentEvents, {
      tick,
      type: "habit!",
      summary: "habit breakdown",
    });
    return;
  }
  if (type === "habit_demoted") {
    snapshot.habits.demoted += 1;
  }
}

/**
 * Resolves watched Persons from explicit configs or a runs/status directory.
 */
export function resolveDashboardTargets(
  configPaths: string[],
  directory?: string,
): DashboardTarget[] {
  const targets: DashboardTarget[] = [];
  const seenFiles = new Set<string>();

  for (const configPath of configPaths) {
    const config = loadMinecraftConfig(configPath);
    const file = path.resolve(
      statusPath(
        config.runtime.outputDirectory,
        config.worldId,
        config.personId,
      ),
    );
    if (seenFiles.has(file)) continue;
    seenFiles.add(file);
    const name =
      config.identity?.name ?? config.bot?.username ?? config.personId;
    targets.push({
      id: config.personId,
      label:
        name === config.personId
          ? config.personId
          : `${name} (${config.personId})`,
      statusFile: file,
      evidenceDirectory: path.resolve(config.learning.evidenceDirectory),
    });
  }

  if (directory) {
    const resolvedDir = path.resolve(directory);
    const statusSubdir = path.join(resolvedDir, "status");
    const scanDir = existsSync(statusSubdir) ? statusSubdir : resolvedDir;
    if (existsSync(scanDir)) {
      const files = readdirSync(scanDir)
        .filter((name) => name.endsWith(".json"))
        .sort();
      for (const name of files) {
        const file = path.join(scanDir, name);
        if (seenFiles.has(file)) continue;
        const status = readStatus(file);
        if (!status) continue;
        seenFiles.add(file);
        const evidenceGuess = path.join(resolvedDir, "evidence");
        targets.push({
          id: status.personId,
          label: status.botUsername
            ? `${status.botUsername} (${status.personId})`
            : status.personId,
          statusFile: file,
          evidenceDirectory: existsSync(evidenceGuess) ? evidenceGuess : null,
        });
      }
    }
  }

  return targets;
}

export class DashboardCollector {
  private readonly configPaths: string[];
  private readonly directory: string | undefined;
  private readonly journalCache = new Map<string, JournalCache>();

  constructor(configPaths: string[], directory?: string) {
    this.configPaths = configPaths;
    this.directory = directory;
  }

  collect(now = Date.now()): PersonDashboardSnapshot[] {
    const targets = resolveDashboardTargets(this.configPaths, this.directory);
    return targets.map((target) => {
      const status = readStatus(target.statusFile);
      const ageSeconds = status
        ? Math.max(0, stalenessSeconds(status, now))
        : null;
      const cognition = target.evidenceDirectory
        ? readCognitionSnapshot(target.evidenceDirectory, this.journalCache)
        : null;
      return { target, status, ageSeconds, cognition };
    });
  }
}

// ---------------------------------------------------------------- ANSI layout

interface Palette {
  reset: string;
  bold: string;
  dim: string;
  inverse: string;
  cyan: string;
  green: string;
  yellow: string;
  red: string;
  magenta: string;
  gray: string;
}

const ANSI_PALETTE: Palette = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  inverse: "\x1b[7m",
  cyan: "\x1b[36m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
  magenta: "\x1b[35m",
  gray: "\x1b[90m",
};

const PLAIN_PALETTE: Palette = {
  reset: "",
  bold: "",
  dim: "",
  inverse: "",
  cyan: "",
  green: "",
  yellow: "",
  red: "",
  magenta: "",
  gray: "",
};

const ANSI_PATTERN = /\x1b\[[0-9;]*m/g;

function visibleLength(text: string): number {
  return text.replace(ANSI_PATTERN, "").length;
}

function fitPlain(text: string, width: number): string {
  if (width <= 0) return "";
  if (text.length <= width) return text + " ".repeat(width - text.length);
  if (width === 1) return text.slice(0, 1);
  return `${text.slice(0, width - 1)}~`;
}

function padStyled(text: string, width: number): string {
  const len = visibleLength(text);
  if (len <= width) return text + " ".repeat(width - len);
  const plain = text.replace(ANSI_PATTERN, "");
  return fitPlain(plain, width);
}

function formatMeter(
  value: number | null,
  max: number,
  barWidth: number,
  color: string,
  p: Palette,
): string {
  if (value === null)
    return `${p.dim}[${"-".repeat(barWidth)}] ?/${max}${p.reset}`;
  const ratio = Math.max(0, Math.min(1, value / max));
  const filled = Math.round(ratio * barWidth);
  const bar = "#".repeat(filled) + ".".repeat(barWidth - filled);
  const num = Number.isInteger(value) ? String(value) : value.toFixed(1);
  return `${color}[${bar}]${p.reset} ${num}/${max}`;
}

function formatBipolarBar(
  value: number,
  halfWidth: number,
  p: Palette,
): string {
  const clamped = Math.max(-1, Math.min(1, value));
  const mag = Math.round(Math.abs(clamped) * halfWidth);
  const left =
    clamped < 0
      ? ".".repeat(halfWidth - mag) + `${p.red}${"#".repeat(mag)}${p.reset}`
      : ".".repeat(halfWidth);
  const right =
    clamped > 0
      ? `${p.green}${"#".repeat(mag)}${p.reset}` + ".".repeat(halfWidth - mag)
      : ".".repeat(halfWidth);
  const signed = clamped >= 0 ? `+${clamped.toFixed(2)}` : clamped.toFixed(2);
  return `[${left}|${right}] ${signed}`;
}

function formatUnipolarBar(
  value: number,
  width: number,
  color: string,
  p: Palette,
): string {
  const clamped = Math.max(0, Math.min(1, value));
  const filled = Math.round(clamped * width);
  const bar = `${color}${"#".repeat(filled)}${p.reset}${".".repeat(width - filled)}`;
  return `[${bar}] ${clamped.toFixed(2)}`;
}

function stateBadge(
  status: RuntimeStatus | null,
  ageSeconds: number | null,
  p: Palette,
): string {
  if (!status) return `${p.dim}WAITING${p.reset}`;
  if (status.connection === "failed") return `${p.red}FAILED${p.reset}`;
  if (status.connection === "disconnected")
    return `${p.yellow}OFFLINE${p.reset}`;
  if (ageSeconds !== null && ageSeconds > 30)
    return `${p.magenta}STALE${p.reset}`;
  if (status.connection === "ready") return `${p.green}READY${p.reset}`;
  return `${p.yellow}${status.connection.toUpperCase()}${p.reset}`;
}

function threatColor(threat: string, p: Palette): string {
  if (threat === "none") return p.green;
  if (threat === "low" || threat === "caution") return p.yellow;
  return p.red;
}

function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(count);
}

function renderBox(
  title: string,
  bodyLines: string[],
  width: number,
  p: Palette,
): string[] {
  const inner = Math.max(4, width - 2);
  const titleText = ` ${title} `;
  const fillCount = Math.max(0, inner - titleText.length - 1);
  const top = `${p.cyan}+-${p.bold}${titleText}${p.reset}${p.cyan}${"-".repeat(fillCount)}+${p.reset}`;
  const bottom = `${p.cyan}+${"-".repeat(inner)}+${p.reset}`;
  const contentWidth = Math.max(1, inner - 2);
  const rows = bodyLines.map(
    (line) =>
      `${p.cyan}|${p.reset} ${padStyled(line, contentWidth)} ${p.cyan}|${p.reset}`,
  );
  return [top, ...rows, bottom];
}

function mergeColumns(
  left: string[],
  right: string[],
  leftWidth: number,
  gap: number,
): string[] {
  const rows = Math.max(left.length, right.length);
  const spacer = " ".repeat(gap);
  const blankLeft = " ".repeat(leftWidth);
  const output: string[] = [];
  for (let index = 0; index < rows; index++) {
    const l = left[index] ?? blankLeft;
    const r = right[index] ?? "";
    output.push(`${l}${spacer}${r}`);
  }
  return output;
}

function buildVitalsLines(snap: PersonDashboardSnapshot, p: Palette): string[] {
  const s = snap.status;
  if (!s) {
    return [
      `state    ${stateBadge(null, null, p)}`,
      `file     ${snap.target.statusFile}`,
      `${p.dim}No status file written yet.${p.reset}`,
    ];
  }
  const age =
    snap.ageSeconds !== null ? `${Math.round(snap.ageSeconds)}s ago` : "?";
  const pos = s.position
    ? `${s.position.x}, ${s.position.y}, ${s.position.z}`
    : "unknown";
  const hpColor =
    s.health === null
      ? p.dim
      : s.health <= 6
        ? p.red
        : s.health <= 12
          ? p.yellow
          : p.green;
  const foodColor =
    s.food === null
      ? p.dim
      : s.food <= 6
        ? p.red
        : s.food <= 12
          ? p.yellow
          : p.green;
  const server = s.server
    ? `${s.server.host}:${s.server.port} (${s.server.version})`
    : `none (${s.embodiment})`;
  const home = s.home
    ? `${s.home.distance !== null ? `${s.home.distance.toFixed(1)}m` : "?"} (${s.home.shelterState})`
    : "unknown";

  const lines = [
    `state    ${stateBadge(s, snap.ageSeconds, p)}  ${p.dim}${s.readiness} (${age})${p.reset}`,
    `server   ${server}`,
    `world    ${s.worldId}  tick=${s.tick ?? "?"}`,
    `pos      ${s.dimension ?? "?"} (${pos})`,
    `health   ${formatMeter(s.health, 20, 12, hpColor, p)}`,
    `food     ${formatMeter(s.food, 20, 12, foodColor, p)}`,
    `home     ${home}`,
  ];
  if (s.failureReason)
    lines.push(`error    ${p.red}${s.failureReason}${p.reset}`);
  return lines;
}

function buildActivityLines(
  snap: PersonDashboardSnapshot,
  p: Palette,
): string[] {
  const s = snap.status;
  if (!s) return [`${p.dim}Waiting for runtime...${p.reset}`];
  const tc = threatColor(s.safety.threat, p);
  const lastVal = s.lastValidation
    ? `${s.lastValidation.decision} (${s.lastValidation.level}) ${s.lastValidation.requestedSkill}`
    : "none";
  const lastEmerg = s.safety.lastEmergency
    ? `${s.safety.lastEmergency.level}/${s.safety.lastEmergency.trigger}`
    : "none";
  return [
    `goal     ${p.bold}${s.goalType ?? s.goal ?? "none"}${p.reset}`,
    `routine  ${s.routine ?? "none"}`,
    `skill    ${p.cyan}${s.skill ?? "none"}${p.reset}`,
    `threat   ${tc}${s.safety.threat}${p.reset}  emerg=${s.safety.emergencies} (${lastEmerg})`,
    `gate     ${lastVal}`,
    `runtime  dec=${s.decisions}  learn=${s.learningMode}  rev=${s.policyRevision}`,
  ];
}

function buildMindLines(snap: PersonDashboardSnapshot, p: Palette): string[] {
  const c = snap.cognition;
  if (!c || !c.journalExists) {
    return [
      `${p.dim}No cognition journal yet.${p.reset}`,
      `${p.dim}Evidence dir: ${snap.target.evidenceDirectory ?? "unset"}${p.reset}`,
    ];
  }
  const lines: string[] = [];
  if (c.affect) {
    lines.push(`valence  ${formatBipolarBar(c.affect.valence, 6, p)}`);
    lines.push(
      `unease   ${formatUnipolarBar(c.affect.unease, 13, c.affect.unease > 0.6 ? p.red : p.yellow, p)}`,
    );
    lines.push(`control  ${formatBipolarBar(c.affect.control, 6, p)}`);
    lines.push(
      `trigger  ${c.affect.lastTrigger ?? "none"}  ${p.dim}(tick ${c.affect.updatedTick ?? "?"})${p.reset}`,
    );
  } else {
    lines.push(`${p.dim}affect   no appraisals recorded${p.reset}`);
  }
  const skillRate =
    c.skills.completed > 0
      ? `${Math.round((c.skills.succeeded / c.skills.completed) * 100)}%`
      : "-";
  lines.push(
    `skills   ok=${c.skills.succeeded}/${c.skills.completed} (${skillRate}) fail=${c.skills.failed} pre=${c.skills.preempted}`,
  );
  lines.push(
    `beliefs  revisions=${c.beliefRevisions}  events=${c.totalEvents}`,
  );
  return lines;
}

function buildDeliberationLines(
  snap: PersonDashboardSnapshot,
  p: Palette,
): string[] {
  const c = snap.cognition;
  if (!c || !c.journalExists) {
    return [`${p.dim}Waiting for System-2 journal events...${p.reset}`];
  }
  const d = c.deliberation;
  const h = c.habits;
  const latency =
    d.lastLatencyMs !== null ? `${(d.lastLatencyMs / 1000).toFixed(1)}s` : "-";
  const verdictColor =
    d.lastVerdict === "admitted" ? p.green : d.lastVerdict ? p.yellow : p.dim;
  return [
    `model    ${p.bold}${d.lastModel ?? "none yet"}${p.reset}`,
    `calls    req=${d.requested} done=${d.completed} flight=${d.inFlight} unavail=${d.unavailable}`,
    `gate     ${p.green}admit=${d.admitted}${p.reset} ${p.yellow}reject=${d.rejected}${p.reset} adopt=${d.adopted} drop=${d.discarded}`,
    `last     ${verdictColor}${d.lastVerdict ?? "-"}${p.reset}  lat=${latency}  goal=${d.lastGoal ?? "-"}`,
    `tokens   in=${formatTokens(d.inputTokens)}  out=${formatTokens(d.outputTokens)}`,
    `habits   cand=${h.candidates} prom=${h.promoted} inv=${h.invoked} brk=${h.breakdowns}`,
  ];
}

function buildRosterLines(
  snapshots: PersonDashboardSnapshot[],
  selectedIndex: number,
  innerWidth: number,
  p: Palette,
): string[] {
  const header = `${p.dim}  PERSON                   STATE    HP     FOOD   SKILL                THREAT  DEC   DELIB${p.reset}`;
  const lines = [header];
  for (let i = 0; i < snapshots.length; i++) {
    const snap = snapshots[i] as PersonDashboardSnapshot;
    const s = snap.status;
    const c = snap.cognition;
    const marker = i === selectedIndex ? `${p.cyan}>${p.reset}` : " ";
    const name = fitPlain(snap.target.label, 24);
    const badge = padStyled(stateBadge(s, snap.ageSeconds, p), 8);
    const hp = fitPlain(
      s?.health !== null && s?.health !== undefined ? `${s.health}/20` : "-",
      6,
    );
    const food = fitPlain(
      s?.food !== null && s?.food !== undefined ? `${s.food}/20` : "-",
      6,
    );
    const skill = fitPlain(s?.skill ?? "-", 20);
    const threat = fitPlain(s?.safety.threat ?? "-", 7);
    const dec = fitPlain(s ? String(s.decisions) : "-", 5);
    const delib = c
      ? `${c.deliberation.admitted}/${c.deliberation.requested}`
      : "-";
    const row = `${marker} ${name} ${badge} ${hp} ${food} ${skill} ${threat} ${dec} ${delib}`;
    lines.push(
      i === selectedIndex
        ? `${p.bold}${padStyled(row, innerWidth)}${p.reset}`
        : row,
    );
  }
  return lines;
}

/**
 * Renders one complete ANSI frame for the given snapshots and viewport size.
 */
export function renderDashboardFrame(
  snapshots: PersonDashboardSnapshot[],
  options: RenderOptions,
): string {
  const p = options.color ? ANSI_PALETTE : PLAIN_PALETTE;
  const width = Math.max(60, options.width);
  const height = Math.max(18, options.height);
  const now = options.now ?? Date.now();
  const clock = new Date(now).toISOString().slice(11, 19);

  const online = snapshots.filter(
    (s) =>
      s.status?.connection === "ready" &&
      (s.ageSeconds === null || s.ageSeconds <= 30),
  ).length;
  const titleLeft = ` PERSON DASHBOARD (${online}/${snapshots.length} ready) ${clock}Z`;
  const titleRight =
    width >= 88
      ? `[up/down] select  [r] refresh  [q] quit `
      : `[j/k] sel [r] ref [q] quit `;
  const padGap = Math.max(1, width - titleLeft.length - titleRight.length);
  const headerBar = `${p.inverse}${p.bold}${fitPlain(
    `${titleLeft}${" ".repeat(padGap)}${titleRight}`,
    width,
  )}${p.reset}`;

  const lines: string[] = [headerBar];

  if (snapshots.length === 0) {
    lines.push("");
    lines.push(
      ...renderBox(
        "No Persons Found",
        [
          "Pass --config <file> (repeatable) or --dir <runs-directory>.",
          "Waiting for status files to appear...",
        ],
        width,
        p,
      ),
    );
    return `${lines.join("\n")}\n`;
  }

  const clampedIndex = Math.max(
    0,
    Math.min(options.selectedIndex, snapshots.length - 1),
  );
  const active = snapshots[clampedIndex] as PersonDashboardSnapshot;

  if (snapshots.length > 1) {
    lines.push(
      ...renderBox(
        `Roster (${snapshots.length})`,
        buildRosterLines(snapshots, clampedIndex, width - 4, p),
        width,
        p,
      ),
    );
  } else {
    lines.push(
      `${p.bold}  Watching: ${active.target.label}${p.reset}  ${p.dim}(poll ${options.intervalMs}ms)${p.reset}`,
    );
  }

  const twoColumn = width >= 96;
  if (twoColumn) {
    const gap = 2;
    const leftWidth = Math.floor((width - gap) / 2);
    const rightWidth = width - gap - leftWidth;

    const leftTop = renderBox(
      "Vitals & Body",
      buildVitalsLines(active, p),
      leftWidth,
      p,
    );
    const rightTop = renderBox(
      "Affect & Mind",
      buildMindLines(active, p),
      rightWidth,
      p,
    );
    lines.push(...mergeColumns(leftTop, rightTop, leftWidth, gap));

    const leftBottom = renderBox(
      "Activity & Safety",
      buildActivityLines(active, p),
      leftWidth,
      p,
    );
    const rightBottom = renderBox(
      "System-2 & Habits",
      buildDeliberationLines(active, p),
      rightWidth,
      p,
    );
    lines.push(...mergeColumns(leftBottom, rightBottom, leftWidth, gap));
  } else {
    lines.push(
      ...renderBox("Vitals & Body", buildVitalsLines(active, p), width, p),
    );
    lines.push(
      ...renderBox(
        "Activity & Safety",
        buildActivityLines(active, p),
        width,
        p,
      ),
    );
    lines.push(
      ...renderBox("Affect & Mind", buildMindLines(active, p), width, p),
    );
    lines.push(
      ...renderBox(
        "System-2 & Habits",
        buildDeliberationLines(active, p),
        width,
        p,
      ),
    );
  }

  const remaining = Math.max(3, height - lines.length - 2);
  const recent = active.cognition?.recentEvents ?? [];
  const visibleEvents = recent.slice(-remaining);
  const eventLines =
    visibleEvents.length > 0
      ? visibleEvents.map((event) => {
          const tickStr = fitPlain(
            event.tick !== null ? `t=${event.tick}` : "t=?",
            9,
          );
          const tag = fitPlain(event.type, 7);
          const tagColor = event.type.endsWith("!")
            ? p.red
            : event.type.startsWith("delib") || event.type === "adopt"
              ? p.magenta
              : event.type === "habit"
                ? p.green
                : p.cyan;
          return `${p.dim}${tickStr}${p.reset} ${tagColor}${tag}${p.reset} ${event.summary}`;
        })
      : [`${p.dim}No recent journal events yet.${p.reset}`];

  lines.push(...renderBox("Recent Events", eventLines, width, p));
  return `${lines.join("\n")}\n`;
}

/**
 * Runs the interactive ANSI dashboard until quit or signal.
 */
export async function runDashboard(options: DashboardOptions): Promise<number> {
  const collector = new DashboardCollector(
    options.configPaths,
    options.directory,
  );
  const color =
    options.color &&
    !process.env["NO_COLOR"] &&
    (options.once ? Boolean(process.stdout.isTTY) : true);

  if (options.once) {
    const snapshots = collector.collect();
    const frame = renderDashboardFrame(snapshots, {
      width: process.stdout.columns || 100,
      height: process.stdout.rows || 30,
      selectedIndex: 0,
      intervalMs: options.intervalMs,
      color,
    });
    process.stdout.write(frame);
    return 0;
  }

  let selectedIndex = 0;
  let running = true;
  let timer: NodeJS.Timeout | null = null;
  let resolveExit: (() => void) | null = null;

  const draw = (): void => {
    const snapshots = collector.collect();
    if (snapshots.length > 0) {
      selectedIndex = Math.max(
        0,
        Math.min(selectedIndex, snapshots.length - 1),
      );
    }
    const frame = renderDashboardFrame(snapshots, {
      width: process.stdout.columns || 100,
      height: process.stdout.rows || 30,
      selectedIndex,
      intervalMs: options.intervalMs,
      color,
    });
    process.stdout.write(`\x1b[H\x1b[2J${frame}`);
  };

  const stop = (): void => {
    if (!running) return;
    running = false;
    if (timer) clearInterval(timer);
    resolveExit?.();
  };

  const onResize = (): void => {
    if (running) draw();
  };

  const onData = (chunk: Buffer): void => {
    const key = chunk.toString("utf8");
    if (key === "q" || key === "Q" || key === "\x03" || key === "\x1b") {
      stop();
      return;
    }
    if (key === "r" || key === "R") {
      draw();
      return;
    }
    if (key === "\x1b[A" || key === "k") {
      selectedIndex = Math.max(0, selectedIndex - 1);
      draw();
      return;
    }
    if (key === "\x1b[B" || key === "j") {
      selectedIndex += 1;
      draw();
    }
  };

  const interactiveStdin = Boolean(process.stdin.isTTY);
  process.stdout.write("\x1b[?1049h\x1b[?25l");
  if (interactiveStdin) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on("data", onData);
  }
  process.stdout.on("resize", onResize);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  try {
    draw();
    timer = setInterval(draw, options.intervalMs);
    await new Promise<void>((resolve) => {
      resolveExit = resolve;
    });
  } finally {
    if (timer) clearInterval(timer);
    process.stdout.off("resize", onResize);
    if (interactiveStdin) {
      process.stdin.off("data", onData);
      process.stdin.setRawMode(false);
      process.stdin.pause();
    }
    process.stdout.write("\x1b[?25h\x1b[?1049l");
  }

  return 0;
}
