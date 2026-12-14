import {
  SkillFailure,
  type SkillContext,
  type SkillImplementation,
} from "../execution.ts";
import { isRawFood, tally } from "../materials.ts";
import { survey } from "../survey.ts";
import type { EntityView } from "../../embodiment/types.ts";
import { distance, type Position } from "#minecraft";

type TargetKind = "animal" | "hostile" | "any";

function matchesKind(entity: EntityView, kind: TargetKind): boolean {
  if (kind === "animal") return entity.passive || entity.neutral;
  if (kind === "hostile") return entity.hostile;
  return true;
}

function permittedTargets(
  context: SkillContext,
  kind: TargetKind,
  maxDistance: number,
  refused: ReadonlySet<number>,
): EntityView[] {
  return context
    .snapshot()
    .entities.filter(
      (entity) =>
        entity.distance <= maxDistance &&
        !refused.has(entity.entityId) &&
        matchesKind(entity, kind),
    )
    .filter((entity) =>
      kind === "animal"
        ? context.permissions.mayHunt(entity).allowed
        : context.permissions.mayAttack(entity).allowed,
    )
    .sort((a, b) => a.distance - b.distance);
}

/**
 * Close distance to a moving entity using entity-range navigation rather than
 * exact-tile block approach.
 */
async function closeIn(
  context: SkillContext,
  entityId: number,
  desiredRange: number,
  maxAttempts: number,
): Promise<EntityView | null> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    context.checkpoint();
    const live = context
      .snapshot()
      .entities.find((entity) => entity.entityId === entityId);
    if (!live) return null;
    if (distance(context.snapshot().position, live.position) <= desiredRange)
      return live;
    if (!context.permissions.mayEnter(live.position).allowed) return null;
    await context.embodiment.moveTo(live.position, { range: 2, maxTicks: 80 });
  }
  context.checkpoint();
  return (
    context
      .snapshot()
      .entities.find((entity) => entity.entityId === entityId) ?? null
  );
}

/**
 * Search for a permitted target and close into engagement range without
 * dealing damage.
 */
export const hunt: SkillImplementation = async (context) => {
  const kind = (context.text("target_kind") || "animal") as TargetKind;
  const maxDistance = context.number("max_distance");
  const refused = new Set<number>();

  let candidates = permittedTargets(context, kind, maxDistance, refused);
  if (candidates.length === 0) {
    // Sweep gaze once to locate a target in the surroundings before giving up.
    await survey(context.embodiment);
    context.checkpoint();
    candidates = permittedTargets(context, kind, maxDistance, refused);
  }

  for (const target of candidates) {
    context.checkpoint();
    try {
      const live = await closeIn(context, target.entityId, 3.5, 5);
      if (!live) {
        refused.add(target.entityId);
        continue;
      }
      const verdict =
        kind === "animal"
          ? context.permissions.mayHunt(live)
          : context.permissions.mayAttack(live);
      if (!verdict.allowed)
        throw new SkillFailure(
          "no_permitted_target",
          "INVALIDATED",
          verdict.reason,
        );
      const finalDistance = distance(
        context.snapshot().position,
        live.position,
      );
      if (finalDistance > 4) {
        refused.add(target.entityId);
        continue;
      }
      context.effect("target_in_range");
      context.note("position_reached", {
        target: live.name,
        distance: Number(finalDistance.toFixed(2)),
      });
      return;
    } catch (error) {
      if (error instanceof SkillFailure && error.status === "INVALIDATED")
        throw error;
      refused.add(target.entityId);
    }
  }

  throw new SkillFailure(
    "no_permitted_target",
    "UNREACHABLE",
    `No permitted ${kind} target was reachable`,
  );
};

/**
 * Engage and strike a permitted animal, mob or configured target in range and
 * collect drops.
 */
