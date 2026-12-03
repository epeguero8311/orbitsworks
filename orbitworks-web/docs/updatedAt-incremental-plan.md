# Plan: clock event `updatedAt` + incremental getShiftData loads

Status: PLAN ONLY, no code. Its own item, after the audit prod ship
(docs/audit-1202-prod-checklist.md). Written 12/02.

## Goal

Polling hooks (getShiftData, every 30 / 60 s while visible) re-read the
whole range on every poll. If every change to a clock event bumps an
`updatedAt` field, a poll can ask for "events with updatedAt > my last
load" instead, which reads almost nothing when nothing changed.

## What writes clock events today (checked in code 12/02)

| Writer | How | Path |
|---|---|---|
| Server (Admin SDK) | ~10 paths: onClockEventCreated (geofence, site, face check, shiftId / shiftCheck), employee-app callables (employeeClock*), admin callables (adminClockActions, clock corrections, session reassign / site assign, deleteTimesheetSession), runAutoClockOut, temp links, retention sweeps (photoUrl removed + photoRemovedAt), the Stripe webhook route | bypasses rules |
| Supervisor / kiosk app | `setDoc(eventRef, data, { merge: true })` in orbitworks-app/lib/queueSync.js: the offline punch itself (a retry of an existing id is an UPDATE in rules), and the second step after an offline sync, `{ photoUrl, photoPending: false }` | rules: `allow update` via `isIdempotentReplay` |
| Admin / owner on the website | rules allow `isAdminOrOwner() && canReadAllShifts()` updates, but the website has no direct clockEvents write today (all edits go through callables) | rules |
| Employee app | callables only | server |

So the client update path that matters is the supervisor / kiosk app's
offline replay + photo attach. The website's direct-update permission is
unused.

## The constraint (Emilio, 12/02)

If the rules require `updatedAt == request.time` on updates, every app
version that doesn't send it gets its updates rejected. For the photo
attach that means: the event doc exists, but the photo write is refused
with permission-denied. The photo step (queueSync.js, after the doc has
landed) throws on that, so the item stays queued and retries forever: the
event shows `photoPending: true` and never gets its photo or face check.
That can't ship while old app versions are in use.

## Plan

### (a) Server writes set `updatedAt` - safe any time

- One helper (functions `lib/eventWrite.ts`): `withUpdatedAt(fields)` adds
  `updatedAt: FieldValue.serverTimestamp()`; every clock-event
  create / update / batch write on the server goes through it. A test lists
  every `clockEvents` write in functions/src and fails if one bypasses it
  (grep-style test, same idea as the rules affectedKeys lists).
- onClockEventCreated sets `updatedAt` on the doc when it writes its
  classification - so client-created events get one too, without any app
  change.
- Deletes: an incremental poll can't see a deleted doc. Server deletes
  (deleteTimesheetSession, admin delete) also write a tombstone
  `companies/{c}/clockEventDeletions/{eventId}` `{ deletedAt, siteId }`;
  incremental loads read tombstones since the last load. Tombstones
  older than 30 days are cleaned by a daily job.
- No rules change. Old and new apps keep working; their direct writes
  just don't bump `updatedAt` yet (gap closed in (b) / (c)).

### (b) New app version sends `updatedAt: serverTimestamp()`

- queueSync.js: every `writeEventDoc` payload (the punch and the photo
  attach) adds `updatedAt: serverTimestamp()`.
- Rules in this phase: ALLOW `updatedAt` in an update but don't require
  it - `!affectedKeys().hasAny([...])` stays as is, plus: if `updatedAt` is
  affected it must equal `request.time` (stops a client back-dating it).
- Alternative worth deciding first: move the photo attach server-side (a
  Storage onFinalize trigger, or a small callable, sets photoUrl +
  updatedAt). Then the app's only remaining client update is the replay of
  the punch itself, which changes no field - and (c) gets much easier.

### (c) Enforce in the rules only after a forced upgrade

- Set `appConfig/versions.{ios,android}.min` to the (b) version - the app
  shows the full-screen "Update to continue" (Task 6 gate, lib/appVersion.js).
- Caveat 1: the gate itself shipped in 1.1.6 (commit 8309a09, 11/25).
  Installs of 1.1.5 or older have no gate and will never be forced. Before
  (c), check the Devices list (website, app version per shared device;
  "Outdated" tag) and the `appVersion` on recent punches: no supervisor /
  kiosk punches from versions older than (b) for 14+ days.
- Caveat 2: a forced-update screen doesn't flush a phone's offline queue.
  A phone that updates while holding queued punches syncs them with the
  NEW code, so that's fine; a phone that never updates keeps them queued.
  Check the website's queued / late punch views before flipping.
- Then the rules require `request.resource.data.updatedAt == request.time`
  on every client UPDATE of a clock event (creates: still optional -
  onClockEventCreated stamps them).
- Rollback = remove that one rules line.

### (d) Incremental loads in getShiftData (after (a); full benefit after (c))

- Request gets `sinceMs`; the server returns events with
  `updatedAt > since` in the range + tombstones since, plus a `serverNowMs`
  the client uses as the next `since` (server clock, not the browser's).
- Client keeps the last full result per hook key and merges; a full load
  every 10 minutes, on tab visible after > 10 min hidden, and whenever the
  range / filters change.
- Overtime / approvals: still recomputed server-side for affected
  employee-weeks only, or a full load when any event in the range changed
  (simplest first version).
- Index: `updatedAt` single-field is automatic; a composite
  (`updatedAt`, `timestamp`) may be needed for "changed AND in range" -
  add to firestore.indexes.json when built.
- Restricted admins: the same site filter applies to the incremental
  result (never widen what they see).

## Order and gates

1. Ship the audit (hotfix first, then full) - done separately.
2. (a) server `updatedAt` + tombstones - deploy, no client impact.
3. (d) incremental loads, server events only (correct for every change
   except old-app photo attach / replays; the periodic full load covers
   those within 10 min).
4. (b) app release with `updatedAt` (or the server-side photo attach).
5. Wait for adoption (Devices list / punch appVersion, 14+ days clean).
6. Set `min`, then (c) the rules line.

## Open questions for Emilio

- Photo attach server-side (simpler rules, one less client write) vs the
  app sending `updatedAt`?
- Is a 10-minute full reload acceptable as the safety net in step 3?
- How many installs on 1.1.5 or older (no gate)? Those phones decide when
  (c) can go.
