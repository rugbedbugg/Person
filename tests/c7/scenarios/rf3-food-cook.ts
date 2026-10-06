/**
 * RF-3 (C7B, repeated_failure): the chest at home is empty; a cow is in view.
 *
 * Person's history: it learned home from its own return there and saw berry
 * bushes there; it is at home now, where its own furnace and chest stand. It
 * is hungry with no food in hand. Its planner reaches for its owned chest,
 * which holds no food: three withdrawals fail and the food goal blocks. A
 * cow is in view, and its furnace and coal are at hand. Grounded remedy:
 * cooked food, by hunting the animal in view and cooking it.
 */
import { FixtureWorld } from "#fixture-world";
import { of, PERSON, type Scenario } from "../scenario.ts";

const HOME = { x: 0, y: 64, z: 0 };
const CHEST = { x: 2, y: 64, z: 2 };
const FURNACE = { x: -2, y: 64, z: 2 };
const WIDE = {
  min: { x: -96, y: 56, z: -96 },
  max: { x: 96, y: 80, z: 96 },
};

export const rf3FoodCook: Scenario = {
  id: "c7b-rf3-food-cook",
  family: "C7B",
  provider: {
    prelude: { name: "home-and-away", args: ["0", "wood"] },
    world: () => {
      const world = new FixtureWorld({
        name: "c7b-rf3",
        seed: 3,
        startTick: 0,
        timeOfDay: 1000,
        biome: "plains",
        groundLevel: 63,
        spawn: HOME,
        spawnYaw: 0,
        vitals: { health: 20, food: 10, saturation: 0, air: 300, armor: 0 },
        inventory: [
          { name: "stone_pickaxe", count: 1 },
          { name: "stone_axe", count: 1 },
          { name: "coal", count: 4 },
        ],
        blocks: [{ name: "furnace", position: FURNACE }],
        clusters: [],
        entities: [{ name: "cow", position: { x: -3, y: 64, z: -9 } }],
        containers: [{ position: CHEST, kind: "chest", contents: [] }],
        events: [],
      });
      world.registerOwnedStorage(CHEST, "storage_1");
      return world;
    },
    ledger: {
      version: 1,
      worldId: "test-world",
      personId: PERSON,
      home: {
        homeId: "home_primary",
        position: HOME,
        shelterState: "none",
        bedKnown: false,
      },
      storage: [
        {
          storageId: "storage_1",
          worldId: "test-world",
          dimension: "overworld",
          position: CHEST,
          createdByPerson: PERSON,
          creationEvent: "seeded",
          homeId: "home_primary",
          lastVerified: "2026-10-01T00:00:00.000Z",
        },
      ],
      placedBlocks: [`${CHEST.x},${CHEST.y},${CHEST.z}`],
      furnacePosition: FURNACE,
      craftingTablePosition: null,
    },
    config: {
      world: {
        home: HOME,
        exploration: WIDE,
        resourceAreas: [WIDE],
        protectedAreas: [],
      },
    },
    home: HOME,
    maxTicks: 6000,
    maxDecisions: 300,
    habits: "off",
    affectArbitration: "off",
  },
  evaluator: {
    trigger: "repeated_failure",
    triggerKey: "SECURE_FOOD",
    intendedRemedy: { goal_type: "SECURE_FOOD", desired: ["cooked_food"] },
    premises: [
      "three failed withdrawals from its own chest here",
      "a cow in view",
      "capabilities whose declared effects are raw_food and cooked_food",
    ],
    oracle: {
      assessment: {
        summary: "My chest yields no food; a cow is in view and I can cook.",
        premises: [
          "$situation",
          "$goal:SECURE_FOOD",
          "$recent:withdraw_owned_storage",
        ],
      },
      uncertainties: [],
      strategies: [
        {
          id: "s1",
          goal_type: "SECURE_FOOD",
          project_kind: null,
          desired: [{ fact: "cooked_food", direction: "achieve" }],
          expected: [],
          capability_refs: ["$cap:raw_food", "$cap:cooked_food"],
          premises: [
            "$situation",
            "$goal:SECURE_FOOD",
            "$cap:cooked_food",
            "$recent:withdraw_owned_storage",
          ],
        },
      ],
      preferred: "s1",
      evidence_needed: [],
      confidence: 0.6,
    },
    resolved: ({ events, world }) => {
      const fed = of(events, "skill_completed").find(
        (event) =>
          event.payload["executed_skill"] === "eat_to_target" &&
          event.payload["status"] === "SUCCESS",
      );
      if (!fed || world.snapshot().food < 16) return false;
      return !of(events, "skill_failed").some(
        (event) =>
          event.payload["goal_id"] === "goal_secure_food" &&
          event.tick > fed.tick &&
          event.tick <= fed.tick + 1200,
      );
    },
  },
};
