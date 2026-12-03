# Functions audit 12/02 - prod checklist

Scope: the prod-readiness audit fixes committed on `scheduling-v1` (dev only
so far). Nothing here has been deployed to prod (`orbitworks-7ef59`).

Two stages, in this order:

1. **Hotfix first** (step 1 below): getShiftData OOM fix + the PIN data
   leak fix, 4 functions, scoped deploy, from `hotfix/getshiftdata-oom`.
2. **Full deploy later** (step 2 below): everything else, with the
   scheduling-v1 release.

## Step 1 - HOTFIX (do first)

Branch `hotfix/getshiftdata-oom`, worktree
`C:\Users\Epegu\orbitworks-hotfix-oom`, off main `cddd1bf` (= prod main
`9fb863b` + one web test commit):

- `2ff4a95` getShiftData: 1GiB/120s/concurrency 20, reuse loaded docs (A+B)
- `73e0986` PIN functions: site-limited admins get only their sites
  (cherry-pick of `6c7ab67`, applied clean - no scheduling-v1 dependency)

Function source delta over prod main is exactly `shiftReads.ts` +
`pins.ts`, so only these 4 functions change: `getShiftData`, `verifyPin`,
`getPinSyncTable`, `getEmployeePins`. No index / rules change. No
`--force` needed (no retry policy in this set).

Before:

1. `git -C C:\Users\Epegu\orbitworks-hotfix-oom log --oneline -3` shows
   `73e0986`, `2ff4a95`, `cddd1bf`; `git status` clean.
2. `git diff 9fb863b HEAD --stat -- orbitworks-web/functions/src` shows only
   `pins.ts` and `shiftReads.ts`.
3. `functions/.env.orbitworks-7ef59` is present (tracked) in the worktree.

Deploy (scoped, from the hotfix worktree):

```
cd C:\Users\Epegu\orbitworks-hotfix-oom\orbitworks-web
firebase deploy --only functions:getShiftData,functions:verifyPin,functions:getPinSyncTable,functions:getEmployeePins --project orbitworks-7ef59
```

(The PIN fix alone, if you want it out first:
`firebase deploy --only functions:verifyPin,functions:getPinSyncTable,functions:getEmployeePins --project orbitworks-7ef59`.)

After (prod logs, first hour):

- All 4 show `Successful update operation`; Cloud Run shows getShiftData
  at 1 GiB / 120 s / concurrency 20, getPinSyncTable + getEmployeePins at
  512 MiB.
- No `Memory limit of ... exceeded` on getShiftData; no `internal` errors
  for Crescent Krewe's 2 restricted admins (website pages that load shift
  data still work for them).
- verifyPin / getPinSyncTable: no spike of `permission-denied`. Supervisors
  and full admins still get every employee on their phones; the 2
  restricted admins get only their sites' employees after the next PIN
  sync (login / foreground / 20 min).

Then: merge the hotfix branch into main (and main into scheduling-v1) so a
later deploy from main never puts the old code back. (Pushing is yours.)

## Step 2 - FULL deploy (later, with the scheduling-v1 release)

### Commits (scheduling-v1)

- `5e7cc3a` Temp clock links follow site access (audit 1a)
- `1eb3697` cleanupClockEventPhotos: paged, resumable, per-company isolation (audit 1b)
- `52de16c` getShiftData polling: pause when hidden, Overview 60 s, chunked Reports (audit 1d)
- `e2c63f6` checkPeriodicAlerts: 5 companies at a time, isolated, budgeted (audit 1c)
- `6c7ab67` PIN functions: site-limited admins get only their sites (audit, data leak)
- `8f6839d` Bulk callables: caps, batches, per-row { succeeded, failed } (audit 2)
- `108c62b` Scheduled jobs: parallel, isolated, budgeted, timeouts (audit 2)
- `d92b92d` onEmployeeWrite: recount instead of +1/-1, retries on (audit 2)
- `b17b4fe` Every callable through one onCall wrapper: logged, generic errors (audit 2)
- `cf4cfd3` redeemTempClockLink: transactional attempt counts, photo cap (audit 3)

Earlier on the same branch (OOM fix): `0df93c3` getShiftData options + A+B, `bc7c871` client coalescing.

### What changed, per function

