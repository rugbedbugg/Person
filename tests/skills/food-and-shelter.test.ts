import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../support/harness.ts";

const base = {
  name: "food",
  seed: 3,
  startTick: 0,
  timeOfDay: 1000,
  biome: "plains",
  groundLevel: 63,
  spawn: { x: 0, y: 64, z: 0 },
  vitals: { health: 20, food: 10, saturation: 0, air: 300, armor: 0 },
  inventory: [],
  blocks: [],
  clusters: [],
  entities: [],
  containers: [],
  events: [],
};

test("hunt closes into range of a permitted animal without dealing damage", async () => {
  const world = await harness({
    world: {
      ...base,
      entities: [
        { name: "cow", position: { x: 8, y: 64, z: 0 } },
        { name: "cow", position: { x: 2, y: 64, z: 2 }, named: true },
        { name: "sheep", position: { x: -2, y: 64, z: 1 }, tamed: true },
      ],
    },
  });
  const result = await world.run("hunt", {
    target_kind: "animal",
    max_distance: 16,
  });
  assert.equal(result.status, "SUCCESS", JSON.stringify(result.reasonCodes));
  assert.ok(result.evidenceKinds.includes("position_reached"));
  assert.equal(
    world.world.findEntities().length,
    3,
    "hunt must not kill or remove any entity",
  );
  assert.equal(
    result.inventoryDelta.filter((item) => item.delta > 0).length,
    0,
  );
});

test("attack takes only unnamed, untamed passive animals by default", async () => {
  const world = await harness({
    world: {
      ...base,
      entities: [
        { name: "cow", position: { x: 3, y: 64, z: 0 } },
        { name: "cow", position: { x: 2, y: 64, z: 2 }, named: true },
        { name: "sheep", position: { x: -2, y: 64, z: 1 }, tamed: true },
      ],
    },
  });
  const result = await world.run("attack", {
    target_kind: "animal",
    target_amount: 1,
    max_distance: 16,
  });
  assert.equal(result.status, "SUCCESS", JSON.stringify(result.reasonCodes));
  assert.ok(
    result.inventoryDelta.some(
      (item) => item.name === "beef" && item.delta > 0,
    ),
  );

  const survivors = world.world.findEntities();
  assert.ok(
    survivors.some((entity) => entity.named),
    "the named animal must still be alive",
  );
  assert.ok(
    survivors.some((entity) => entity.tamed),
    "the tamed animal must still be alive",
  );
});

test("hunt and attack engage hostile mobs while swarms still preempt", async () => {
  const single = await harness({
    world: {
      ...base,
      entities: [{ name: "zombie", position: { x: 5, y: 64, z: 0 } }],
    },
  });
  const tracked = await single.run("hunt", {
    target_kind: "hostile",
    max_distance: 16,
  });
  assert.equal(tracked.status, "SUCCESS", JSON.stringify(tracked.reasonCodes));
  assert.equal(single.world.findEntities().length, 1);

  const defeated = await single.run("attack", {
    target_kind: "hostile",
    target_amount: 1,
    max_distance: 16,
  });
  assert.equal(
    defeated.status,
    "SUCCESS",
    JSON.stringify(defeated.reasonCodes),
  );
  assert.equal(single.world.findEntities().length, 0);

  const swarm = await harness({
    world: {
      ...base,
      entities: [
        { name: "zombie", position: { x: 3, y: 64, z: 0 } },
        { name: "zombie", position: { x: 4, y: 64, z: 1 } },
        { name: "zombie", position: { x: 4, y: 64, z: -1 } },
      ],
    },
  });
  const preempted = await swarm.run("attack", {
    target_kind: "hostile",
    target_amount: 1,
    max_distance: 16,
  });
  assert.equal(preempted.status, "PREEMPTED");
  assert.ok(preempted.reasonCodes.includes("hostile_swarm"));
});

test("eat raises hunger and stops at the target", async () => {
  const world = await harness({
    world: { ...base, inventory: [{ name: "cooked_beef", count: 4 }] },
  });
  const result = await world.run("eat", { target_food: 18 });
  assert.equal(result.status, "SUCCESS", JSON.stringify(result.reasonCodes));
  assert.ok(world.world.snapshot().food >= 18);
  assert.ok(result.evidenceKinds.includes("vitals_delta"));
});

test("eat is INVALIDATED with nothing edible", async () => {
  const world = await harness({
    world: { ...base, inventory: [{ name: "oak_log", count: 4 }] },
  });
  const result = await world.run("eat", { target_food: 18 });
  assert.equal(result.status, "INVALIDATED");
  assert.ok(result.reasonCodes.includes("no_food"));
});

test("cooking requires an owned furnace and fuel, then produces cooked food", async () => {
  const world = await harness({
    world: {
      ...base,
      inventory: [
        { name: "beef", count: 3 },
        { name: "coal", count: 2 },
        { name: "cobblestone", count: 16 },
        { name: "oak_log", count: 6 },
      ],
    },
  });
  const noFurnace = await world.run("cook_food", { target_amount: 2 });
  assert.equal(noFurnace.status, "INVALIDATED");
  assert.ok(noFurnace.reasonCodes.includes("no_furnace"));

  const built = await world.run("craft_furnace");
  assert.equal(built.status, "SUCCESS", JSON.stringify(built.reasonCodes));
  assert.ok(
    world.ledger.furnacePosition,
    "the furnace position must be recorded",
  );

  const cooked = await world.run("cook_food", { target_amount: 2 });
  assert.equal(cooked.status, "SUCCESS", JSON.stringify(cooked.reasonCodes));
  assert.ok(
    cooked.inventoryDelta.some(
      (item) => item.name === "cooked_beef" && item.delta === 2,
    ),
  );
  assert.ok(cooked.evidenceKinds.includes("smelted_items"));
});

test("shelter is built, verified, reopened and repaired", async () => {
  const world = await harness({
    world: { ...base, inventory: [{ name: "oak_log", count: 40 }] },
  });
  const built = await world.run("build_basic_shelter");
  assert.equal(built.status, "SUCCESS", JSON.stringify(built.reasonCodes));
  assert.ok(built.evidenceKinds.includes("shelter_verified"));
  assert.equal(world.ledger.home.shelterState, "complete");

  // Knock a block out and repair it.
  world.world.setBlock({ x: 1, y: 64, z: 1 }, "air");
  const repaired = await world.run("repair_shelter");
  assert.equal(
    repaired.status,
    "SUCCESS",
    JSON.stringify(repaired.reasonCodes),
  );
  assert.ok(world.world.blockAt({ x: 1, y: 64, z: 1 })?.solid);
});

test("building without materials is INVALIDATED rather than half-built", async () => {
  const world = await harness({
    world: { ...base, inventory: [{ name: "oak_log", count: 3 }] },
  });
  const result = await world.run("build_basic_shelter");
  assert.equal(result.status, "INVALIDATED");
  assert.ok(result.reasonCodes.includes("missing_materials"));
});
