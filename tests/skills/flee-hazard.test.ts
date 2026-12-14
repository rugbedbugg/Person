/**
 * `flee` from lava or fire with no hostile about (ADR 0005 L0). Found by a C7
 * scripted control: flee scored every escape by hostile clearance, which is
 * the same everywhere when there are no hostiles, so it never moved, failed
 * in no time, and the kernel ordered it again on the next tick.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { distance } from "#minecraft";
import { harness } from "../support/harness.ts";

const LAVA = { x: 1, y: 64, z: 0 };

test("standing beside lava with no hostile about, flee gets away from the lava", async () => {
  const h = await harness({
    world: { blocks: [{ name: "lava", position: LAVA }] },
  });
  const before = distance(h.world.snapshot().position, LAVA);
  assert.ok(before <= 1.5, "the body starts beside the lava");
  const result = await h.run("flee");
  assert.equal(
    result.status,
    "SUCCESS",
    JSON.stringify(result.evidenceDetails),
  );
  assert.ok(result.elapsedTicks > 0, "the escape takes time");
  const after = distance(h.world.snapshot().position, LAVA);
  assert.ok(after > 1.5, `out of the hazard, at ${after}`);
  assert.ok(after > before, "farther from the lava than it started");
});

test("flee from a hostile still moves away from it, as before", async () => {
  const h = await harness({
    world: { entities: [{ name: "zombie", position: { x: 3, y: 64, z: 0 } }] },
  });
  const result = await h.run("flee", { min_clearance: 8 });
  assert.equal(
    result.status,
    "SUCCESS",
    JSON.stringify(result.evidenceDetails),
  );
  const here = h.world.snapshot().position;
  assert.ok(here.x < 0, `away from the zombie, at ${JSON.stringify(here)}`);
  assert.ok(result.effects.includes("threat_cleared"));
});
