/**
 * `return_home` and a sealed shelter: the doorway is opened only by a Person
 * standing at it. Found by a C7 scripted control: a route that failed far
 * from home was reported as an attempt to dig the door from there.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { EmbodimentError } from "#node-runtime";
import {
  shelterEntrance,
  shelterPlan,
} from "../../apps/node-runtime/src/skills/shelter-plan.ts";
import { harness } from "../support/harness.ts";

async function sealedHome(home: { x: number; y: number; z: number }) {
  const h = await harness({
    home,
    world: {
      blocks: shelterPlan(home).map((position) => ({
        name: "dirt",
        position,
      })),
      inventory: [{ name: "dirt", count: 8 }],
    },
  });
  for (const position of shelterPlan(home)) h.ledger.recordPlacement(position);
  return h;
}

test("a failed route to a distant sealed shelter is the outcome, and its door is not touched", async () => {
  const home = { x: 0, y: 64, z: 40 };
  const h = await sealedHome(home);
  const dug: unknown[] = [];
  const dig = h.world.dig.bind(h.world);
  h.world.dig = async (position) => {
    dug.push(position);
    return dig(position);
  };
  h.world.moveTo = async () => {
    throw new EmbodimentError("no_route", "No walkable route to 0,64,40");
  };
  const result = await h.run("return_home");
  assert.notEqual(result.status, "SUCCESS");
  assert.match(
    String(result.evidenceDetails["failure_message"]),
    /No walkable route/,
  );
  assert.deepEqual(dug, [], "no doorway block is dug from afar");
  for (const position of shelterEntrance(home))
    assert.equal(h.world.blockAt(position)?.solid, true);
});

test("at its door, a sealed shelter is still opened, entered and sealed again", async () => {
  const home = { x: 0, y: 64, z: 4 };
  const h = await sealedHome(home);
  const moveTo = h.world.moveTo.bind(h.world);
  let refused = false;
  // The first approach meets the closed door; later ones walk normally.
  h.world.moveTo = async (target, options) => {
    if (!refused) {
      refused = true;
      throw new EmbodimentError("no_route", "No walkable route to 0,64,4");
    }
    return moveTo(target, options);
  };
  const result = await h.run("return_home");
  assert.equal(
    result.status,
    "SUCCESS",
    JSON.stringify(result.evidenceDetails),
  );
  assert.ok(result.effects.includes("entered_shelter"));
  for (const position of shelterEntrance(home))
    assert.equal(h.world.blockAt(position)?.solid, true, "sealed again");
});
