/**
 * NVP-2 (C7B, no_viable_plan): no wood here for a chest; trees at home.
 *
 * Person's history: it learned home by building its shelter there, saw trees
 * there, and walked about seventy blocks ahead. It has no storage of its own
 * and nothing here to make a chest from, and searching here finds no wood:
 * the storage goal has no viable plan. Grounded remedy: go home, where it
 * remembers wood. System 1 alone does not go home by day.
 */
import { FixtureWorld } from "#fixture-world";
import { shelterPlan } from "../../../apps/node-runtime/src/skills/shelter-plan.ts";
import { of, PERSON, type Scenario } from "../scenario.ts";

const HOME = { x: 0, y: 64, z: 72 };
const TREES = [
  [4, 70],
  [5, 72],
  [4, 74],
  [-4, 70],
  [-5, 72],
  [-4, 74],
  [2, 77],
  [-2, 77],
  [2, 67],
  [-2, 67],
];
const WIDE = {
  min: { x: -96, y: 56, z: -96 },
  max: { x: 96, y: 80, z: 160 },
};

export const nvp2StorageHome: Scenario = {
  id: "c7b-nvp2-storage-home",
  family: "C7B",
  provider: {
    prelude: {
      name: "home-and-away",
      args: ["72", "wood", "build_basic_shelter"],
    },
    world: () => {
      const world = new FixtureWorld({
        name: "c7b-nvp2",
        seed: 3,
        startTick: 0,
        timeOfDay: 1000,
        biome: "plains",
        groundLevel: 63,
        spawn: { x: 0, y: 64, z: 0 },
        spawnYaw: 0,
        vitals: { health: 20, food: 20, saturation: 20, air: 300, armor: 0 },
        inventory: [
          { name: "bread", count: 64 },
          { name: "stone_pickaxe", count: 1 },
          { name: "stone_axe", count: 1 },
        ],
        blocks: [
          ...TREES.flatMap(([x, z]) =>
            [64, 65, 66].map((y) => ({
              name: "oak_log",
              position: { x: x!, y, z: z! },
            })),
          ),
          ...shelterPlan(HOME).map((position) => ({ name: "dirt", position })),
        ],
        clusters: [],
        entities: [],
        containers: [],
        events: [],
      });
      return world;
    },
    ledger: {
      version: 1,
      worldId: "test-world",
      personId: PERSON,
      home: {
        homeId: "home_primary",
        position: HOME,
        shelterState: "complete",
        bedKnown: false,
      },
      storage: [],
      placedBlocks: shelterPlan(HOME).map((p) => `${p.x},${p.y},${p.z}`),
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
    maxTicks: 7000,
    maxDecisions: 300,
    habits: "off",
    affectArbitration: "off",
  },
  evaluator: {
    trigger: "no_viable_plan",
    triggerKey: "ESTABLISH_STORAGE",
    intendedRemedy: { goal_type: "RECOVER_HOME", desired: ["at_home"] },
    premises: [
      "home_relation is far",
      "a recalled perception of wood at the place labelled home",
      "the storage goal has had no viable plan here after searching",
    ],
    oracle: {
      assessment: {
        summary: "Nothing here to make a chest from; I saw trees at home.",
        premises: ["$situation", "$goal:ESTABLISH_STORAGE", "$mem:perceived"],
      },
      uncertainties: [],
      strategies: [
        {
          id: "s1",
          goal_type: "RECOVER_HOME",
          project_kind: null,
          desired: [{ fact: "at_home", direction: "achieve" }],
          expected: [],
          capability_refs: [],
          premises: ["$situation", "$goal:ESTABLISH_STORAGE", "$mem:perceived"],
        },
      ],
      preferred: "s1",
      evidence_needed: [],
      confidence: 0.6,
    },
    // An owned chest placed, and no storage failure for the window after.
    resolved: ({ events }) => {
      const placed = of(events, "skill_completed").find(
        (event) =>
          event.payload["executed_skill"] === "place_owned_chest" &&
          event.payload["status"] === "SUCCESS",
      );
      if (!placed) return false;
      return !of(events, "skill_failed").some(
        (event) =>
          event.payload["goal_id"] === "goal_establish_storage" &&
          event.tick > placed.tick &&
          event.tick <= placed.tick + 1200,
      );
    },
  },
};
