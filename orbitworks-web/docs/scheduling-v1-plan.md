# Scheduling V1 - plan (spec as given, 2026-11-29)

We're building Scheduling V1 for OrbitsWorks (web admin = orbitworks-web, mobile = orbitworks-app). Deadline: Tuesday Dec 1. Work on a NEW branch "scheduling-v1" off main. Use the DEV Firebase project (orbitworks-dev-ew) only. NEVER deploy anything to prod (orbitworks-7ef59) unless Emilio says so in the chat.

## How to work
- Always ask before deciding anything on Emilio's behalf. Don't assume. If something in the spec is unclear or conflicts with the code, stop and ask.
- Start every reply with one short line: "What we're doing here: ..."
- One step at a time (steps below). After each step: say what changed, how to test it, and wait for OK before the next step.
- Repo conventions: types -> validator (zod) -> hook/API route -> components -> page. Types in lib/types.ts, converters for Firestore, page.tsx = composition only, one onSnapshot hook per collection. No admin/secret SDK in client code. Every doc has companyId; Firestore rules check the tenant.
- Reuse what already exists (admin permissions, Titles & Pay jobs/rates, Approve Hours Job column, Overtime settings, Settings tabs, clock event write path) instead of rebuilding.

## UI / styling
- The Schedule page must look like the rest of OrbitsWorks. Reuse the existing components and patterns (page header, buttons, selects, search input, modals, tags, tables, cards) from pages like Approve Hours and Employees. No new design system and no new colors except the shift status colors.
- Calm, not bundled up. Proposed layout (show before building):
  - Page header: "Schedule" title like other pages; right side: Issues (count badge) + Add shift (primary).
  - One toolbar row: prev / Today / next + week range, Week|Day toggle, Search, a Filters button (job site, role, only people with shifts), and a "..." menu (Copy last week, Download PDF, Schedule settings).
  - Active filters as small removable chips under the toolbar.
  - Color legend behind a small "Colors" info icon, not a full row.
  - Hide/show employee column = small icon at the top of that column.

## Step 0 (no code): explore and report back
Where admin permissions live and how to add a "Scheduling" permission; how jobs/titles and pay rates are stored (Titles & Pay); how the Job column on Approve Hours works; every path that writes a clock event (employee app callable, supervisor app, Kiosk, offline sync, admin manual) and which Cloud Functions run on them; where Overtime settings live; how Settings tabs are built; which shared UI components the Schedule page should reuse; whether a PDF library is installed. Then propose the data model and ask:
1. Reuse the existing Overtime setting for scheduling, or a separate number?
2. Can admins WITHOUT the Scheduling permission still view the schedule read-only?
3. OK with the proposed compact toolbar layout?
plus anything else that needs deciding.

## The feature
A new "Schedule" tab on the web dashboard. Admins plan who works where and when, then compare it to real clock-ins. All plans. Warn, never block: every rule is a warning and saving is always allowed ("Save anyway").

**Permission:** new admin permission "Scheduling", all-or-nothing (not site-scoped). Owner and Full access have it.

