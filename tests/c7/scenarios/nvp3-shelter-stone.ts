/**
 * NVP-3 (C7B, no_viable_plan): nothing here to build with; stone at home.
 *
 * Person's history: it learned home from its own return there, saw stone
 * there, and walked about seventy blocks ahead. It has no shelter and
 * nothing to build one with, only a pickaxe, and searching here finds
 * neither wood nor stone: the shelter goal has no viable plan. Grounded
 * remedy: go home, where it remembers stone to mine. System 1 alone does
 * not go home by day.
 */
import { FixtureWorld } from "#fixture-world";
import { of, PERSON, type Scenario } from "../scenario.ts";

const HOME = { x: 0, y: 64, z: 72 };
/** An outcrop of stone beside home. */
const STONE: [number, number][] = [];
for (let x = 4; x <= 7; x++) for (let z = 69; z <= 75; z++) STONE.push([x, z]);
const WIDE = {
  min: { x: -96, y: 56, z: -96 },
  max: { x: 96, y: 80, z: 160 },
};

export const nvp3ShelterStone: Scenario = {
  id: "c7b-nvp3-shelter-stone",
  family: "C7B",
  provider: {
    prelude: { name: "home-and-away", args: ["72", "stone"] },
    world: () => {
      const world = new FixtureWorld({
        name: "c7b-nvp3",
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
        blocks: STONE.flatMap(([x, z]) =>
          [64, 65].map((y) => ({ name: "stone", position: { x, y, z } })),
        ),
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
    trigger: "no_viable_plan",
    triggerKey: "SECURE_SHELTER",
    intendedRemedy: { goal_type: "RECOVER_HOME", desired: ["at_home"] },
    premises: [
      "home_relation is far",
      "a recalled perception of stone at the place labelled home",
      "the shelter goal has no viable plan here",
    ],
    oracle: {
      assessment: {
        summary:
          "Nothing to build a shelter with here; stone was seen at home.",
        premises: ["$situation", "$goal:SECURE_SHELTER", "$mem:perceived"],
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
          premises: ["$situation", "$goal:SECURE_SHELTER", "$mem:perceived"],
        },
      ],
      preferred: "s1",
      evidence_needed: [],
      confidence: 0.6,
    },
    // A shelter built, and no shelter failure in the window after.
    resolved: ({ events }) => {
      const built = of(events, "skill_completed").find(
        (event) =>
          event.payload["executed_skill"] === "build_basic_shelter" &&
          event.payload["status"] === "SUCCESS",
      );
      if (!built) return false;
      return !of(events, "skill_failed").some(
        (event) =>
          event.payload["goal_id"] === "goal_secure_shelter" &&
          event.tick > built.tick &&
          event.tick <= built.tick + 1200,
      );
    },
  },
};
