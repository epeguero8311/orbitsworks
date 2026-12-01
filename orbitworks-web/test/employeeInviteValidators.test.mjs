// Unit tests for lib/validators/employeeInvite.ts (Phase 3B admin form).
// Plain Node, no emulator. Node 24+ loads the .ts file directly.
// Run via: node --test test/employeeInviteValidators.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { employeeInviteCreateSchema, employeeInviteTokenSchema, inviteFormSchema } from "../lib/validators/employeeInvite.ts";

const ok = (schema, input) => schema.safeParse(input).success;

test("create: both kinds, email lowercased", () => {
  const r = employeeInviteCreateSchema.safeParse({ kind: "newPerson", email: " Ana@Gmail.com ", fullName: " Ana Ruiz ", siteId: null });
  assert.ok(r.success);
  assert.equal(r.data.email, "ana@gmail.com");
  assert.equal(r.data.fullName, "Ana Ruiz");
  assert.ok(ok(employeeInviteCreateSchema, { kind: "newPerson", email: "a@b.co", fullName: "Ana Ruiz", siteId: "site-core" }));
  assert.ok(ok(employeeInviteCreateSchema, { kind: "existingEmployee", employeeId: "emp-1", email: "a@b.co" }));
});

test("create: bad input rejected", () => {
  assert.equal(ok(employeeInviteCreateSchema, { kind: "newPerson", email: "nope", fullName: "Ana Ruiz", siteId: null }), false);
  assert.equal(ok(employeeInviteCreateSchema, { kind: "newPerson", email: "a@b.co", fullName: "Ana Ruiz" }), false);
  assert.equal(ok(employeeInviteCreateSchema, { kind: "existingEmployee", email: "a@b.co" }), false);
  assert.equal(ok(employeeInviteCreateSchema, { kind: "admin", email: "a@b.co", siteId: null }), false);
});

test("create + invite form: an employee's name is required, 2 to 100 characters", () => {
  for (const fullName of [undefined, "", "  ", "A", "x".repeat(101)]) {
    assert.equal(ok(employeeInviteCreateSchema, { kind: "newPerson", email: "a@b.co", fullName, siteId: null }), false, String(fullName));
    assert.equal(ok(inviteFormSchema, { role: "employee", email: "a@b.co", fullName, siteId: null }), false, String(fullName));
  }
  for (const fullName of ["Al", "x".repeat(100)]) assert.ok(ok(inviteFormSchema, { role: "employee", email: "a@b.co", fullName, siteId: null }));
  assert.ok(ok(inviteFormSchema, { role: "admin", email: "a@b.co" }));
  assert.ok(ok(inviteFormSchema, { role: "supervisor", email: "a@b.co", siteIds: [] }));
});

test("token: server-style 43-char token ok, junk rejected", () => {
  assert.ok(ok(employeeInviteTokenSchema, { token: randomBytes(32).toString("base64url") }));
  assert.equal(ok(employeeInviteTokenSchema, { token: "short" }), false);
  assert.equal(ok(employeeInviteTokenSchema, { token: "a".repeat(129) }), false);
});