**Shift data (proposal, confirm in step 0):** `companies/{companyId}/shifts/{shiftId}`: employeeId, siteId, jobId (defaults to the employee's main job), day (YYYY-MM-DD = the day it starts), start (minutes from midnight), end (minutes, can be > 1440 for overnight), breakMin, repeatGroupId (optional), createdBy, updatedBy, createdAt, updatedAt, companyId.

**Week view (default):** one row per employee, grouped by main role group, Mon-Sun columns. Row header: avatar, name, role, worked/scheduled hours (e.g. 16/40), OT tag, warning tag, inactive tag. Each cell = shift chips (time, planned break, status, "as {Job}" if different from their main job). Click an empty cell -> add shift prefilled with that person's most common times. The employee column can be fully hidden (chips then show the name). Shifts at another location than the site filter stay in the row but faded.

**Day view:** 24h timeline (vertical hours, scroll 1 AM to 11 PM), one column per person scheduled that day, opens at the "Day view opens at" setting. Clicking a day name in week view opens it. People whose only shift started the night before go last ("from last night").

**Controls:** prev / Today / next, Week|Day, job site filter, role filter, search, "Only people with shifts", click a person to show only them, Issues, Copy last week, PDF, schedule settings, Add shift.

**Add/Edit shift modal:** employee, job site, job (any job, never restricted; changing it shows "This changes their pay to the {Job} rate ($X/h) for this shift."), date, start, end (end before start = ends next day), scheduled break (none/15m/30m/45m/1h/1.5h/2h, "expected only, they can go longer, nothing is blocked"), repeat on weekdays for 1-8 weeks (add only). Edit/delete of a repeated shift asks "Just this shift / This and following". Edit shows the matched punch (clocked in at X at site Y / no clock-in). Live warnings, none blocking: scheduled hours after break, inactive employee, not assigned to this site, ends next day, very long shift, starts in the past, double-booked same site, also at another site at the same time (allowed, hours counted once), short rest between shifts, over max hours in a day, over weekly overtime.

**Hours:** scheduled = time covered by shifts (overlaps counted once) minus planned breaks. Worked = from clock events using the existing worked-hours rules. Overnight shifts belong to the start day.

**Status colors:** green scheduled, blue working now, orange late, red no clock-in, gray done, dashed gray = worked with no shift. Punches are matched to shifts by employee + time (not site). Late = clock-in more than "Late after" min after start. No clock-in = none by "No clock-in after" min after start.

**Issues panel** (week, respects filters): double-booked same site, at two locations at once (allowed), short rest, late, no clock-in, overtime, inactive employee still scheduled, worked but not scheduled. Click an item to jump to it.

**Copy last week:** copies the previous week's shifts (respecting the site filter) into the shown week, skipping exact duplicates.

**Job on the timestamp** (server side, no app change for Tuesday): when a punch is written or synced, match it to that employee's shift that day and save shiftId + jobId on the clock event. Two overlapping shifts -> the one at the punch's site, else the earlier one. No shift -> main job (same as today). If a shift's job changes later, update the matched clock events' job ONLY if those hours are not approved. Approved hours never change. Admins can still change the job in Approve Hours. Pay and overtime then use that job's rate from Titles & Pay (existing rules). "Clocked in as {Job}" on the app/Kiosk is NOT for Tuesday.

**Settings:** in the Schedule page "..." menu AND a new "Scheduling" tab on the Settings page, both editing the same saved values: Late after (min, default 5), No clock-in after (min, default 15), Day view opens at (default 8 AM), Overtime after (h/week, default 40 or reuse existing), Min rest between shifts (h, default 8), Max hours in a day (default 12).

**PDF (download only):**
- Location week schedule: one location, only people scheduled there that week, grouped by role, Mon-Sun columns + hours (after breaks), "as {Job}" when different, header = location name, week, company name, printed date. Landscape.
- One employee's schedule: their shifts at every location, day by day (Off if none), location, start, end, break, hours, total. Portrait.
- File name like `Gilded-Oyster_week-of_Nov-30.pdf`.

## Build order (stop after each)
1. Types + zod validator + shifts collection + converter + Firestore rules + Scheduling permission
2. Add/Edit shift modal
3. Week view + header/toolbar/filters/... menu + search + hide list + hours (OrbitsWorks styling)
4. Day view (cut first if behind)
5. Status colors + Issues panel
6. Server-side punch -> shift job matching
7. Scheduling settings (... menu + Settings tab)
8. PDFs
9. Test on Crescent Krewe (dev) with Emilio, then Emilio decides on prod

**Out of scope:** employee app schedule view, notifications, drag-to-create, publish/draft, availability, swaps, labor cost, auto-schedule.

## Step 0 findings (short)
- Permissions: `lib/adminAccess.ts` (source), mirrored by hand in `functions/src/adminAccessModel.ts` + `functions/src/adminAccessValidators.ts`; claims codes checked by `hasPerm(code)` in firestore.rules; UI `components/dashboard/employees/PermissionsModal.tsx`; nav gate `app/dashboard/layout.tsx`.
- Jobs: `companies/{c}/jobs/{jobId}` (name, hourlyRate, rateHistory, overtimeRate). Main job = `employee.jobId` (null = custom `employee.hourlyRate`).
- Approve Hours Job column: stored on `timesheetApprovals/{clockInEventId}.jobId`, written only when a row is approved (`functions/src/timesheetApprovals.ts`); pending = employee's main job. Reports/overtime read approval.jobId -> main job.
- Clock event writers: `employeeClockPunch` + `kioskPunch` (shared `runClockPunch`, incl. their offline queues), supervisor app direct client writes (`orbitworks-app/lib/queueSync.js`), `addManualTimestamp` / `adminClockAction` (adminManual), temp links, auto clock-out / auto break. All fire `onClockEventCreated` (`functions/src/clockEvents.ts`). Post-hoc edits: `correctClockEvent`, `reassignClockEvent`, `reassignClockSession`, `assignSessionSite`.
- Overtime settings: top-level company fields (`weeklyOvertimeThreshold`, `overtimeWeekStartsOn`, ...), Settings > Export Settings. Existing `attendanceRules.gracePeriodMinutes`.
- Settings tabs: `lib/hooks/useSettingsTabs.ts` + `SettingsTabBar`.
- No shared UI primitives - Tailwind patterns per page (ApprovalsHeader, filter panels, EditJobModal, tags). No PDF library (exceljs only).
- Restricted (site-limited) admins can't read clockEvents directly; they go through `functions/src/shiftReads.ts`.

## Step 0 decisions (Emilio, 2026-11-29)
1. Overtime: reuse `weeklyOvertimeThreshold`. The Scheduling tab shows and edits the same value (one source).
2. Admins WITHOUT Scheduling get a read-only view: no Add shift, no edit, no Copy last week, no schedule settings. PDF download allowed. Firestore rules must block their writes, not just the UI.
3. Compact layout OK, but the Job site dropdown stays visible in the toolbar. Role and "Only people with shifts" go inside Filters.
4. Option (a): `scheduledJobId` (+ `shiftId`) on the clock-in. Approve Hours, reports and overtime use approved job -> scheduled job -> main job. When a row is approved, the approval doc freezes the scheduled job if no job was picked manually. Before changing the readers, list every file to be touched and wait for OK.
5. Admins set up before Task 4 (legacy, no stored adminAccess) do NOT get Scheduling - excluded the same way as Billing. The owner turns it on.
6. Site-limited admins see all shifts. Their worked hours come through the shiftReads server path.
7. Rows grouped by main job title; no title -> "Other".
8. Week start follows `overtimeWeekStartsOn`. Shift days and times use the company time zone. Approve Hours keeps its browser-local dates for now (noted, not changed).
9. "Late after" = existing `attendanceRules.gracePeriodMinutes`. No new setting; the Scheduling tab shows and edits that same field.
10. Add `jspdf` + `jspdf-autotable`.
11. Redo the shift match on correct / reassign / site change, only while the hours aren't approved.
12. Plan doc committed on scheduling-v1.

Note: Approve Hours uses browser-local dates while Scheduling uses the company time zone - known difference, left alone for V1.

## Progress
- Step 0: done (1928708).
- Step 1: done (55aa761) - Shift type, validator, converter, shifts rules, Scheduling permission; setAdminAccess treats a missing `scheduling` key as false. Dev config unblock: bbfc7fd. Rules + functions + website on orbitworks-dev-ew; checked on Crescent Krewe.
- Step 2: done (ca151a2) - Add/Edit shift modal + temporary /dashboard/schedule list (Step 3 replaces it).
- Step 3: done (e1de3de) - week view (header, one-row toolbar, Filters, "..." menu, chips, search, hide employee column, scheduled hours, OT/Inactive tags), Copy last week (`lib/scheduleWeek.ts` + `useShifts.addShiftInputs`, batches of 500), grid fits the window (`useFitBelow`), EmployeeAvatar in its own file. Temporary list removed. Tested on localhost by Emilio.
- Step 4: done (7655ddb) - Day view: `lib/scheduleDay.ts` (segments incl. "(cont.)" / "(ends next day)", columns + order, lanes, click -> 15-min minutes, most common length) + `DayTimeline.tsx` + `DayColumnHeader.tsx`; Week|Day toggle, day header -> Day view, same single `useShifts` listener (week follows the shown day), ShiftChip reused (`fill`, `timeSuffix`). Tests 28/28, tsc + eslint on changed files clean. Tested on localhost by Emilio.
- Step 5: done (e2e0574) - `lib/shiftMatch.ts` (pure, no imports; Step 6 copies it to `functions/src/shiftMatchModel.ts`, parity tests in `test/shiftMatch.test.mjs` skip until then), `lib/scheduleStatus.ts` (sessions via `pairReportShifts` + `applyAutoBreak` / live `accumulateWorkedMs`, statuses, worked hours, Issues), `lib/hooks/useScheduleClockData.ts` (live clockEvents + timesheetApprovals listeners; site-limited = getShiftData every 30 s), status colors + dashed "worked, no shift" chips/blocks, worked/scheduled + (!) tag, Issues panel + badge + jump, "Colors" popover, modal clock-in line, shared 1-minute "now" tick. Tests 41 pass + 2 skipped (parity), tsc + eslint on changed files clean. Tested on localhost by Emilio; then badge = actionable only, site-limited "No clock-in" tooltip.
- Step 6: done (1818d66, tested on localhost by Emilio) - server punch -> shift job matching. `functions/src/shiftJobMatch.ts` (`rematchClockIn`: one transaction, skips approved sessions, no write when unchanged; `onShiftWritten` trigger on shifts: re-matches clock-ins that matched the shift + the employee's clock-ins in its new window, ignores break-only edits). Matched on create in `onClockEventCreated` (punch time, final site) and after `correctClockEvent` / `reassignClockEvent` / `reassignClockSession` / `assignSessionSite`. `functions/src/shiftMatchModel.ts` + `shiftTimeModel.ts` = copies of `lib/shiftMatch.ts` + new `lib/shiftTime.ts` (zonedMs, parity tests on). Approval freezes `scheduledJobId` when no job is sent (`timesheetApprovals.ts`, `overtimeFreeze.ts`; explicit null = main job). Readers use `lib/sessionJob.ts` (approved -> its job; pending -> kept job -> scheduledJobId -> main): Approve Hours row + Job filter, Reports OT rows / CSV / Excel, Overtime OFF day job (Excel + Daily breakdown + Payroll CSV, W9), employee history Excel, Site Costs OT (W7). Rules: clients can't set/change `shiftId` / `scheduledJobId`. Index shifts employeeId + day; `useShifts.loadEmployeeShifts` uses it. getShiftData purpose "schedule" (site-limited Schedule: other-site sessions matched to their shifts, minimal fields); site-limited tooltip back to plain "No clock-in". Dev-only backfill: `scripts/backfill-shift-match-dev.js`. Tests: functions 858/858 (emulator), web 328/328 + deviceRules 1/1, tsc clean. Rules + index + 9 functions on orbitworks-dev-ew only; nothing on prod.
- **Prod impact (Step 6, at release):** W9 changes pay for EXISTING companies in the Overtime OFF Payroll CSV (and the on-screen Daily breakdown it is built from): a day whose sessions carry one job on their approval docs now pays that job's rate and shows its name, instead of the employee's own rate. Days with no job or with 2+ different jobs don't change; approved hours and the frozen overtime rates don't change. The CSV summary's Estimated Pay follows the daily rows; its "Hourly Rate" column still shows the employee's rate.
- Known gap W8 (Step 6, left alone): Site Costs with Overtime OFF (`lib/siteCosts.ts` resolveRateAsOf) uses the employee's main job only - it ignores approved and scheduled jobs (it ignored approved jobs before Step 6 too).
- Not re-matched on purpose: setting an approved session back to Pending doesn't re-run the match; the job frozen at approval stays on the doc as a kept job (decision: a kept pick wins while pending).

- After Step 6 (2026-11-30, tested on localhost by Emilio): chip colors follow the Colors legend (`components/dashboard/schedule/shiftColors.ts` = the one status -> classes map, `test/scheduleColors.test.mjs` guards it; the legend is the source of truth) and split shifts (see below).
- Step 7: done (d45c668, tested on localhost by Emilio). Company map `schedulingSettings` (`lib/schedulingSettings.ts` = defaults, ranges, resolver, patches; `lib/validators/schedulingSettings.ts`); gear = `ScheduleSettingsModal` + `useSaveScheduleSettings`, Settings > Scheduling = `SchedulingCard`, both on `SchedulingFields`. Old constants removed (`SCHEDULING_DEFAULTS`, `NO_CLOCK_IN_AFTER_MIN`, `DAY_VIEW_OPENS_AT_MIN`); `computeDirtyTabs` moved to `lib/settingsDirtyTabs.ts`. Rules: `validCompanySchedulingSettings` + Scheduling alone may change only that map. No functions change (no function reads these values). Tests: web 352/352, functions 868/868 (emulator), tsc clean, eslint 0 errors. Rules on orbitworks-dev-ew only; nothing on prod.
- **Prod release (Step 7):** deploy firestore.rules before the website (the old website's full Settings save works with the new rules - emulator test).
- **Known gap (Step 7, accepted for V1):** the Settings page still saves every field it loaded (only the new scheduling fields are written one by one, when changed). A Settings tab opened earlier and saved later can overwrite a Late after / Overtime after change made from the gear (last save wins). Follow-up after Tuesday: changed-only save for the whole Settings page. Note for it: `appSettings.askJobSiteEachTime` and business hours rely on a Settings save writing them for companies that never saved them.
- Step 8: done (546935a, tested on localhost by Emilio + the 51-person / Sunday-week browser checks). `lib/schedulePdf.ts` (pure builders, `toAscii`, file names, modal pickers + empty texts), `lib/schedulePdfPages.ts` (page breaks), `lib/schedulePdfDraw.ts` (only file with jspdf 4.2.1 + jspdf-autotable 5.0.9, dynamic import, exact versions pinned because it uses autotable's internal `__createTable`), `SchedulePdfModal`. `otherJobLabel` + `weekRangeLabel` moved from ScheduleView to `lib/scheduleWeek.ts`. No rules / functions / deploy. Tests: web 377/377 + deviceRules 1/1, tsc clean, eslint 0, `npm run build` OK (jsPDF in its own lazy chunk). Local builds skip the Sentry release + source map upload when `SENTRY_SKIP_UPLOAD=true` (in the gitignored .env.local; read in next.config.ts).

- Step 10: shift alerts built (website + functions + rules, no app changes), off by default. `functions/src/shiftAlerts.ts` (`checkShiftPunch` from `onClockEventCreated`; new scheduled function `checkShiftNoShows`, every 5 min). Tests: functions 908/908 (firestore + auth + storage emulators), liveClientsCompat 14/14, web 385/385, tsc clean, eslint 0 errors on the changed files, build ok.
- **Prod release (Step 10):** rules + all functions + website as the rest. Nothing happens for any company until an admin turns a toggle on. New function to delete on rollback: `checkShiftNoShows`.
- **Follow-up (eslint, accepted 2026-11-30):** 5 eslint errors that were already on main, files not touched: `PayrollDayView` (4) and `useSiteCosts` (1). Fix after the release.
- `scripts/dev-site-deploy.ps1` (f3cdec0): a tar failure now stops the script with FAILED. Run it from PowerShell (Git Bash's tar can't read C:\ paths).

## Step 10 decisions (Emilio, 2026-11-30)
1. New toggle names in the alerts map (the August names `lateEmployeeAlert` / `noShowAlert` are not reused: old companies may have them stored ON): `shiftLateAlert`, `shiftNoShowAlert`, `shiftLeftEarlyAlert` (all default OFF, on only when exactly true) + `shiftLeftEarlyMinutes` (default 15, 0-240; zod + rules).
2. Scheduled shifts only, shared matcher. A punch with no shift never gives one of these alerts.
3. Late = this clock-in holds the shift and is more than Late after (`gracePeriodMinutes`) past the start; 0 = 1 minute late fires. Coming back later in the same shift is not late. No-show = nobody worked it by No clock-in after (`schedulingSettings.noClockInAfterMin`); a session covering back-to-back shifts counts. Left early = clocked out more than N minutes before the end.
4. When a punch belongs to a shift and its toggle is ON, the old business-hours late / early alert is skipped for that punch. Toggle OFF = exactly as before. Approve Hours' own late / early review flags are not changed.
5. Delivery: Overview + supervisor app Alerts tab + push (all notification-enabled devices of the company), same as the old late alert. The push starts with the employee's name.
6. Supervisor app and unknown types (read from its code, no app change): a row shows name, message, site and time, never the type, so the new types look normal. All / Unread work, tapping the push opens the Alerts tab. Only missing: their own entry in the filter list. Next app release: add `shiftLate`, `shiftNoShow`, `shiftLeftEarly` to `orbitworks-app/lib/alertTypes.js`.
7. All punch sources count, judged by the punch's own time, only if it is less than 24 h old when it arrives. Auto clock-out, deactivation and the "Auto-closed stale session" clock-out never count as left early.
8. Each type at most once per shift, ever (the alert id is the shift id, no date): edits, re-matches, retries and moved days don't repeat it, and a sent alert stays. A late arrival after a no-show still gets its late alert. Re-matches and edits never create one.
9. No-show: checked for 30 min after its moment (turning it on, or adding a shift long after its start, doesn't flood). Inactive or deleted employees are skipped.
- Known limits: clocking out for lunch (instead of a break) more than N minutes before the end fires left early once. A phone that is offline at the start gives a no-show; the punch that syncs later doesn't remove it. Offline punches that arrive out of order can give a late alert. A website rolled back after a company used the alerts shows those as "Name - undefined" on Overview (text only).

## Before Step 9 (Emilio, 2026-11-30)
- The Job site dropdown moved from the toolbar into the Filters panel (Job site, Role, "Only people with shifts"), with a removable "Job site: {name}" chip; it counts in "Filters (N)" and Clear filters clears it. Replaces the "stays visible in the toolbar" part of Step 0 decision 3 and the Step 3 toolbar order. Everything that uses the site filter is unchanged.

## Step 8 decisions (Emilio, 2026-11-30)
- Location PDF: Hours = that location only, per person (one person's overlap counted once); total row = hours per day + week total (= sum of the Hours column). Day totals above the week total (overnight overlapping the next day) print a note.
- No shifts that week: "No one is scheduled at {location} this week" / "{name} has no shifts this week" and Download disabled; nobody at all = "No one is scheduled this week".
- Pickers: active sites + sites with shifts that week; employees with at least one shift that week, A-Z. The preselected filter site / "show only" person is always listed. A deleted site can't be picked (prints "Unknown site" in the employee PDF); shifts of a deleted employee are left out, like the grid.
- Modal opens on Location, unless "show only" is on with no Job site filter.
- Text: accents stripped; curly quotes, long dashes, "...", special spaces in plain form; o-slash, l-stroke, sharp s, ae, oe, d-stroke, eth, thorn, dotless i as letters; anything else "?". File name: "?" removed, max 60 characters, empty = "employee" / "location".
- Employee with no job title: no title line, "-" in Job. Titled person on a custom-rate shift: "as Custom rate" (like the chips).
- A group that continues on the next page repeats its title with "(cont.)". Titles as typed, bold. Name, week, company and printed date on every page. US Letter.

## Step 7 decisions (Emilio, 2026-11-30)
- The 4 new fields: Scheduling OR Settings can edit (rules too). Late after + Overtime after: Settings only; greyed out in the gear with "Needs Settings permission". Settings-only and legacy admins can't open the gear, they edit on Settings > Scheduling. Site limits don't matter (company-wide values).
- Late after keeps its field and default (0). Nothing changes for a company that never saved the new fields.
- Ranges (whole numbers): No clock-in after 1-240 min (15), Day view opens at 0-1410 in 30-min steps (480), Min rest 0-24 h (8, 0 = off), Max hours in a day 1-24 (12). Late after 0-240, checked only when changed. Overtime after 0-168 (existing schema).
- Late after longer than No clock-in after: soft note, saving allowed.
- Note in both places: "Late after and Overtime after are also used by Reports, alerts and overtime."
- Gear writes only what changed (dotted paths). Settings page keeps its full save; only the new map is per field.
- Dirty dots: Late after = General + Scheduling, Overtime after = Export + Scheduling. Scheduling tab sits after Export Settings.
- Legend colors, labels and order unchanged; only the "No clock-in" minutes follow the setting.

## Split shift decisions (Emilio, 2026-11-30)
- Several shifts for one person on one day are fine (nothing ever blocked the save; only the clicks were missing).
- Short rest is only checked between shifts on DIFFERENT start days (modal, Issues, warning tag). Same day = split shift, no warning. "Over max hours in a day" still counts the day total.
- Week view: every cell shows a "+" on hover, under its chips; clicking a chip still edits. A click on a dashed "Worked, no shift" chip / block goes through to the cell / column and adds a shift (Step 5: it did nothing).
- Day view: a person whose last shift was just deleted there keeps an empty column (last) so a new one can be added right away.
- Header Add shift in Week view starts on today if today is in the shown week, else the shown week's first day (same as Week -> Day); Day view = the shown day (`headerAddDay`).

## Step 6 decisions (Emilio, 2026-11-29)
- Approve Hours: a pending row's Job dropdown shows the scheduled job and approving sends it; blank = main job (null). The server freezes `scheduledJobId` only when no job is sent.
- A job kept on the approval doc (from an earlier approval) wins over `scheduledJobId` while pending.
- Explicit null at approval = main job for the job AND the frozen OT rate (never the scheduled job).
- Site Costs Overtime ON (W7) uses approved -> scheduled -> main; Overtime OFF (W8) left alone (known gap).
- Overtime OFF Daily breakdown + Payroll CSV (W9) use the day's job (approved / kept / scheduled, one job that day) like the Overtime OFF Excel; the on-screen pick still wins.
- Rules deny a client write that sets (create) or changes/removes (update) `shiftId` / `scheduledJobId`; unchanged values pass.
- getShiftData purpose "schedule", used only by useScheduleClockData: other-site sessions matched to a shift at the admin's sites, only employeeId / type / effective time / siteId / shiftId.
- One-off backfill script for dev pending clock-ins (Crescent Krewe), run by hand, never prod.
- Deploys use `--project orbitworks-dev-ew` explicitly.

## Step 5 decisions (Emilio, 2026-11-29)
- A clock-in matches a shift from 60 min before its start up to its end; overlapping shifts -> the one at the punch's site, else the earlier start. Match by employee + time, not site.
- One session that runs over back-to-back shifts counts for both ("covered"; a covered shift is never late).
- Warning (!) tag = any shift that week double-booked same site, short rest, over max hours in a day, or the employee is inactive. Late / no clock-in are colors only.
- Jump from Issues: an item with a day -> Day view on that day, show only that person; no day (overtime, inactive) -> Week view, show only that person.
- Site-limited admins: option (a), no server change. Status colors + worked-no-shift only for their sites; other-site shifts are neutral gray "Status not shown (other site)"; worked hours show "-".
- Open sessions count live up to now. Late stays orange while working (small pulsing dot) and after; tooltip "Late 12 min · working now" / "· done".
- A person with only a worked-no-shift session gets a Week row / Day column.
- "Over max hours in a day" is an Issues item too. Short rest only sees the loaded range (previous + shown week) - OK for V1.
- Full admins: live onSnapshot on clockEvents + timesheetApprovals (one per collection). Statuses recompute every minute (shared "now" tick).
- No payroll rounding on worked hours (same as Approve Hours rows). Worked hours bucket by clock-in day in the company time zone.
- Issues badge counts only actionable items: "Worked, no shift" and "At two locations (allowed)" are left out; the panel still lists them, at the bottom, collapsed by default.
- Site-limited admins: a red "No clock-in" shift at their site has the tooltip "No clock-in at your sites (they may have clocked in at another site)" (they only get their sites' punches).
- TODO after Step 6: shiftReads can also return punches whose shiftId points to a shift at the admin's sites - that fixes the site-limited "No clock-in" gap above.

## Step 4 decisions (Emilio, 2026-11-29)
- Week -> Day opens on today if today is in the shown week, else the week's first day. Day -> Week = the shown day's week.
- Clicked-spot add: start = clicked time snapped down to 15 min; end = start + that person's most common shift length (fallback 8h).
- Thin red "now" line on today (company time zone, refreshed every minute).
- Copy last week stays in the "..." menu in Day view, copying into the week that contains the shown day (same confirm text).
- "Only people with shifts": setting kept, its checkbox + chip + count hidden in Day view, back in Week. Clear filters in Day view leaves it alone.
- Last-night-only people go last, sorted by name; column hours = hours that belong to that day (start-day rule), so they show 0h + "from last night".
- A shift starting that day and running past midnight is clipped at the bottom; its block shows the full range + "(ends next day)", e.g. "6p-2a (ends next day)". The next day's part shows "(cont.)".
- Day view header "Add shift" prefills the shown day.
- Empty day: "No one scheduled on {day}."; if people are scheduled but filters hide them: "No one matches these filters."

## Testing rule (from 2026-11-29, after Step 2)
- Test on localhost (`npm run dev` in orbitworks-web, uses .env.development.local + .env.local = orbitworks-dev-ew). Never `next build`/`next start` for testing: .env.production.local points at prod.
- Do NOT run scripts\dev-site-deploy.ps1 after each step. The dev website gets ONE deploy at the end, before the final Crescent Krewe test.
- Rules / functions changes still deploy to orbitworks-dev-ew only (never orbitworks-7ef59).

## Step 2 decisions (Emilio, 2026-11-29)
1. Schedule sidebar link: every admin + owner except "no access yet"; right after Approve Hours.
2. Employee picker: active employees only, plus the shift's current one if inactive.
3. Job site picker: active sites only, plus the current one if inactive.
4. Job picker: all active titles + current if inactive, default = main job. No-title employee: default option "Custom rate ($X/h)"; picking a title shows the pay notice with that title's rate.
5. Repeat: the shift's date is the first; ticked weekdays (week-start order, date's weekday pre-ticked) for 1-8 weeks counted from the date's week, only days on/after the date. Example: Mon Nov 30, Mon/Wed/Fri, 2 weeks -> Nov 30, Dec 2, 4, 7, 9, 11.
6. "This and following": time/site/job/break/employee changes go to this and every later shift of the group, each keeps its own date. Date change only with "Just this shift".
7. "Very long shift" = one shift over 16 h. "Over max hours in a day" stays separate (12 h total for the day, default until Step 7).
8. Weekly overtime warning uses `weeklyOvertimeThreshold` even when `overtimeEnabled` is off.
9. "Starts in the past": on add, or when date/start changed on edit (company time zone). Opening an old shift unchanged doesn't warn.
10. Read-only admins on the temporary page: list only, rows not clickable.
11. Start/end pickers in 15-minute steps.
12. Warnings read: one-off read of that employee's shifts from 1 day before the first candidate to 1 day after the last, widened to whole weeks (weekly OT), not just the shown week. Unit test covers a repeat crossing into week 2 over OT.

## Step 3 scope decisions (Emilio, 2026-11-29)
- Copy last week IS part of Step 3: respects the site filter, skips exact duplicates, one batched write, reuses the existing write path.
- Worked hours move to Step 5 with status colors (same clock-event read, incl. the shiftReads path for site-limited admins). Step 3 row header shows scheduled hours only; worked shows as "-".
- Copy last week duplicate = same employee, site, day, start and end (break and job ignored); skipped.
- Copy last week asks first: "Copy N shifts from last week? M already exist and will be skipped." Writes only after confirm.
- The Copy last week confirm is an OrbitWorks-style modal (same pattern as the other modals), never window.confirm.
- If N = 0, skip the confirm and just show "Nothing new to copy from last week."
- Row groups: job titles alphabetical, "Other" last.
- With a Job site filter on, clicking an empty cell prefills that site in the Add shift modal.
- Toolbar is ONE row on normal widths (prev/Today/next, range, Week|Day, Job site, Search, Filters, ...); wraps only on narrow screens.
- The "Colors" info icon (legend) is deferred to Step 5, when status colors exist.
- Copy last week: batches of 500, one after another; if one fails, say how many were copied before it.
- Copy last week also skips inactive employees, inactive sites and days already in the past. Confirm: "Copy N shifts from last week? M skipped (X already there, Y inactive, Z in the past)."
- No jobId but a typed jobTitle -> grouped under the typed title (same as the Employees table).
- Row hours + OT tag count ALL the person's shifts; the day header count only counts shifts at the filtered site.
- Empty-cell prefill: most common start/end from the loaded 2 weeks (previous + shown); fallback = company business hours if set, else 9:00-17:00.
- EmployeeAvatar moved to its own file (Employees + Schedule).
- Job site dropdown: all sites, "All job sites" default, also for site-limited admins.

## To do in Step 6
- Done: shifts composite index (employeeId + day), used by `useShifts.loadEmployeeShifts` and the server match.
