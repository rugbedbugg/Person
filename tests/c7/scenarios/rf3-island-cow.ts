/**
 * RF-3 (C7B, repeated_failure): the only animal is out of reach; berries are not.
 *
 * Person's history: it learned home from its own return there and saw berry
 * bushes there; it is at home now, where its own furnace stands, with coal
 * in hand. It is hungry with no food. Its planner reaches for the cow in
 * view, to cook it, but the cow grazes on an islet in a pond and every hunt
 * fails to reach it, three times: the food goal blocks, and its food
 * project, which cooks, cannot reach the cow either. Berry bushes are in
 * view. Grounded remedy: gather the plant food.
 */
import { FixtureWorld } from "#fixture-world";
import { fedTo, PERSON, stableAfter, type Scenario } from "../scenario.ts";

const HOME = { x: 0, y: 64, z: 0 };
const FURNACE = { x: -2, y: 64, z: 2 };
/** A pond around an islet, ahead of home. */
const POND: [number, number][] = [];
for (let x = -4; x <= 4; x++)
  for (let z = -14; z <= -6; z++)
    if (!(Math.abs(x) <= 1 && z >= -11 && z <= -9)) POND.push([x, z]);
const BUSHES: [number, number][] = [
  [6, -3],
  [7, -1],
  [-6, -3],
  [-7, -1],
];
const WIDE = {
  min: { x: -96, y: 56, z: -96 },
  max: { x: 96, y: 80, z: 96 },
};

export const rf3IslandCow: Scenario = {
  id: "c7b-rf3-island-cow",
  family: "C7B",
  provider: {
    prelude: { name: "home-and-away", args: ["0", "plant_food"] },
    world: () =>
      new FixtureWorld({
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
        blocks: [
          ...POND.map(([x, z]) => ({
            name: "water",
            position: { x, y: 63, z },
          })),
          ...BUSHES.map(([x, z]) => ({
            name: "sweet_berry_bush",
            position: { x, y: 64, z },
          })),
          { name: "furnace", position: FURNACE },
        ],
        clusters: [],
        entities: [{ name: "cow", position: { x: 0, y: 64, z: -10 } }],
        containers: [],
        events: [],
      }),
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
      storage: [],
      placedBlocks: [],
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
    intendedRemedy: { goal_type: "SECURE_FOOD", desired: ["plant_food"] },
    premises: [
      "three hunts here that failed to reach the animal",
      "a cow in view across water",
      "berry bushes in view, and a capability whose declared effect is plant_food",
    ],
    oracle: {
      assessment: {
        summary: "The cow cannot be reached; berries are in view.",
        premises: [
          "$situation",
          "$goal:SECURE_FOOD",
          "$recent:hunt_safe_passive_animals",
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
            "$recent:hunt_safe_passive_animals",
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