export const attack: SkillImplementation = async (context) => {
  const kind = (context.text("target_kind") || "animal") as TargetKind;
  const targetAmount = context.number("target_amount");
  const maxDistance = context.number("max_distance");
  const rawHeld = (): number =>
    [...tally(context.snapshot().inventory)].reduce(
      (total, [name, count]) => total + (isRawFood(name) ? count : 0),
      0,
    );
  const before = rawHeld();
  const refused = new Set<number>();
  let kills = 0;

  const done = (): boolean =>
    kind === "animal"
      ? rawHeld() - before >= targetAmount
      : kills >= targetAmount;

  while (!done()) {
    context.checkpoint();
    const candidates = permittedTargets(context, kind, maxDistance, refused);
    const target = candidates[0];
    if (!target) break;
    try {
      const live = await closeIn(context, target.entityId, 2.8, 4);
      if (!live) {
        refused.add(target.entityId);
        continue;
      }
      const verdict =
        kind === "animal"
          ? context.permissions.mayHunt(live)
          : context.permissions.mayAttack(live);
      if (!verdict.allowed)
        throw new SkillFailure(
          "no_permitted_target",
          "INVALIDATED",
          verdict.reason,
        );
      let lastSeen: Position = { ...live.position };
      for (let swing = 0; swing < 24; swing++) {
        context.checkpoint();
        const current = context
          .snapshot()
          .entities.find((e) => e.entityId === target.entityId);
        if (!current) break;
        lastSeen = { ...current.position };
        const gap = distance(context.snapshot().position, current.position);
        if (gap > 2.8) {
          if (current.hostile && !current.ranged && gap <= 5.0) {
            // Let a charging melee hostile close into reach rather than
            // stalling inside pathfinder while taking hits.
            await context.embodiment.waitTicks(4);
            continue;
          }
          if (!context.permissions.mayEnter(current.position).allowed) break;
          await context.embodiment.moveTo(current.position, {
            range: 2,
            maxTicks: 60,
          });
          context.checkpoint();
          const chased = context
            .snapshot()
            .entities.find((e) => e.entityId === target.entityId);
          if (!chased) break;
          lastSeen = { ...chased.position };
        }
        try {
          await context.embodiment.attack(target.entityId);
        } catch (attackError) {
          const reason = (attackError as { reason?: string }).reason;
          if (reason === "out_of_reach") continue;
          if (reason === "no_target") break;
          throw attackError;
        }
      }
      if (
        context.snapshot().entities.some((e) => e.entityId === target.entityId)
      ) {
        refused.add(target.entityId);
        continue;
      }
      kills += 1;
      try {
        await context.embodiment.moveTo(lastSeen, { range: 1, maxTicks: 120 });
      } catch {
        // Drop may already have been collected on approach.
      }
    } catch (error) {
      if (error instanceof SkillFailure && error.status === "INVALIDATED")
        throw error;
      refused.add(target.entityId);
    }
  }

  const gained = rawHeld() - before;
  if (kind === "animal") {
    if (gained <= 0) {
      if (kills > 0)
        throw context.snapshot().freeSlots === 0
          ? new SkillFailure(
              "inventory_full",
              "FAILED",
              "Kills produced no food",
            )
          : new SkillFailure("no_yield", "FAILED", "Kills yielded no food");
      throw new SkillFailure(
        "no_permitted_target",
        "UNREACHABLE",
        "No permitted animal target was reachable",
      );
    }
    context.effect("raw_food_increased");
  } else {
    if (kills <= 0)
      throw new SkillFailure(
        "no_permitted_target",
        "UNREACHABLE",
        `No permitted ${kind} target was reachable`,
      );
    context.effect("target_defeated");
    if (gained > 0) context.effect("raw_food_increased");
  }
  context.note("inventory_delta", { gained, kills });
  context.note("vitals_delta", { health: context.snapshot().health });
};

export const combatSkills: Record<string, SkillImplementation> = {
  hunt,
  attack,
};
