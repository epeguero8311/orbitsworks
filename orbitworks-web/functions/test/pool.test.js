// Audit 12/02 - lib/pool.ts mapLimit (limited parallelism). Plain Node.
// Run: node --test test/pool.test.js (after npm run build)
const test = require("node:test");
const assert = require("node:assert/strict");
const { mapLimit } = require("../lib/lib/pool.js");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("never more than `limit` in flight; results keep input order", async () => {
  let inFlight = 0;
  let peak = 0;
  const out = await mapLimit([...Array(23).keys()], 5, async (n) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await wait(5 + (n % 3) * 3);
    inFlight--;
    return n * 2;
  });
  assert.equal(peak, 5);
  assert.deepEqual(out, [...Array(23).keys()].map((n) => n * 2));
});

test("an item that catches its own error never stops the others", async () => {
  const done = [];
  await mapLimit(["a", "bad", "c", "d"], 2, async (x) => {
    try {
      if (x === "bad") throw new Error("boom");
      await wait(2);
      done.push(x);
    } catch {
      done.push(`failed:${x}`);
    }
  });
  assert.deepEqual([...done].sort(), ["a", "c", "d", "failed:bad"]);
});

test("empty input and limit larger than the list", async () => {
  assert.deepEqual(await mapLimit([], 5, async () => 1), []);
  assert.deepEqual(await mapLimit([1, 2], 10, async (n) => n + 1), [2, 3]);
});
