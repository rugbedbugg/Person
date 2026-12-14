import type { WorldSnapshot } from "../embodiment/types.ts";
import type { PermissionGate } from "./permissions.ts";
import { distance } from "#minecraft";

export type EmergencyAction =
  "flee" | "dig_in" | "eat" | "return_home" | "restore_air" | "cancel_skill";

export interface EmergencyAssessment {
  level: "L0" | "L1";
  trigger:
    | "imminent_lethal_damage"
    | "lava_exposure"
    | "suffocation"
    | "hostile_swarm"
    | "immediate_threat"
    | "critical_health"
    | "critical_hunger"
    | "dangerous_path"
    | "protected_area_entry";
  action: EmergencyAction;
  reasonCodes: string[];
}

/**
 * Deliberate combat against hostiles suppresses only the single-threat
 * `immediate_threat` flee trigger. L0 hazards, lethal-health retreats,
 * hostile swarms and the skill's own `minHealth` floor stay active.
 */
export function allowsHostileEngagement(
  category: string,
  parameters: Readonly<Record<string, number | string | boolean>>,
  assessment: EmergencyAssessment,
): boolean {
  return (
    category === "combat" &&
    (parameters["target_kind"] === "hostile" ||
      parameters["target_kind"] === "any") &&
    assessment.trigger === "immediate_threat"
  );
}

export type ThreatState = "none" | "nearby" | "immediate";

export interface SafetyThresholds {
  criticalHealth: number;
  lowHealth: number;
  criticalFood: number;
  lowFood: number;
  immediateThreatDistance: number;
  nearbyThreatDistance: number;
  swarmCount: number;
  hazardDistance: number;
  lowAir: number;
  /** Exploration is only permitted above these values. */
  safeEnvelopeHealth: number;
  safeEnvelopeFood: number;
}

export const DEFAULT_THRESHOLDS: SafetyThresholds = Object.freeze({
  criticalHealth: 6,
  lowHealth: 12,
  criticalFood: 6,
  lowFood: 12,
  immediateThreatDistance: 7,
  nearbyThreatDistance: 16,
  swarmCount: 3,
  hazardDistance: 2,
  lowAir: 80,
  safeEnvelopeHealth: 16,
  safeEnvelopeFood: 14,
});

const EDIBLE =
  /(^cooked_|^sweet_berries$|^apple$|^bread$|^carrot$|^baked_potato$)/;

export const edibleCount = (snapshot: WorldSnapshot): number =>
  snapshot.inventory
    .filter((item) => EDIBLE.test(item.name))
    .reduce((total, item) => total + item.count, 0);

/**
 * The safety hierarchy.
 *
 *   L0 hard safety
 *   L1 emergency survival
 *   L2 active survival goal
 *   L3 routine optimisation
 *   L4 exploration
 *
 * L0 and L1 belong to Node alone. Cognition cannot suppress them, cannot see
 * enough to bypass them, and is told after the fact what actually happened.
 */
export class SafetyKernel {
  readonly thresholds: SafetyThresholds;
  readonly #permissions: PermissionGate;

  constructor(
    permissions: PermissionGate,
    thresholds: SafetyThresholds = DEFAULT_THRESHOLDS,
  ) {
    this.#permissions = permissions;
    this.thresholds = thresholds;
  }

  /**
   * Everything that counts as a threat right now.
   *
   * Hostiles always count. Neutrals, which are most of what actually kills an
   * unarmoured player in practice, count only once Person has taken damage:
   * treating a llama as a standing emergency would leave Person unable to do
   * anything in half the biomes in the game.
   */
  threats(snapshot: WorldSnapshot): WorldSnapshot["entities"] {
    return snapshot.entities.filter(
      (entity) =>
        entity.hostile || (entity.neutral && snapshot.recentlyDamaged),
    );
  }

