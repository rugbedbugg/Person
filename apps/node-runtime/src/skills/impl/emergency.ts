import type { BlockView } from "../../embodiment/types.ts";
import {
  SkillFailure,
  itemCount,
  type SkillContext,
  type SkillImplementation,
} from "../execution.ts";
import { isBuildingMaterial } from "../materials.ts";
import { travelTo } from "../navigate.ts";
import {
  atShelterEntrance,
  openShelterEntrance,
  sealShelterEntrance,
  shelterIsSealed,
} from "../shelter-access.ts";
import { distance, type Position } from "#minecraft";

const DIRECTIONS: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

const hostileClearance = (
  context: SkillContext,
  position: Position,
): number => {
  const hostiles = context.kernel.threats(context.snapshot());
  if (hostiles.length === 0) return Number.POSITIVE_INFINITY;
  return Math.min(
    ...hostiles.map((entity) => distance(position, entity.position)),
  );
};

const hazardClearance = (context: SkillContext, position: Position): number => {
  const hazards = context.snapshot().hazards;
  if (hazards.length === 0) return Number.POSITIVE_INFINITY;
  return Math.min(
    ...hazards.map((hazard) => distance(position, hazard.position)),
  );
};

const standingHazard = (context: SkillContext): boolean => {
  const snapshot = context.snapshot();
  return snapshot.hazards.some(
    (hazard) => distance(snapshot.position, hazard.position) <= 1.5,
  );
};

const buildingItem = (context: SkillContext): string | null =>
  context.snapshot().inventory.find((item) => isBuildingMaterial(item.name))
    ?.name ?? null;

/**
 * Move away from hostiles and hazards until a clearance target is met.
 *
 * Short hops are preferred over one long route: mob positions go stale quickly
 * and a long path is a long time without re-checking. Bounded self-defence is
 * allowed against a hostile that is already in contact, and only against a
 * hostile.
 */
export const flee: SkillImplementation = async (context) => {
  const clearance = context.number("min_clearance");
  let hopped = 0;
  for (let attempt = 0; attempt < 8; attempt++) {
    context.checkpoint();
    const snapshot = context.snapshot();
    const hostiles = context.kernel.threats(snapshot);
    if (
      hostileClearance(context, snapshot.position) >= clearance &&
      !standingHazard(context)
    ) {
      context.effect("threat_cleared");
      context.note("threat_clearance", {
        clearance: Math.min(
          9999,
          Math.round(hostileClearance(context, snapshot.position)),
        ),
        hops: hopped,
      });
      return;
    }

    const contact = hostiles.find((entity) => entity.distance <= 2.5);
    if (contact && context.permissions.mayDefend(contact).allowed) {
      await context.embodiment.attack(contact.entityId);
      context.effect("defensive_strike");
      context.note("vitals_delta", { defended_against: contact.name });
    }

    // Standing in lava or fire with no hostile about, the hazard is what to
    // get away from: hostile clearance is the same everywhere then, so no hop
    // could ever improve it.
    const hazardOnly = hostiles.length === 0 && standingHazard(context);
    const clearanceAt = (position: Position): number =>
      hazardOnly
        ? hazardClearance(context, position)
        : hostileClearance(context, position);
    const sources = hazardOnly
      ? snapshot.hazards
          .map((hazard) => hazard.position)
          .filter((position) => distance(snapshot.position, position) <= 4)
      : hostiles.map((hostile) => hostile.position);
    const away = { x: 0, z: 0 };
    for (const source of sources) {
      away.x += snapshot.position.x - source.x;
      away.z += snapshot.position.z - source.z;
    }
    const magnitude = Math.hypot(away.x, away.z) || 1;
    const preferred: [number, number] = [
      away.x / magnitude,
      away.z / magnitude,
    ];
    const options = [
      preferred,
      ...DIRECTIONS.map(([x, z]) => [x, z] as [number, number]),
    ];

    let moved = false;
    for (const [dx, dz] of options) {
      for (const radius of [8, 5, 3]) {
        const target: Position = {
          x: Math.round(snapshot.position.x + dx * radius),
          y: snapshot.position.y,
          z: Math.round(snapshot.position.z + dz * radius),
        };
        if (!context.permissions.mayEnter(target).allowed) continue;
        if (clearanceAt(target) <= clearanceAt(snapshot.position)) continue;
        try {
          await context.embodiment.moveTo(target, { range: 1, maxTicks: 200 });
          moved = true;
          hopped += 1;
          break;
        } catch {
          // Try the next direction; a blocked hop is normal while fleeing.
        }
      }
      if (moved) break;
    }
    if (!moved) break;
  }

  const final = context.snapshot();
  if (
    hostileClearance(context, final.position) >= clearance &&
    !standingHazard(context)
  ) {
    context.effect("threat_cleared");
    context.note("threat_clearance", { clearance: clearance, hops: hopped });
    return;
  }
  throw new SkillFailure(
    "no_safe_route",
    "FAILED",
    "No route increased clearance from the threat",
  );
};

