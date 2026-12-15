import { writeFileSync } from "node:fs";
import path from "node:path";
import {
  PersonRuntime,
  type Embodiment,
  type EpisodeReport,
} from "#node-runtime";
import { FixtureWorld } from "#fixture-world";
import {
  REPOSITORY,
  baseConfig,
  temporaryDirectory,
  type HarnessOptions,
} from "./harness.ts";

export interface RuntimeRunOptions extends HarnessOptions {
  cognitionCommand: string[];
  maxDecisions?: number;
  /** Experienced ticks before the run stops; the harness default otherwise. */
  maxTicks?: number;
  learningMode?: "off" | "shadow" | "supervised";
  evidenceDirectory?: string;
  world?: HarnessOptions["world"];
  episodeId?: string;
  personId?: string;
  operatorIntervention?: { reason?: string };
  /** ADR 0017, I2: reconnection budget after the world is lost. */
  reconnectAttempts?: number;
  /** ADR 0017, I3: what a death means. */
  death?: "respawn" | "permadeath";
  /**
   * ADR 0021: deliberation for cognition. Cognition reads it from its own
   * configuration file, written next to the run and passed with --config.
   */
  deliberation?: {
    mode: "off" | "record_only" | "active";
    backend?: "scripted" | "http" | "cli";
    answers?: unknown[];
    model?: string;
    endpoint?: string;
    apiKeyEnv?: string;
    command?: string[];
    cleanupCommand?: string[];
    outputFormat?: "stream-json" | "json" | "text";
    modelFlag?: string | null;
    schemaFlag?: string | null;
    promptFlag?: string | null;
    maxCalls?: number;
    timeoutSeconds?: number;
    synchronous?: boolean;
    /** ADR 0022: habit learning, off, record_only (C4) or active (C5). */
    habits?: "off" | "record_only" | "active";
    /** ADR 0023: affective arbitration. */
    affectArbitration?: "off" | "record_only" | "active";
  };
}

/**
 * Runs a complete episode with a real cognition subprocess over stdio, in the
 * fixture world unless another body is given.
 */
export async function runEpisode<W extends Embodiment = FixtureWorld>(
  options: RuntimeRunOptions & { worldObject?: W },
): Promise<{
  report: EpisodeReport;
  world: W;
  evidenceDirectory: string;
  outputDirectory: string;
}> {
  const outputDirectory =
    options.outputDirectory ?? temporaryDirectory("person-run-");
  const evidenceDirectory =
    options.evidenceDirectory ?? temporaryDirectory("person-evidence-");
  const config = baseConfig({ ...options, outputDirectory });
  const runtimeConfig = {
    ...config,
    ...(options.personId ? { personId: options.personId } : {}),
    runtime: {
      ...config.runtime,
      maxDecisions: options.maxDecisions ?? 12,
      ...(options.maxTicks ? { maxTicks: options.maxTicks } : {}),
      reconnectAttempts: options.reconnectAttempts ?? 0,
      reconnectIntervalMs: 0,
    },
    learning: {
      ...config.learning,
      mode: options.learningMode ?? "off",
      evidenceDirectory,
    },
    cognition: {
      ...config.cognition,
      command: options.cognitionCommand,
      ...(options.deliberation?.synchronous
        ? {
            decisionTimeoutMs: Math.max(
              config.cognition.decisionTimeoutMs,
              Math.round((options.deliberation.timeoutSeconds ?? 120) * 1000) +
                15000,
            ),
          }
        : {}),
    },
    ...(options.death ? { lifecycle: { death: options.death } } : {}),
  };
  let cognitionCommand = options.cognitionCommand;
  if (options.deliberation) {
    const backend = options.deliberation.backend ?? "scripted";
    const deliberationBlock: Record<string, unknown> = {
      mode: options.deliberation.mode,
      backend,
      ...(options.deliberation.habits
        ? { habits: options.deliberation.habits }
        : {}),
      ...(options.deliberation.affectArbitration
        ? { affectArbitration: options.deliberation.affectArbitration }
        : {}),
    };
    if (backend === "scripted") {
      const answers = path.join(outputDirectory, "deliberation-answers.json");
      writeFileSync(
        answers,
        JSON.stringify(options.deliberation.answers ?? []),
      );
      deliberationBlock["scriptedAnswers"] = answers;
    } else {
      for (const [key, value] of Object.entries({
        model: options.deliberation.model,
        endpoint: options.deliberation.endpoint,
        apiKeyEnv: options.deliberation.apiKeyEnv,
        command: options.deliberation.command,
        cleanupCommand: options.deliberation.cleanupCommand,
        outputFormat: options.deliberation.outputFormat,
        modelFlag: options.deliberation.modelFlag,
        schemaFlag: options.deliberation.schemaFlag,
        promptFlag: options.deliberation.promptFlag,
        maxCalls: options.deliberation.maxCalls,
        timeoutSeconds: options.deliberation.timeoutSeconds,
        synchronous: options.deliberation.synchronous,
      })) {
        if (value !== undefined) deliberationBlock[key] = value;
      }
    }
    const file = path.join(outputDirectory, "cognition-config.json");
    writeFileSync(
      file,
      JSON.stringify({
        ...runtimeConfig,
        deliberation: deliberationBlock,
      }),
    );
    cognitionCommand = [...options.cognitionCommand, "--config", file];
  }
  const world =
    options.worldObject ??
    ((options.worldFile
      ? FixtureWorld.fromFile(path.join(REPOSITORY, options.worldFile))
      : new FixtureWorld(options.world ?? {})) as unknown as W);
  const runtime = new PersonRuntime({
    config: {
      ...runtimeConfig,
      cognition: { ...runtimeConfig.cognition, command: cognitionCommand },
    },
    embodiment: world,
    cwd: REPOSITORY,
    ...(options.episodeId ? { episodeId: options.episodeId } : {}),
    ...(options.operatorIntervention
      ? { operatorIntervention: options.operatorIntervention }
      : {}),
  });
  const report = await runtime.run();
  return { report, world, evidenceDirectory, outputDirectory };
}
