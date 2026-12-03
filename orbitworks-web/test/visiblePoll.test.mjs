// Audit 12/02 - server-read polling pauses while the tab is hidden
// (lib/visiblePoll.ts). Plain Node with a fake document + mock timers.
// Run via: node --test test/visiblePoll.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { pollWhileVisible } = await import("../lib/visiblePoll.ts");

function fakeDocument(state) {
  const listeners = new Set();
  const doc = {
    visibilityState: state,
    addEventListener: (type, fn) => type === "visibilitychange" && listeners.add(fn),
    removeEventListener: (type, fn) => listeners.delete(fn),
    set(next) {
      doc.visibilityState = next;
      for (const fn of [...listeners]) fn();
    },
    listeners,
  };
  return doc;
}

test("loads now and every interval while visible; hidden = no calls; visible = immediate load + resume", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const doc = fakeDocument("visible");
  globalThis.document = doc;
  let calls = 0;
  const stop = pollWhileVisible(() => calls++, 60_000);
  assert.equal(calls, 1);
  t.mock.timers.tick(60_000);
  assert.equal(calls, 2);

  doc.set("hidden");
  t.mock.timers.tick(10 * 60_000);
  assert.equal(calls, 2, "no calls while hidden");

  doc.set("visible");
  assert.equal(calls, 3, "immediate load when visible again");
  t.mock.timers.tick(60_000);
  assert.equal(calls, 4);

  stop();
  t.mock.timers.tick(5 * 60_000);
  assert.equal(calls, 4, "stopped after cleanup");
  assert.equal(doc.listeners.size, 0, "listener removed");
  delete globalThis.document;
});

test("opened in a hidden tab: one load, then nothing until visible", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const doc = fakeDocument("hidden");
  globalThis.document = doc;
  let calls = 0;
  const stop = pollWhileVisible(() => calls++, 30_000);
  t.mock.timers.tick(5 * 30_000);
  assert.equal(calls, 1);
  doc.set("visible");
  assert.equal(calls, 2);
  t.mock.timers.tick(30_000);
  assert.equal(calls, 3);
  stop();
  delete globalThis.document;
});
