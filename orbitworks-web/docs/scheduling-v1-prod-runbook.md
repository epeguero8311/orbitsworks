# Scheduling V1 - prod runbook (orbitworks-7ef59)

**Written only. Nothing here has been run against prod, not even a read.** Every "expected" about prod comes from git or earlier release notes and has to be confirmed by the step itself.
Start only after Emilio's "go prod". One command at a time. First FAILED or "stop if" = stop.

| | |
|---|---|
| Project | `orbitworks-7ef59` (region `us-central1`, App Hosting backend `orbitsworks-backend`) |
| Old code (main, rollback point) | `6abff002debd85a739def699bf38112f9b32299f` |
| **Release A: Scheduling V1** | `f3cdec08b5e962c6432f93b8feeaf7419ef9725c` |
| **Release B: shift alerts (Step 10, skippable)** | `424a696ff4d7ca0c92cc1dc41494a61aa98b76f1` |
| Window | **TO FILL: [NEW RELEASE WINDOW - from Emilio]**. Same order: indexes first (wait for READY), then rules, functions, website. |
| Commits after `424a696` | docs only (checklist, this file) |
| Smoke test company | **TO FILL: [TEST COMPANY NAME / ID - from Emilio]** |
| Client | Crescent Krewe Hospitality Group (confirm the prod company id first: a demo company with the same name may exist on prod). The client owner turns on Scheduling for their admins after go-live (stage 10). |

Release B is a separate stage (9). Skipping it leaves prod on Release A exactly; it can ship any later day.

**What changes in A (main..f3cdec0, git):** 99 files, +9705 / -159: web 65, functions 11, rules 1, indexes 1, tests 13, config + scripts 6, docs 2. `storage.rules`, `apphosting.yaml`, `firebase.json`, `functions/package-lock.json`, `functions/.env.orbitworks-7ef59` and `orbitworks-app` don't change. **B (f3cdec0..424a696):** 18 files, +1187 / -7, incl. tests and the plan doc.

Use this in every PowerShell window:
```powershell
$P="orbitworks-7ef59"; $REL="C:\Users\Epegu\orbitworks-release\orbitworks-web"; $RB="C:\Users\Epegu\orbitworks-rollback"
```

Read-only commands here were run once against `orbitworks-dev-ew` on Dec 1 (same commands, dev names; the rules file compared was the working one). Not run: writes, deploys, and the Firebase / Sentry console steps. Cloud Run write-quota errors (429, "Quota exceeded") in the logs during a functions deploy are expected.

**Do not start while any "TO FILL" is left above.**

## Results

| # | Step | Expected | OK / FAILED | Time |
|---|---|---|---|---|
| 1 | Pre-checks (git, local) | clean, main unchanged | | |
| 2 | Pre-checks (prod reads) | as listed | | |
| 3 | Backup | SUCCESSFUL | | |
| 4 | Indexes | 17 READY | | |
| 5 | Rules | released, read back equal | | |
| 6 | Functions (all) | 90 ACTIVE, onShiftWritten new | | |
| 6b | Cloud Scheduler jobs | 8 ENABLED, all updated in this deploy | | |
| 7 | Website | rollout SUCCEEDED, 100% | | |
| 8 | Smoke test | all ticked | | |
| 9 | Release B (shift alerts) | skip or OK | | |
| 10 | Client setup (Crescent Krewe) | done | | |

## 1. Pre-checks, git and local (no prod)

```powershell
cd C:\Users\Epegu\orbitworks
git status --short; git branch --show-current; git stash list
git fetch origin
git rev-parse main origin/main; git merge-base origin/main f3cdec0
```
Expected: no changes; `scheduling-v1`; the same 2 pro-plan stashes; three times `6abff002debd85a739def699bf38112f9b32299f`. **Stop if** main moved or the tree is dirty.

Release folder (never deploy from the working folder: it holds Release B):
```powershell
git worktree add --detach C:\Users\Epegu\orbitworks-release f3cdec0
git -C C:\Users\Epegu\orbitworks-release rev-parse HEAD
cd $REL; npm ci
cd $REL\functions; npm ci; npm run build
$env:GCLOUD_PROJECT=$P; node scripts\check-functions-env.js; Remove-Item Env:GCLOUD_PROJECT
```
Expected: `f3cdec08...`; both `npm ci` succeed (lockfiles in sync); "functions params OK for orbitworks-7ef59". **Stop if** any fails.

