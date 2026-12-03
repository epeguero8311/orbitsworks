// Audit 12/02: redeemTempClockLink - attempt counters in transactions,
// photo size / type cap.
// Run: firebase emulators:exec --only firestore,auth,storage "node --test test/tempLinkRedeem.test.js"
process.env.GCLOUD_PROJECT = "orbitworks-templink-redeem-test";
process.env.FIRESTORE_EMULATOR_HOST = "localhost:8090";
process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099";
process.env.FIREBASE_STORAGE_EMULATOR_HOST = "127.0.0.1:9199";
process.env.ALERTS_FEED_ENABLED = "false";
process.env.DEVICE_TRACKING_ENABLED = "false";
process.env.PUSH_NOTIFICATIONS_ENABLED = "false";

const test = require("node:test");
const assert = require("node:assert/strict");
const admin = require("firebase-admin");
const { db } = require("../lib/shared.js");
const funcs = require("../lib/index.js");
const { decodeTempLinkPhoto, MAX_TEMP_LINK_PHOTO_BYTES } = require("../lib/tempClockLinks.js");

const JPEG = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString("base64");
const redeem = (token, pin) => funcs.redeemTempClockLink.run({ data: { token, pin, photo: JPEG }, rawRequest: {} });

async function seedLink(c, token) {
  await db.doc(`companies/${c}`).set({ name: c, planTier: "pro_tier1" });
  await db.doc(`tempClockLinks/${token}`).set({
    companyId: c,
    siteId: null,
    siteName: "",
    createdByUid: "owner",
    createdByName: "Owner",
    expiresAt: admin.firestore.Timestamp.fromMillis(Date.now() + 60 * 60 * 1000),
    revoked: false,
  });
}

test("decodeTempLinkPhoto: JPEG only, 5 MB cap", () => {
  assert.equal(decodeTempLinkPhoto(JPEG).length, 8);
  const png = "data:image/png;base64," + Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64");
  assert.throws(() => decodeTempLinkPhoto(png), (e) => e.code === "invalid-argument");
  const huge = "A".repeat(Math.ceil(MAX_TEMP_LINK_PHOTO_BYTES / 3) * 4 + 4);
  assert.throws(() => decodeTempLinkPhoto(huge), (e) => e.code === "invalid-argument" && /too large/.test(e.message));
});

test("parallel wrong PINs: exactly 6 per minute get through, every one counted; revoked at 15", async () => {
  const c = "redeem-par";
  const token = "tok-par-".padEnd(32, "x");
  await seedLink(c, token);

  const results = await Promise.allSettled(Array.from({ length: 20 }, () => redeem(token, "9999")));
  const codes = results.map((r) => r.reason?.code);
  assert.equal(codes.filter((x) => x === "not-found").length, 6);
  assert.equal(codes.filter((x) => x === "resource-exhausted").length, 14);
  assert.equal((await db.doc(`tempClockLinks/${token}`).get()).get("wrongAttemptCount"), 6);

  // Next windows (reset the per-minute doc) until the total cap revokes it.
  for (let round = 0; round < 2; round++) {
    await db.doc(`tempLinkAttempts/${token}`).delete();
    await Promise.allSettled(Array.from({ length: 6 }, () => redeem(token, "9999")));
  }
  const link = (await db.doc(`tempClockLinks/${token}`).get()).data();
  assert.ok(link.wrongAttemptCount >= 15);
  assert.equal(link.revoked, true);
  await db.doc(`tempLinkAttempts/${token}`).delete();
  await assert.rejects(redeem(token, "9999"), (e) => e.code === "failed-precondition");
});