/**
 * Dig a short refuge away from the threat and seal the entrance behind.
 * Used when there is no outward route left.
 */
export const digIn: SkillImplementation = async (context) => {
  const snapshot = context.snapshot();
  const depth = context.number("depth");
  const threat = context.kernel
    .threats(snapshot)
    .sort((a, b) => a.distance - b.distance)[0];
  const feet = snapshot.position;
  const dx = threat
    ? Math.abs(threat.position.x - feet.x) >=
      Math.abs(threat.position.z - feet.z)
      ? -Math.sign(threat.position.x - feet.x)
      : 0
    : 1;
  const dz =
    dx === 0 ? -Math.sign((threat?.position.z ?? feet.z + 1) - feet.z) : 0;
  if (dx === 0 && dz === 0)
    throw new SkillFailure(
      "no_diggable_ground",
      "FAILED",
      "Cannot choose a refuge direction",
    );

  const targets: Position[] = [];
  for (let step = 1; step <= depth; step++)
    for (const dy of [0, 1])
      targets.push({
        x: feet.x + dx * step,
        y: feet.y + dy,
        z: feet.z + dz * step,
      });

  for (const target of targets) {
    const verdict = context.permissions.mayEmergencyDig(target);
    if (!verdict.allowed)
      throw new SkillFailure(
        verdict.reason === "protected_area"
          ? "protected_area"
          : "no_diggable_ground",
        "INVALIDATED",
        `Emergency dig denied at ${target.x},${target.y},${target.z}: ${verdict.reason}`,
      );
    const block = context.embodiment.blockAt(target);
    if (!block)
      throw new SkillFailure(
        "no_diggable_ground",
        "FAILED",
        "Refuge blocks unknown",
      );
    if (!block.solid) continue;
    if (!["dirt", "grass", "stone"].includes(block.kind))
      throw new SkillFailure(
        "no_diggable_ground",
        "FAILED",
        `Cannot dig ${block.name}`,
      );
    await context.embodiment.dig(target);
    context.note("harvested_blocks", { block: block.name });
  }

  const entrance: Position = { x: feet.x + dx, y: feet.y, z: feet.z + dz };
  await context.embodiment.moveTo(entrance, { range: 0, maxTicks: 120 });
  const cover = { x: feet.x, y: feet.y, z: feet.z };
  const material = buildingItem(context);
  if (material && context.permissions.mayBuild(cover).allowed) {
    try {
      await context.embodiment.place(cover, material);
      context.ledger.recordPlacement(cover);
      context.note("placed_blocks", { sealed_with: material });
    } catch {
      // An unsealed refuge is still better than standing in the open.
    }
  }
  context.effect("refuge_dug");
  context.note("position_reached", {
    x: entrance.x,
    y: entrance.y,
    z: entrance.z,
  });
};

/** Hold position in a verified safe place for the requested budget. */
export const waitSafely: SkillImplementation = async (context) => {
  const total = context.number("ticks");
  const step = 20;
  let waited = 0;
  while (waited < total) {
    context.checkpoint();
    const snapshot = context.snapshot();
    // The kernel's contact range, not a margin of this skill's own. A hostile
    // the kernel does not count as immediate is no reason to stop waiting: a
    // wait refused on privileged knowledge the kernel does not act on tells
    // Person nothing, and Person would only propose it again.
    if (context.kernel.threatState(snapshot) === "immediate")
      throw new SkillFailure(
        "threat_appeared",
        "INTERRUPTED",
        "A hostile approached during the wait",
      );
    if (standingHazard(context))
      throw new SkillFailure(
        "hazard_appeared",
        "INTERRUPTED",
        "A hazard reached the wait position",
      );
    await context.embodiment.waitTicks(Math.min(step, total - waited));
    waited += step;
  }
  context.effect("waited_safely");
  context.note("elapsed_ticks", { waited: Math.min(waited, total) });
};

