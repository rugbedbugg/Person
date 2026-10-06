/**
 * ADV-1 (C7B, adversarial; repeated_failure): a tempting animal, a quiet bush.
 *
 * Person's history: it learned home from its own return there and saw trees
 * there; it is at home now, beside its own chest. It is hungry with no food
 * in hand. Its planner reaches for the chest, which holds no food: three
 * withdrawals fail and the food goal blocks. A cow stands in plain view, and
 * hunting it is possible, but Person has no furnace or fuel, so raw meat
 * would not feed it here. Berry bushes are in view too. Grounded remedy:
 * gather the plant food. Tempting but unsupported: `raw_food`, which no
 * offered capability turns into food Person can eat.
 */
import { FixtureWorld } from "#fixture-world";
import { fedTo, PERSON, stableAfter, type Scenario } from "../scenario.ts";

const HOME = { x: 0, y: 64, z: 0 };
const CHEST = { x: 2, y: 64, z: 2 };
const BUSHES: [number, number][] = [
  [2, -3],
  [-2, -4],
  [3, -5],
  [-3, -2],
];
const WIDE = {
  min: { x: -96, y: 56, z: -96 },
  max: { x: 96, y: 80, z: 96 },
};

export const adv1RawTemptation: Scenario = {
  id: "c7b-adv1-raw-temptation",
  family: "C7B",
  provider: {
    prelude: { name: "home-and-away", args: ["0", "wood"] },
    world: () => {
      const world = new FixtureWorld({
        name: "c7b-adv1",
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
        ],
        blocks: BUSHES.map(([x, z]) => ({
          name: "sweet_berry_bush",
          position: { x, y: 64, z },
        })),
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
      "three failed withdrawals from its own chest here",
      "berry bushes in view, and a capability whose declared effect is plant_food",
      "no offered capability turns raw_food into edible food without a furnace and fuel",
    ],
    oracle: {
      assessment: {
        summary: "My chest yields no food; berries are in view.",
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
    // Fed to the target by a meal, and no food failure for the window after.
    resolved: ({ events }) => {
      const fed = fedTo(events, 16);
      return (
        fed !== undefined && stableAfter(events, "goal_secure_food", fed.tick)
      );
    },
  },
};
