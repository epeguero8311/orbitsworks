# Hotfix 12/03 - admin site access + permissions

Branch `hotfix/site-access-1203` (off main f2e52dc). Decisions (Emilio, 12/03): 1B 2B 3A 4A 5A 6A 7B 8A.

| # | Change |
|---|---|
| 1B | Schedule: a site-limited admin sees only their sites' shifts. Row hours / OT / Add-shift warnings still count other sites (getScheduleBusy: times only, no site / job / id). Replaces Scheduling V1 decision 6. |
| 2B | Add / edit / delete / Copy last week only at their sites (rules). |
| 3A | Rules read the admin's own `users/{uid}.adminAccess.sites` (adminSiteOk). The website queries `siteId in [their sites]`. |
| 4A | Crew Access QR codes (`/api/join-codes/*`): Create / edit employees permission + their sites only (list, create, edit, regenerate, revoke). |
| 5A | Punches written straight to Firestore: create needs Approve hours (or admin + supervisor claim `sup`), delete needs Approve hours. |
| 6A | Job sites: a site-limited admin with Settings edits / deletes only their sites. |
| 7B | Website hides / disables actions without the permission: Approve Hours, Time Tracking, Employees, Jobs, Crew Access tabs + menu; site pickers = their sites. |
| 8A | Devices: rename / lock from the website needs Settings (supervisor-app rename unchanged). |

Tests: functions 955/955 (emulators), web 482/482, tsc + build OK, eslint: no new errors.
Dev (orbitworks-dev-ew, 12/03): indexes + getScheduleBusy + website + rules deployed; read-only checks with ck-sched-b / c / d all pass.

Known limits (accepted for the hotfix):
- Site-limited admin: the Issues panel only checks their sites' shifts (cross-site short rest / overlap not listed); the Add-shift warnings do see other sites.
- Employee modal: changing the account type needs Create / edit employees AND Invite admins / supervisors.
- `main114-rules.test.js` "client can still create an ordinary employee doc" fails on main's rules too (not in npm test).

## Prod (orbitworks-7ef59) - order matters

1. Indexes, then wait until both new `shifts` indexes show Enabled (Firestore console > Indexes):
   `firebase deploy --only firestore:indexes --project orbitworks-7ef59`
2. New function: `firebase deploy --only functions:getScheduleBusy --project orbitworks-7ef59`
3. Website: merge to main + push (check apphosting.yaml secrets exist first - 11/26 outage). Wait for the rollout.
4. Rules LAST: `firebase deploy --only firestore:rules --project orbitworks-7ef59`
   (old website + new rules = a site-limited admin's Schedule loads empty.)

Rollback: rules from f2e52dc (`git show f2e52dc:orbitworks-web/firestore.rules`), revert the website commit, delete `getScheduleBusy`. The two indexes can stay.