| Function | Type | Change | Client depends on it? |
|---|---|---|---|
| getShiftData | callable | (OOM fix, earlier) 1GiB / 120 s / concurrency 20, overtime reads reuse loaded docs | Reports chunking works with old or new server |
| generateTempClockLink, revokeTempClockLink, listActiveTempClockLinks, listTempClockLinkHistory | callable | requireSite on generate / revoke; lists filtered to the caller's sites | no |
| redeemTempClockLink | callable | per-minute limit + wrong-PIN count in transactions; JPEG only, 5 MB cap; 512MiB | no (the page already sends JPEG) |
| cleanupClockEventPhotos | scheduled daily | paged (300), resumable cursor in `jobState/clockPhotoCleanup-{companyId}`, per-company isolation, 540 s / 512MiB, log per company | no |
| checkPeriodicAlerts | scheduled 15 min | 5 companies at a time, isolated, 480 s budget, 540 s / 512MiB | no |
| runAutoClockOut | scheduled 5 min | 5 companies at a time, isolated, 180 s budget, 240 s timeout (< schedule, no overlap) | no |
| checkShiftNoShows | scheduled 5 min | same as runAutoClockOut | no |
| cleanupDeactivatedEmployeePhotos | scheduled daily | per-company isolation, 5 employees at a time, 480 s budget, 540 s / 512MiB | no |
| cleanupCanceledCompanyPhotos | scheduled daily | events paged (300), isolated, marked wiped only after a full clean pass, 540 s / 512MiB | no |
| verifyPin, getPinSyncTable | callable | role + company re-checked on users/{uid}; site-limited admin gets only their sites' employees / PINs; 512MiB on the table | mobile app: no change needed (it just gets fewer rows) |
| getEmployeePins | callable | 512MiB | no |
| setApprovalStatusBulk | callable | 250 rows a call, batches of <= 450 writes, per-row { succeeded, failed } | YES - website sends parts of 250 (old website sending > 250 rows would get invalid-argument) |
| deactivateEmployeesBulk, deleteEmployeesBulk | callable | caps 200 / 100, per-row results, timeouts | website reads failed[] (old website ignores the result - still works) |
| onEmployeeWrite | Firestore trigger | counts RECOUNTED in a transaction (count()), retries ON | no |
| ALL callables (70) | callable | lib/callable.ts onCall wrapper: unexpected errors logged (function, uid, companyId, error) and returned as internal + generic message | no |

### Indexes / rules

No new composite index and no rules change in these commits (the
`photoUrl != null` + documentId queries and the count() aggregations use
single-field indexes). scheduling-v1's own index / rules changes ship with
its own runbook (`scheduling-v1-prod-runbook.md`).

### Before deploying

1. `git log` the release commit; confirm the list above is in it, and that
   the Step 1 hotfix branch is merged in (otherwise this deploy would be
   fine - scheduling-v1 has the same fixes - but main and prod drift).
2. `apphosting.yaml`: every `secret:` still exists in prod Secret Manager
   (11/26 outage).
3. `cd orbitworks-web/functions && npm run build` and the full emulator
   suite (`npm test` inside emulators:exec) - all pass.
4. `cd orbitworks-web && npx tsc --noEmit` - exit 0.

### Deploy order (prod)

Functions BEFORE the website: the website's Approvals page sends at most 250
rows a call, which the old server also accepts, but the new website reads
`failed[]` - harmless against the old server. The only hard dependency is
the other way round: the NEW server caps setApprovalStatusBulk at 250, so
the new website should be live soon after (an old website "Approve all" on
more than 250 rows would be refused until then).

1. Diff the prod function list against the code. REQUIRED before the
   deploy below: `--force` (needed once, because `onEmployeeWrite` newly
   has a retry policy) also DELETES, without asking, every prod function
   that isn't in this code.

   ```
   cd orbitworks-web
   firebase functions:list --project orbitworks-7ef59 --json > prod-fns.json
   node -e "const j=require('./prod-fns.json');console.log((j.result||j).map(f=>f.id).sort().join('\n'))" > prod-fns.txt
   cd functions && npm run build && node -e "const f=require('./lib/index.js');console.log(Object.keys(f).filter(k=>f[k]&&f[k].__endpoint).sort().join('\n'))" > ../src-fns.txt && cd ..
   echo "on prod, NOT in code (would be deleted):"; comm -23 prod-fns.txt src-fns.txt
   echo "in code, not on prod (new):"; comm -13 prod-fns.txt src-fns.txt
   ```

   (bash / Git Bash.) The first list must be EMPTY. If it isn't, stop:
   either the function belongs in the code, or its deletion is a decision
   of its own. Delete the 3 temp files after.

2. Functions (all - the onCall wrapper touches every callable):

   ```
   firebase deploy --only functions --project orbitworks-7ef59 --force
   ```

   If some functions fail with HTTP 429 (Cloud Run "Read requests per
   minute" quota - happened on dev with ~90 functions), re-run only the
   failed ones, by name, a minute later, without `--force`:
   `firebase deploy --only functions:<a>,functions:<b> --project orbitworks-7ef59`.

3. Website: push the release to `main` (prod App Hosting builds from main).
   Never `firebase deploy --only apphosting`.

### After deploying - log checks (prod, first 24 h)

- `Callable failed` (console.error from the wrapper): none expected beyond
  the usual; each line names the function, uid, companyId.
- `Callable refused` (warn): normal refusals (wrong PIN limits, approved
  lock, permission). A spike of `permission-denied` on verifyPin /
  getPinSyncTable = a role / users-doc mismatch - check that user's doc.
- `Clock photo cleanup` - one line per company per day with deleted /
  remaining; `passComplete: true` within a few days.
- `Canceled company photo wipe` - `passComplete: true` and
  biometricPhotosWipedAt set on the company.
- `Deactivated photo cleanup` - per company with candidates.
- `checkPeriodicAlerts` / `Auto clock-out sweep` / `No-show sweep` warn
  lines appear only when a company failed or was skipped by the budget -
  none expected at today's size.
- No `Function execution took ... finished with status: 'timeout'` and no
  `Memory limit ... exceeded` for any function above.
- Restricted admins (Crescent Krewe, 2 users): mobile PIN table shows only
  their sites; website Approvals "Approve all" works.
- Company counters: `activeEmployeeCount` / `totalEmployeeCount` on a test
  company match the employees list after adding / deactivating one.

### Rollback

Each item is its own commit: revert it and redeploy the functions it lists.
No data migration to undo (the photo cleanup cursor docs under `jobState/`
can stay; they are only read by that job).
