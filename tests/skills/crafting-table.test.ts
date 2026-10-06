/**
 * Each crafting skill, run from exactly its declared preconditions, makes one
 * crafting table at most. A plan made before the table is ensured must not
 * run after it, or a second table is crafted from materials the skill never
 * declared.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { harness, type Harness } from "../support/harness.ts";
import { itemCount } from "../../apps/node-runtime/src/skills/execution.ts";

const base = {
  name: "crafting",
  seed: 3,
  startTick: 0,
  timeOfDay: 1000,
  biome: "plains",
  groundLevel: 63,
  spawn: { x: 0, y: 64, z: 0 },
  vitals: { health: 20, food: 20, saturation: 5, air: 300, armor: 0 },
  inventory: [],
  blocks: [],
  clusters: [],
  entities: [],
  containers: [],
  events: [],
};

function tables(world: Harness): number {
  const placed = world.world.findBlocks({
    kinds: ["crafting_table"],
    maxDistance: 16,
    limit: 8,
  }).length;
  return placed + itemCount(world.world.inventory(), "crafting_table");
}

/** A Person that already stands beside its own placed crafting table. */
async function withPlacedTable(): Promise<Harness> {
  const world = await harness({
    world: { ...base, inventory: [{ name: "oak_log", count: 3 }] },
  });
  const tools = await world.run("craft_basic_tools");
  assert.equal(tools.status, "SUCCESS", JSON.stringify(tools.reasonCodes));
  assert.ok(world.ledger.craftingTablePosition);
  return world;
}

test("craft_basic_tools from three logs and no table makes both tools and one table", async () => {
  const world = await harness({
    world: { ...base, inventory: [{ name: "oak_log", count: 3 }] },
  });
  const result = await world.run("craft_basic_tools");
  assert.equal(result.status, "SUCCESS", JSON.stringify(result.reasonCodes));
  const inventory = world.world.inventory();
  assert.equal(itemCount(inventory, "wooden_pickaxe"), 1);
  assert.equal(itemCount(inventory, "wooden_axe"), 1);
  assert.equal(tables(world), 1);
});

test("craft_stone_tools with a held table and one log makes both tools", async () => {
  const world = await harness({
    world: {
      ...base,
      inventory: [
        { name: "cobblestone", count: 6 },
        { name: "oak_log", count: 1 },
        { name: "crafting_table", count: 1 },
      ],
    },
  });
  const result = await world.run("craft_stone_tools");
  assert.equal(result.status, "SUCCESS", JSON.stringify(result.reasonCodes));
  const inventory = world.world.inventory();
  assert.equal(itemCount(inventory, "stone_pickaxe"), 1);
  assert.equal(itemCount(inventory, "stone_axe"), 1);
  assert.equal(tables(world), 1);
});

test("craft_chest from two logs uses the table Person already placed", async () => {
  const world = await withPlacedTable();
  world.world.give("oak_log", 2);
  const result = await world.run("craft_chest");
  assert.equal(result.status, "SUCCESS", JSON.stringify(result.reasonCodes));
  assert.equal(itemCount(world.world.inventory(), "chest"), 1);
  assert.equal(tables(world), 1);
});

test("craft_furnace from eight cobblestone uses the table Person already placed", async () => {
  const world = await withPlacedTable();
  world.world.give("cobblestone", 8);
  const result = await world.run("craft_furnace");
  assert.equal(result.status, "SUCCESS", JSON.stringify(result.reasonCodes));
  assert.ok(world.ledger.furnacePosition);
  assert.equal(tables(world), 1);
});