Rollback folder, ready before anything is deployed:
```powershell
cd C:\Users\Epegu\orbitworks
git worktree add --detach C:\Users\Epegu\orbitworks-old 6abff00
cd C:\Users\Epegu\orbitworks-old\orbitworks-web\functions; npm ci; npm run build
```

## 2. Pre-checks, prod reads

```powershell
gcloud auth list
$T=(gcloud auth print-access-token).Trim(); $H=@{Authorization="Bearer $T";"x-goog-user-project"=$P}
# a) live rules: id, save outside the repo, compare with main's file
$rel=Invoke-RestMethod "https://firebaserules.googleapis.com/v1/projects/$P/releases/cloud.firestore" -Headers $H
$rel.rulesetName
$rs=Invoke-RestMethod "https://firebaserules.googleapis.com/v1/$($rel.rulesetName)" -Headers $H
$ts=(Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmZ")
[IO.File]::WriteAllText("$RB\firestore-$ts.rules",$rs.source.files[0].content)
$old=[IO.File]::ReadAllText("C:\Users\Epegu\orbitworks-old\orbitworks-web\firestore.rules")
($rs.source.files[0].content -replace "`r","").Trim() -ceq ($old -replace "`r","").Trim()
# b) indexes (one line each)
gcloud firestore indexes composite list --project $P --format="csv[no-heading](name.basename(),name.segment(5),state,fields.fieldPath.list())"
# c) functions, saved for later comparison
gcloud functions list --v2 --project $P --regions us-central1 --format="value(name,state,updateTime)" | Tee-Object "$RB\functions-before-$ts.txt" | Measure-Object -Line
gcloud scheduler jobs list --location us-central1 --project $P --format="table(name.basename(),state,schedule,status.code)" | Tee-Object "$RB\scheduler-before-$ts.txt"
# d) website build serving now
$b=Invoke-RestMethod "https://firebaseapphosting.googleapis.com/v1beta/projects/$P/locations/us-central1/backends/orbitsworks-backend/traffic" -Headers $H
$b.current.splits | ForEach-Object { "$($_.build) $($_.percent)" }
# e) secrets in apphosting.yaml exist and the backend can read them (11/26 outage)
foreach($s in "FIREBASE_ADMIN_PROJECT_ID","FIREBASE_ADMIN_CLIENT_EMAIL","FIREBASE_ADMIN_PRIVATE_KEY","STRIPE_SECRET_KEY","STRIPE_WEBHOOK_SECRET","NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY","GOOGLE_PLACES_API_KEY"){ $s; gcloud secrets versions list $s --project $P --filter="state=ENABLED" --limit=1 --format="value(name,state)"; gcloud secrets get-iam-policy $s --project $P --format="value(bindings.role,bindings.members)" }
# f) database settings, and number of shifts (expected 0)
gcloud firestore databases list --project $P --format="value(name,locationId,pointInTimeRecoveryEnablement)"
$q='{"structuredAggregationQuery":{"structuredQuery":{"from":[{"collectionId":"shifts","allDescendants":true}]},"aggregations":[{"alias":"n","count":{}}]}}'
(Invoke-RestMethod -Method Post "https://firestore.googleapis.com/v1/projects/$P/databases/(default)/documents:runAggregationQuery" -Headers $H -ContentType "application/json" -Body $q).result.aggregateFields.n.integerValue
```
Expected: a) `True`, write the ruleset id here: ____; b) 16 composite, all READY (git main's file has 16; the new one is `shifts employeeId ASC, day ASC`); c) 89 functions ACTIVE, none named `onShiftWritten` (branch has 90), and 8 scheduler jobs ENABLED (save any status code they already have); d) one split, 100%, build id: ____; e) each secret has an ENABLED version and the App Hosting compute service account has `secretAccessor`; f) one `(default)` database, shift count `0`. Sentry: no new unresolved issues in the last 24 h.
**Stop if** the live rules differ from main's file (someone changed them), shifts exist, an index is missing or not READY, a function is not ACTIVE, a secret is missing or unreadable, or Sentry has a new error. A different function count: compare with `main`'s `functions/src/index.ts` first.

## 3. Backup (before any change)

```powershell
gcloud storage buckets describe gs://orbitworks-7ef59-backups --project $P --format="value(name,location,uniform_bucket_level_access,public_access_prevention)"
# ONLY if that says the bucket doesn't exist (404), create it (Emilio OK'd, Dec 1; location from step 2f: nam5 = US):
# gcloud storage buckets create gs://orbitworks-7ef59-backups --project $P --location=US --uniform-bucket-level-access --public-access-prevention
$ex="gs://orbitworks-7ef59-backups/pre-scheduling-$((Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmZ'))"; $ex
gcloud firestore export $ex --project $P --async
gcloud firestore operations list --project $P --format="csv[no-heading](name.basename(),metadata.'@type'.basename(),metadata.state,metadata.operationState,done)"
gcloud storage ls $ex --project $P
```
Expected: bucket exists; the list has the operation name the export printed, as `ExportDocumentsMetadata,,SUCCESSFUL,True` (repeat until so; other lines are index builds), and the path has files. Path: ____. The create command was not run anywhere yet. **Stop if** step 2f's location is not nam5, describe fails with anything other than "not found", the create fails, or the export is not SUCCESSFUL.

Restore: `gcloud firestore import <path> --project orbitworks-7ef59`. It overwrites documents with the same id and deletes nothing. Do NOT import to undo this release (real punches made since the export would be overwritten); it is only for lost or corrupted data, and only with a second OK.

## 4. Indexes (first)

```powershell
cd $REL
firebase deploy --only firestore:indexes --project orbitworks-7ef59
gcloud firestore indexes composite list --project $P --format="csv[no-heading](name.basename(),name.segment(5),state,fields.fieldPath.list())"
```
If it asks to delete indexes, answer **No**. Expected: 17, all READY (repeat until so). **Stop if** any is not READY after 30 min or the CLI wants to delete one. Without the READY index the punch -> job match fails silently (the punch itself is fine).
Check after: employees still clock in; no new function errors. Nothing uses the index yet.
Rollback: leave it, harmless.

## 5. Rules (after the index is READY)

```powershell
cd $REL
firebase deploy --only firestore:rules --project orbitworks-7ef59
$T=(gcloud auth print-access-token).Trim(); $H=@{Authorization="Bearer $T";"x-goog-user-project"=$P}
$rel=Invoke-RestMethod "https://firebaserules.googleapis.com/v1/projects/$P/releases/cloud.firestore" -Headers $H; $rel.rulesetName
$rs=Invoke-RestMethod "https://firebaserules.googleapis.com/v1/$($rel.rulesetName)" -Headers $H
($rs.source.files[0].content -replace "`r","").Trim() -ceq ([IO.File]::ReadAllText("$REL\firestore.rules") -replace "`r","").Trim()
```
Expected: `True`, new id: ____. **Stop if** not `True`. `storage.rules` did not change and is not deployed.
Until the next steps: the old website and all installed apps work (emulator: liveClientsCompat 14/14; it covers app 1.1.4, not 1.1.6). Check after: one open website tab still loads Approve Hours; Sentry has no permission errors.

## 6. Functions (all, normal sequence)

```powershell
cd $REL
firebase deploy --only functions --project orbitworks-7ef59 --non-interactive
gcloud functions list --v2 --project $P --regions us-central1 --format="value(name,state,updateTime)"
```
Expected: 90 functions, all ACTIVE, all updated in this deploy, `onShiftWritten` new, none deleted. 429 errors: let the CLI retry; if some still fail, redeploy only those: `firebase deploy --only "functions:NAME1,functions:NAME2" --project orbitworks-7ef59 --non-interactive`. **Stop if** any function is not ACTIVE, or the CLI wants to delete one (the scheduler 400 is covered in 6b).

Behavior changes: new `onShiftWritten`; `onClockEventCreated`, `correctClockEvent`, `reassignClockEvent`, `reassignClockSession`, `assignSessionSite` (match); `setApprovalStatus` + bulk (freeze the scheduled job); `getShiftData` ("schedule"); `setAdminAccess` and everything that writes admin access (Scheduling permission). 86 of 90 have changed code through shared modules; that's why all are deployed.

Until the website is out: no company has shifts, so every punch stays main job. **A permissions save from the old website counts as Scheduling off** (no one has it yet, so no effect). Each clock-in runs one more small transaction that can never block the punch.
Check after (10 min): `onClockEventCreated` and `getShiftData` logs have no new errors:
```powershell
gcloud logging read 'severity>=ERROR AND resource.type="cloud_run_revision"' --project $P --freshness=15m --limit=20 --format="value(timestamp,resource.labels.service_name,textPayload,jsonPayload.message,protoPayload.status.message)"
```

### 6b. Cloud Scheduler jobs (always, even if the deploy says complete)

Seen on dev (Dec 1): the functions were updated, but `runAutoClockOut` and `cleanupRetainedEmployeePhotos` failed with "Failed to upsert schedule function ... HTTP Error: 400, URL cannot be empty: invalid argument" (Cloud Scheduler). Rerunning only those two fixed it. Cause not proven (429s came just before).
```powershell
gcloud scheduler jobs list --location us-central1 --project $P --format="table(name.basename(),state,schedule,userUpdateTime,lastAttemptTime,status.code,httpTarget.uri)"
```
Expected for A: 8 jobs, all ENABLED, each with a URL, no status code, `userUpdateTime` inside this deploy: `runAutoClockOut` (5 min), `checkPeriodicAlerts` (15 min), `cleanupRetainedEmployeePhotos`, `cleanupClockEventPhotos`, `cleanupDeactivatedEmployeePhotos`, `cleanupCanceledCompanyPhotos`, `cleanupEmployeeAlerts`, `cleanupSiteExitLocations` (24 h). Names start with `firebase-schedule-`. Compare with the deploy output too: none may say "Failed to upsert schedule".
If some failed with **this 400**, rerun only those, then list the jobs again:
```powershell
firebase deploy --only "functions:NAME1,functions:NAME2" --project orbitworks-7ef59 --non-interactive
```
**Stop if** the error is a different one, a job is missing or not ENABLED, or the same function fails with the 400 again after the rerun. Then wait 15 min and check that `runAutoClockOut` and `checkPeriodicAlerts` ran (`lastAttemptTime`) with no status code.

## 7. Website

```powershell
cd C:\Users\Epegu\orbitworks
git switch main
git merge --ff-only f3cdec0
git rev-parse HEAD
git push origin main
git switch scheduling-v1
```
Expected: `f3cdec08...`, push `6abff00..f3cdec0`, App Hosting starts a build. **Stop if** the merge is not a fast-forward. Wait for it:
```powershell
$T=(gcloud auth print-access-token).Trim(); $H=@{Authorization="Bearer $T";"x-goog-user-project"=$P}
$base="https://firebaseapphosting.googleapis.com/v1beta/projects/$P/locations/us-central1/backends/orbitsworks-backend"
$all=@(); $tok=""; do { $r=Invoke-RestMethod "$base/rollouts?pageSize=100&pageToken=$tok" -Headers $H; $all+=$r.rollouts; $tok=$r.nextPageToken } while ($tok)
$all | Sort-Object createTime -Descending | Select-Object -First 3 | ForEach-Object { "$($_.createTime) $($_.state) $($_.build.Split('/')[-1])" }
(Invoke-RestMethod "$base/traffic" -Headers $H).current.splits | ForEach-Object { "$($_.build) $($_.percent)" }
```
Expected: rollout SUCCEEDED, the new build at 100% (id: ____), https://orbitsworks.com/login 200. App Hosting built this package-lock on dev already. **Stop if** the build fails (the old site keeps serving; nothing to roll back).

## 8. Smoke test (writes only on the test company)

Old flows first:
- [ ] Sign in as owner: Overview, Approve Hours, Time Tracking, Reports, Employees, Settings open; no console errors.
- [ ] **One real punch from the prod employee app on [TEST COMPANY]** (clock in, clock out): appears in Approve Hours, main job (no shift).
- [ ] Approve and unapprove that row. Settings: change one value, save, change it back.
- [ ] Report for today: hours and pay correct; export one Excel.

Then Schedule:
- [ ] Owner sees Schedule; Full access admin too; admin without Scheduling is read-only.
- [ ] Add a shift now for the test employee with another job; second punch -> Approve Hours shows that job. Delete the shift -> back to main job.
- [ ] Week, Day, Issues, Colors, both PDFs, gear.
- [ ] Undo: delete the test shifts and the test punches (or leave them pending and note it).
- [ ] Sentry and function logs clean.

## 9. Release B: shift alerts (separate, skippable)

Do it only after stage 8 is OK. Skip = stop here; nothing else depends on it.
**What it does:** nothing until an admin turns a toggle on (all default OFF). Adds `checkShiftNoShows` (every 5 min; reads only companies with No-show on) and the shift checks in `onClockEventCreated` (one extra company read per clock in / out). Rules only check the new keys.
```powershell
git -C C:\Users\Epegu\orbitworks-release checkout --detach 424a696
git -C C:\Users\Epegu\orbitworks-release rev-parse HEAD
cd $REL; firebase deploy --only firestore:rules --project orbitworks-7ef59
cd $REL\functions; npm run build
cd $REL; firebase deploy --only functions --project orbitworks-7ef59 --non-interactive
gcloud functions list --v2 --project $P --regions us-central1 --format="value(name,state)" | Select-String checkShiftNoShows | ForEach-Object Line
cd C:\Users\Epegu\orbitworks; git switch main; git merge --ff-only 424a696; git push origin main; git switch scheduling-v1
```
Before the website push: check the scheduler jobs again as in 6b.
Expected: `424a696...`; rules read back equal (use step 5's check); 91 functions ACTIVE, `checkShiftNoShows` ACTIVE; 9 scheduler jobs (the 8 + `checkShiftNoShows`, 5 min) ENABLED and its first run without a status code; rollout SUCCEEDED, 100%.
**Gap:** rules and functions before the website is safe: nobody can turn a toggle on until the new website is out.
Check: Settings > Alerts on the test company shows the three toggles OFF; turn Late on, one late punch on a shift -> one alert + push; turn it off.
**Stop if** any alert appears for a company that turned nothing on.

Rollback of B only:
```powershell
cd C:\Users\Epegu\orbitworks
git -C C:\Users\Epegu\orbitworks-release checkout --detach f3cdec0
firebase functions:delete checkShiftNoShows --region us-central1 --project orbitworks-7ef59 --force
cd $REL\functions; npm run build; cd $REL; firebase deploy --only functions --project orbitworks-7ef59 --non-interactive
```
then website back (Console rollback, below) and, if wanted, rules from `f3cdec0`. Left behind: alerts already written. The older website shows those as "Name - undefined" on Overview (text only).

After any functions rollback, check the scheduler jobs as in 6b.

## Rollback of A, newest first

| Stage | Command | Time | Left behind |
|---|---|---|---|
| Website | Firebase console > App Hosting > `orbitsworks-backend` > Rollouts > roll back to the build from step 2d (fastest). Then make main match: `git switch main; git revert --no-edit 6abff00..f3cdec0; git push origin main; git switch scheduling-v1` (push starts a rollout) | 2-5 min console, ~10 min git | nothing |
| Functions | `firebase functions:delete onShiftWritten --region us-central1 --project orbitworks-7ef59 --force` then `cd C:\Users\Epegu\orbitworks-old\orbitworks-web; firebase deploy --only functions --project orbitworks-7ef59 --non-interactive` | ~10 min | `shiftId` / `scheduledJobId` on clock-ins, ignored by old code. Old `setAdminAccess` drops `scheduling` on the next access save. |
| Rules | `cd C:\Users\Epegu\orbitworks-old\orbitworks-web; firebase deploy --only firestore:rules --project orbitworks-7ef59` and read back `True` against that file | 2 min | nothing |
| Indexes | leave | - | one unused index |

- **Roll back in this order** (website, functions, rules). Safe: new rules + old website; new rules + old functions; new index + anything.
- **Unsafe:** old rules + new website (Schedule reads and writes are denied, Scheduling admins lose everything). Old functions + new website: shifts save but punches never get a job, site-limited admins' Schedule errors.
- Data that stays: `shifts` docs, job frozen on approvals made during the release (a frozen job on an approval is read by old code too), Scheduling flag + claims.
- If step 7 fails only for Schedule pages and nothing else, keep it: no need to roll back, tell the one company.

## W9: pay change note (your decision to send)

**What changes:** the Overtime OFF Payroll CSV (and the on-screen Daily breakdown). A day whose approved sessions carry **one** job now pays that job's rate and shows its name. Before, it paid the employee's own rate. **Who:** companies with Overtime OFF that approved sessions with a job different from the employee's main one. Days with no job, or two or more jobs, don't change; approved hours and frozen overtime rates don't change. W8 (Site Costs with Overtime OFF uses the main job only) is unchanged.
**Example:** Juan, $20/h, 8 h approved as Foreman ($30/h). Before: $160. Now: $240 (+$80). The CSV's "Hourly Rate" column still shows $20; the daily rows and the Estimated Pay total use $30.

Count, later, read-only (not run; needs its own OK). In `C:\Users\Epegu\orbitworks-release\orbitworks-web\functions` as a scratch script:
```js
const admin = require("firebase-admin"); admin.initializeApp({ projectId: process.argv[2] }); const db = admin.firestore();
(async () => { for (const c of (await db.collection("companies").get()).docs) { if (c.data().overtimeEnabled === true) continue;
  const emp = new Map((await c.ref.collection("employees").get()).docs.map(d => [d.id, d.data().jobId ?? null]));
  const a = (await c.ref.collection("timesheetApprovals").where("jobId", "!=", null).get()).docs.map(d => d.data()).filter(x => x.jobId !== (emp.get(x.employeeId) ?? null));
  console.log(c.id, "sessions with another job:", a.length, "days:", new Set(a.map(x => x.employeeId + x.date)).size); } })();
```
Draft notice: "From [RELEASE DATE], when Overtime is off, the Payroll CSV pays a day at the rate of the job you approved it under, not the employee's default rate. If you approved days under another job, check your next export before paying. Nothing you already exported changes."

## 10. Client setup (Crescent Krewe Hospitality Group)

We don't pick the admins: the client owner does, after go-live. The owner (and Full access admins) already have Scheduling.
1. **How to turn on Scheduling (send this to the client owner):**
   1. Sign in at orbitsworks.com as the owner.
   2. Open **Employees** and click the admin's name.
   3. Under Admin access, click **Permissions**.
   4. Tick **Scheduling (add / edit shifts)** and click **Save**.
   5. Ask the admin to sign out and back in. They now see Add shift on the Schedule page.
   Everyone else with admin access sees the schedule read-only.
2. Check with them: time zone, week start, Late after, No clock-in after, Overtime after, Day view opens at, Min rest, Max hours, business hours; job titles and rates; active job sites; who is assigned where.
3. First schedule in 5 minutes: open Schedule > add one shift > click a cell for another person > repeat weekly > Copy last week next week > Download PDF > show Colors and Issues.

## After

- [ ] Fill in `docs/prod-release-record.md`.
- [ ] 24 h: Sentry, function errors (`onClockEventCreated`, `onShiftWritten`, `getShiftData`, `checkShiftNoShows` if B), `onShiftWritten` volume.
- [ ] `git worktree remove C:\Users\Epegu\orbitworks-release` and `...\orbitworks-old` (keep both until the watch is over). Never touch the 2 pro-plan stashes.
- [ ] Follow-ups: changed-only Settings save; W8; 5 eslint errors (`PayrollDayView`, `useSiteCosts`); `alertTypes.js` in the next app release; emulator compat test for app 1.1.6.

## Known risks

W9 pay change (above). Functions live before the website (gap described in 6). Index READY first. One extra transaction per clock-in, never blocks. Old website permissions save = Scheduling off. Rolled-back functions drop `scheduling` on access saves. Schedule link visible to every admin except no-access. Legacy admins read-only. Settings last-save-wins. Compat test covers app 1.1.4, not 1.1.6. `liveClientsCompat.test.js` isn't in `npm test` (run by hand: 14/14).