  threatState(snapshot: WorldSnapshot): ThreatState {
    const hostiles = this.threats(snapshot);
    if (
      hostiles.some(
        (e) => e.distance <= this.thresholds.immediateThreatDistance,
      )
    )
      return "immediate";
    if (
      hostiles.some((e) => e.distance <= this.thresholds.nearbyThreatDistance)
    )
      return "nearby";
    return "none";
  }

  /** True when the exploration envelope (L4) is open. */
  safeEnvelope(snapshot: WorldSnapshot): boolean {
    return (
      snapshot.alive &&
      snapshot.health >= this.thresholds.safeEnvelopeHealth &&
      snapshot.food >= this.thresholds.safeEnvelopeFood &&
      this.threatState(snapshot) === "none" &&
      this.#hazardDistance(snapshot) > this.thresholds.hazardDistance
    );
  }

  #hazardDistance(snapshot: WorldSnapshot): number {
    let nearest = Number.POSITIVE_INFINITY;
    for (const hazard of snapshot.hazards)
      nearest = Math.min(nearest, distance(snapshot.position, hazard.position));
    return nearest;
  }

  /**
   * Evaluated before every proposal and on every execution checkpoint.
   * Returning an assessment means Node acts now, whatever cognition wanted.
   */
  assess(snapshot: WorldSnapshot): EmergencyAssessment | null {
    if (!snapshot.connected || !snapshot.alive) return null;
    const t = this.thresholds;

    const standingHazard = snapshot.hazards.find(
      (hazard) => distance(snapshot.position, hazard.position) <= 1.5,
    );
    if (
      standingHazard &&
      (standingHazard.kind === "lava" || standingHazard.kind === "fire")
    )
      return {
        level: "L0",
        trigger: "lava_exposure",
        action: "flee",
        reasonCodes: ["standing_in_hazard", `hazard_${standingHazard.kind}`],
      };

    // Air deprivation restores air (ADR 0019). Fleeing moves sideways, away
    // from hostiles, and a body under water that only moves sideways drowns.
    if (snapshot.air <= t.lowAir)
      return {
        level: "L0",
        trigger: "suffocation",
        action: "restore_air",
        reasonCodes: ["air_below_threshold"],
      };

    if (!this.#permissions.areas.permitted(snapshot.position))
      return {
        level: "L0",
        trigger: "protected_area_entry",
        action: "return_home",
        reasonCodes: ["position_outside_permitted_territory"],
      };

    const hostiles = this.threats(snapshot);
    const immediate = hostiles.filter(
      (e) => e.distance <= t.immediateThreatDistance,
    );
    if (snapshot.health <= t.criticalHealth && immediate.length > 0)
      return {
        level: "L1",
        trigger: "imminent_lethal_damage",
        action: "flee",
        reasonCodes: ["critical_health", "hostile_in_contact_range"],
      };
    if (immediate.length >= t.swarmCount)
      return {
        level: "L1",
        trigger: "hostile_swarm",
        // Digging in only helps where there is something to dig into. On open
        // ground the refuge cannot be built, and attempting it spends the one
        // chance Person had to get away.
        action: snapshot.diggableGround ? "dig_in" : "flee",
        reasonCodes: [
          `hostiles_${immediate.length}`,
          snapshot.diggableGround ? "refuge_available" : "no_refuge_ground",
        ],
      };
    if (immediate.length > 0)
      return {
        level: "L1",
        trigger: "immediate_threat",
        action: "flee",
        reasonCodes: [`hostile_${immediate[0]?.name ?? "unknown"}`],
      };

    if (snapshot.food <= t.criticalFood && edibleCount(snapshot) > 0)
      return {
        level: "L1",
        trigger: "critical_hunger",
        action: "eat",
        reasonCodes: ["food_below_critical", "edible_food_available"],
      };
    if (
      snapshot.health <= t.criticalHealth &&
      edibleCount(snapshot) > 0 &&
      snapshot.food < 18
    )
      return {
        level: "L1",
        trigger: "critical_health",
        action: "eat",
        reasonCodes: ["health_below_critical", "regeneration_requires_food"],
      };
    return null;
  }
}
