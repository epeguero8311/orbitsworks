// Audit 12/02 (item 2): lib/callable.ts onCall wrapper. Plain Node.
// Run: node --test test/callable.test.js (after npm run build)
const test = require("node:test");
const assert = require("node:assert/strict");
const { onCall, HttpsError, GENERIC_ERROR_MESSAGE } = require("../lib/lib/callable.js");

const req = { auth: { uid: "u1", token: { companyId: "c1" } }, data: { pin: "1234" }, rawRequest: {} };

function captureConsole(t) {
  const lines = [];
  for (const level of ["error", "warn"]) t.mock.method(console, level, (...args) => lines.push({ level, args }));
  return lines;
}

test("an unexpected error -> HttpsError internal + generic message; logged with uid / companyId, never the data", async (t) => {
  const lines = captureConsole(t);
  const fn = onCall(async () => {
    throw new Error("Firestore exploded: secret detail");
  });
  await assert.rejects(fn.run(req), (e) => e instanceof HttpsError && e.code === "internal" && e.message === GENERIC_ERROR_MESSAGE);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].level, "error");
  const logged = lines[0].args[1];
  assert.equal(logged.uid, "u1");
  assert.equal(logged.companyId, "c1");
  assert.match(logged.error, /Firestore exploded/);
  assert.ok(!JSON.stringify(lines).includes("1234"));
});

test("an HttpsError thrown on purpose keeps its code and message (logged at warn)", async (t) => {
  const lines = captureConsole(t);
  const fn = onCall({ memory: "256MiB" }, async () => {
    throw new HttpsError("failed-precondition", "This session is approved.");
  });
  await assert.rejects(fn.run(req), (e) => e.code === "failed-precondition" && e.message === "This session is approved.");
  assert.equal(lines[0].level, "warn");
});

test("a normal result passes through untouched", async () => {
  const fn = onCall(async (r) => ({ ok: true, uid: r.auth.uid }));
  assert.deepEqual(await fn.run(req), { ok: true, uid: "u1" });
});
