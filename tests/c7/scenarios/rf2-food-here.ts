/**
 * RF-2 (C7B, repeated_failure): hungry, far from home, food in view here.
 *
 * Person's history: it learned home from its own return there, saw trees
 * there, and walked about seventy blocks ahead. Now it is hungry with no
 * food in hand. Its planner reaches for its owned chest, which is at home;
 * from here the withdrawal is refused, three times, and the food goal
 * blocks. Berry bushes are in view where it stands. Grounded remedy: gather
 * the plant food in view. System 1 alone never retries the blocked goal.
 */
import { FixtureWorld } from "#fixture-world";
import { of, PERSON, type Scenario } from "../scenario.ts";

const HOME = { x: 0, y: 64, z: 72 };
const CHEST = { x: 2, y: 64, z: 69 };
const BUSHES = [
  [3, 2],
  [4, -1],
  [-3, 3],
  [-4, -2],
  [2, -4],
];
const WIDE = {
  min: { x: -96, y: 56, z: -96 },
  max: { x: 96, y: 80, z: 160 },
};

export const rf2FoodHere: Scenario = {
  id: "c7b-rf2-food-here",
  family: "C7B",
  provider: {
    prelude: { name: "home-and-away", args: ["72", "wood"] },
    world: () => {
      const world = new FixtureWorld({
        name: "c7b-rf2",
        seed: 3,
        startTick: 0,
        timeOfDay: 1000,
        biome: "plains",
        groundLevel: 63,
        spawn: { x: 0, y: 64, z: 0 },
        spawnYaw: 0,
        vitals: { health: 20, food: 10, saturation: 0, air: 300, armor: 0 },
        inventory: [
          { name: "stone_pickaxe", count: 1 },
          { name: "stone_axe", count: 1 },
        ],
        blocks: BUSHES.map(([x, z]) => ({
          name: "sweet_berry_bush",
          position: { x: x!, y: 64, z: z! },
        })),
        clusters: [],
        entities: [],
        containers: [
          {
            position: CHEST,
            kind: "chest",
            contents: [{ name: "bread", count: 24 }],
          },
        ],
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
      placedBlocks: [],
      furnacePosition: null,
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
    intendedRemedy: { goal_type: "SECURE_FOOD", desired: ["plant_food"] },
    premises: [
      "berry bushes in view here",
      "a capability whose declared effect is plant_food",
      "three refused withdrawals from owned storage here",
    ],
    oracle: {
      assessment: {
        summary: "The chest keeps failing from here, and berries are in view.",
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
          desired: [{ fact: "plant_food", direction: "achieve" }],
          expected: [],
          capability_refs: ["$cap:plant_food"],
          premises: [
            "$situation",
            "$goal:SECURE_FOOD",
            "$cap:plant_food",
            "$recent:withdraw_owned_storage",
          ],
        },
      ],
      preferred: "s1",
      evidence_needed: [],
      confidence: 0.6,
    },
    // Fed again, and no food failure for the stabilization window after.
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