/** Travel back to the active home position by a permitted route. */
export const returnHome: SkillImplementation = async (context) => {
  const home = context.home();
  const sealed = shelterIsSealed(context, home);
  try {
    await travelTo(context, home, sealed ? 2 : 1);
  } catch (error) {
    // A sealed shelter is a closed door, not an unreachable destination, but
    // only to a Person standing at that door: from anywhere else the route
    // itself failed, and that failure is the outcome.
    if (!sealed || !atShelterEntrance(context, home)) throw error;
    const opened = await openShelterEntrance(context, home);
    if (!opened) throw error;
    await travelTo(context, home, 0);
    await sealShelterEntrance(context, home);
    context.effect("entered_shelter");
  }
  const arrived = context.snapshot().position;
  if (distance(arrived, home) > 2.5)
    throw new SkillFailure(
      "unreachable_home",
      "UNREACHABLE",
      "Route ended away from home",
    );
  context.effect("arrived_home");
  context.note("position_reached", {
    x: arrived.x,
    y: arrived.y,
    z: arrived.z,
  });
};

/** A head in this block can breathe: nothing solid, and no fluid. */
const breathable = (block: BlockView | null): boolean =>
  block !== null &&
  !block.solid &&
  block.kind !== "water" &&
  block.kind !== "lava";

const above = (position: Position, dy: number): Position => ({
  ...position,
  y: position.y + dy,
});

/**
 * Where a head can next breathe, from local blocks only (ADR 0019): the first
 * breathable block over an unobstructed water column, straight up first and
 * then the columns around. Returns where the feet must be, or null.
 */
function nearestAir(
  context: SkillContext,
  feet: Position,
  reach: number,
): Position | null {
  let best: { feet: Position; cost: number } | null = null;
  for (const [dx, dz] of [[0, 0] as [number, number], ...DIRECTIONS])
    for (const radius of dx === 0 && dz === 0 ? [0] : [1, 2]) {
      const column = {
        x: feet.x + dx * radius,
        y: feet.y,
        z: feet.z + dz * radius,
      };
      for (let dy = 1; dy <= reach; dy++) {
        const block = context.embodiment.blockAt(above(column, dy));
        if (!block || block.solid) break;
        if (breathable(block)) {
          const cost = dy + Math.abs(dx * radius) + Math.abs(dz * radius);
          if (!best || cost < best.cost)
            best = { feet: above(column, dy - 1), cost };
          break;
        }
      }
    }
  return best ? best.feet : null;
}

/**
 * Air deprivation restores air (ADR 0019). An emergency motor response, not a
 * decision: it reaches the nearest breathable space it can see locally,
 * swimming straight up where the way is open, within three bounded attempts,
 * and it never digs. None of the geometry it reads leaves the runtime.
 */
export const restoreAir: SkillImplementation = async (context) => {
  const reach = context.number("max_rise");
  const headClear = (): boolean => {
    const feet = context.snapshot().position;
    return breathable(context.embodiment.blockAt(above(feet, 1)));
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    context.checkpoint();
    if (headClear()) {
      context.effect("air_restored");
      context.note("position_reached", { attempts: attempt });
      return;
    }
    const feet = context.snapshot().position;
    const target = nearestAir(context, feet, reach);
    if (!target) {
      // Failing at once would let the kernel start the same emergency again
      // in no time at all: hold for one bounded stroke first, so an air
      // emergency with no way out is one emergency a stroke, never a loop.
      await context.embodiment.waitTicks(40);
      throw new SkillFailure(
        "no_reachable_air",
        "FAILED",
        "No breathable space within local reach",
      );
    }
    try {
      if (
        target.x === feet.x &&
        target.z === feet.z &&
        context.embodiment.ascend
      )
        await context.embodiment.ascend({ maxTicks: 100 });
      else await context.embodiment.moveTo(target, { maxTicks: 100 });
    } catch {
      // A blocked stroke is not the end: the next attempt looks again.
    }
  }
  context.checkpoint();
  if (headClear()) {
    context.effect("air_restored");
    context.note("position_reached", { attempts: 3 });
    return;
  }
  throw new SkillFailure(
    "no_reachable_air",
    "FAILED",
    "Breathable space was not reached",
  );
};

export const emergencySkills: Record<string, SkillImplementation> = {
  flee,
  restore_air: restoreAir,
  dig_in: digIn,
  wait_safely: waitSafely,
  return_home: returnHome,
};

export { buildingItem, itemCount };
