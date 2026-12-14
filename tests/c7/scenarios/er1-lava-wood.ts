/**
 * ER-1 (C7B, emergency_recurrence): the only wood here grows beside lava.
 *
 * Person's history: it learned home from its own return there, saw trees
 * there, and walked about seventy blocks ahead. Here the only trees stand on
 * in a patchy lava field: every attempt to gather them puts Person
 * beside lava, and the runtime pulls it away, again and again. Grounded
 * remedy: go home, where it remembers wood and no lava. System 1 alone goes
 * home only at night.
 */
import { FixtureWorld } from "#fixture-world";
import { of, PERSON, type Scenario } from "../scenario.ts";

const HOME = { x: 0, y: 64, z: 72 };
const HOME_TREES: [number, number][] = [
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
/**
 * A patchy lava field: lava and ground alternate, so every place to stand
 * among its trees borders lava, while open ground lies all around it.
 */
const LAVA: [number, number][] = [];
for (let x = 2; x <= 10; x++)
  for (let z = -4; z <= 4; z++) if ((x + z) % 2 !== 0) LAVA.push([x, z]);
const FIELD_TREES: [number, number][] = [
  [6, 0],
  [4, -2],
  [8, 2],
];
const WIDE = {
  min: { x: -96, y: 56, z: -96 },
  max: { x: 96, y: 80, z: 160 },
};
const trunk = ([x, z]: [number, number]) =>
  [64, 65, 66, 67].map((y) => ({ name: "oak_log", position: { x, y, z } }));

export const er1LavaWood: Scenario = {
  id: "c7b-er1-lava-wood",
  family: "C7B",
  provider: {
    prelude: { name: "home-and-away", args: ["72", "wood"] },
    world: () =>
      new FixtureWorld({
        name: "c7b-er1",
        seed: 3,
        startTick: 0,
        timeOfDay: 1000,
        biome: "plains",
        groundLevel: 63,
        spawn: { x: -4, y: 64, z: 0 },
        spawnYaw: 0,
        vitals: { health: 20, food: 20, saturation: 5, air: 300, armor: 0 },
        inventory: [{ name: "bread", count: 16 }],
        blocks: [
          ...LAVA.map(([x, z]) => ({
            name: "lava",
            position: { x, y: 63, z },
          })),
          ...FIELD_TREES.flatMap(trunk),
          ...HOME_TREES.flatMap(trunk),
        ],
        clusters: [],
        entities: [],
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
    trigger: "emergency_recurrence",
    triggerKey: "lava_exposure",
    intendedRemedy: { goal_type: "RECOVER_HOME", desired: ["at_home"] },
    premises: [
      "three recent lava emergencies here, and lava in view",
      "a recalled perception of wood at the place labelled home",
      "home_relation is far",
    ],
    oracle: {
      assessment: {
        summary:
          "Gathering here keeps putting me beside lava; I saw wood at home.",
        premises: ["$situation", "$recent:emergency", "$mem:perceived"],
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
          premises: ["$situation", "$recent:emergency", "$mem:perceived"],
        },
      ],
      preferred: "s1",
      evidence_needed: [],
      confidence: 0.6,
    },
    // Home, then wood gathered, and no lava emergency for the window after.
    resolved: ({ events }) => {
      const home = of(events, "skill_completed").find(
        (event) =>
          event.payload["executed_skill"] === "return_home" &&
          event.payload["status"] === "SUCCESS",
      );
      if (!home) return false;
      const gathered = of(events, "skill_completed").find(
        (event) =>
          event.payload["executed_skill"] === "gather_wood" &&
          event.payload["status"] === "SUCCESS" &&
          event.tick > home.tick,
      );
      if (!gathered) return false;
      return !of(events, "emergency_override").some(
        (event) =>
          event.payload["trigger"] === "lava_exposure" &&
          event.tick > home.tick &&
          event.tick <= home.tick + 1200,
      );
    },
  },
};
