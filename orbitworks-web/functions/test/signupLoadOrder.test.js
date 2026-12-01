// Prod hotfix 2026-12-01: sign-up refused every name ("That name is too
// long.") and the invite prefill lost the name, because a circular import
// left the name limit undefined when the validators were built. It only
// happens when the functions load through index.js, like in prod - so this
// file must load lib/index.js FIRST, before any validator.
//
// Run: node --test test/signupLoadOrder.test.js (no emulator)
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "demo-signup-load-order";
process.env.FIREBASE_CONFIG =
  process.env.FIREBASE_CONFIG || JSON.stringify({ projectId: process.env.GCLOUD_PROJECT, storageBucket: "demo-signup-load-order" });
require("../lib/index");

const test = require("node:test");
const assert = require("node:assert/strict");
const { employeeNameField, joinCompanySchema } = require("../lib/joinCompanyValidators");
const { acceptEmployeeInviteSchema, invitePrefillSchema } = require("../lib/employeeInviteValidators");
const { NAME_MAX_LENGTH } = require("../lib/lib/nameLimits");
const { buildInvitePrefill } = require("../lib/lib/invitePrefill");

const signup = (fullName) => ({
  token: "a".repeat(43),
  fullName,
  email: "jane@example.com",
  password: "password1",
  privacyAccepted: true,
  privacyVersion: "v",
  biometricConsentAccepted: true,
  biometricConsentVersion: "v",
  birthday: "1990-01-02",
  subcontractorId: null,
  selfieBase64: "AAAA",
});

test("the limit is a real number once index.js is loaded", () => {
  assert.equal(NAME_MAX_LENGTH, 100);
});

test("name field: 2 to 100 characters pass, 1 and 101 don't", () => {
  for (const name of ["Al", "Jane Smith", "x".repeat(100)]) assert.equal(employeeNameField.safeParse(name).success, true, name);
  for (const name of ["", "A", "x".repeat(101)]) assert.equal(employeeNameField.safeParse(name).success, false, name);
});

test("crew code and email invite sign-ups accept a normal name", () => {
  for (const schema of [joinCompanySchema, acceptEmployeeInviteSchema]) {
    const r = schema.safeParse(signup("Jane Smith"));
    assert.equal(r.success, true, JSON.stringify(r.error?.issues));
    assert.equal(schema.safeParse(signup("x".repeat(101))).success, false);
  }
});

test("the invite prefill keeps the employee's name", () => {
  assert.equal(
    invitePrefillSchema.parse({ email: "jane@example.com", fullName: "Jane Smith", birthday: null, subcontractorId: null }).fullName,
    "Jane Smith"
  );
  const prefill = buildInvitePrefill({
    invite: { email: "jane@example.com", kind: "existingEmployee" },
    row: { name: "Jane Smith" },
    subcontractorIds: [],
  });
  assert.equal(prefill?.fullName, "Jane Smith");
});
