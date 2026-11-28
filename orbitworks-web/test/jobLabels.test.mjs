// lib/jobLabels.ts. Plain Node.
// Run via: node --test test/jobLabels.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const { noJobLabel, jobOrNoJobLabel, excelNoJobTest } = await import("../lib/jobLabels.ts");

test("Customized only with a set rate above 0", () => {
  assert.equal(noJobLabel(15), "Customized");
  assert.equal(noJobLabel(0), "Not specified");
  assert.equal(noJobLabel(null), "Not specified");
  assert.equal(noJobLabel(undefined), "Not specified");
});

test("a job name wins", () => {
  assert.equal(jobOrNoJobLabel("Bartender", 15), "Bartender");
  assert.equal(jobOrNoJobLabel(null, 15), "Customized");
  assert.equal(jobOrNoJobLabel(undefined, null), "Not specified");
});

test("Excel test covers blank and both labels", () => {
  assert.equal(excelNoJobTest("C5"), 'OR(C5="",C5="Customized",C5="Not specified")');
});
