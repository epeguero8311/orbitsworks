# Scheduling V1 - step prompts (paste one into a fresh Claude Code session)

## Step 3 prompt

Start every reply with one short line: "What we're doing here: ...".

We're on branch `scheduling-v1` in C:\Users\Epegu\orbitworks (web = orbitworks-web). Read `orbitworks-web/docs/scheduling-v1-plan.md` fully first: spec, Step 0 + Step 2 decisions, testing rule. Steps 0-2 are done (Step 2 = ca151a2). Now do **Step 3 only: week view + page header/toolbar/Filters/"..." menu + search + hide employee list + hours**, replacing the temporary list (`components/dashboard/schedule/ScheduleTempView.tsx`, `app/dashboard/schedule/page.tsx`).

Rules:
- Ask before deciding anything not covered by the plan. If the plan and the code disagree, stop and ask.
- Repo conventions: types -> validator -> hook -> components -> page; page.tsx = composition only; one onSnapshot hook per collection (reuse `lib/hooks/useShifts.ts`, `lib/scheduling.ts`); no admin SDK in client code.
- OrbitsWorks look: reuse the Tailwind patterns from Approve Hours and Employees (header, buttons, selects, search input, filter panel, tags, modals). No new colors except the shift status colors. Calm, not bundled up.
- Mock for logic/layout ONLY (not its colors, font or nav): https://claude.ai/artifact/FytnqqgZ51P6F7NVKUuBrG. Where it differs from the plan, the plan wins: Issues/Copy/PDF/settings are NOT separate buttons; role + "Only people with shifts" go inside Filters; the legend sits behind a small "Colors" info icon; the week starts on `overtimeWeekStartsOn`, not always Monday.
- Test on localhost only (`npm run dev` in orbitworks-web = orbitworks-dev-ew). No `next build`/`next start`, no dev-site-deploy.ps1, nothing to prod (orbitworks-7ef59).
- orbitworks-web/AGENTS.md: this Next.js version has breaking changes; read the relevant guide in `node_modules/next/dist/docs/` before writing code.
- Don't commit until I say OK.

What Step 3 includes:
- Header: "Schedule" title like other pages; right side Issues button (count badge) + Add shift (primary). Read-only admins (no Scheduling permission): no Add shift.
- One toolbar row: prev / Today / next + week range, Week|Day toggle (Day can be disabled/"coming next" until Step 4), Job site dropdown (visible), Search (employee name or role), Filters button (role group, "Only people with shifts"), "..." menu (Copy last week, Download PDF, Schedule settings; read-only admins see only Download PDF).
- Active filters as small removable chips under the toolbar, incl. "show only {person}" after clicking a row header.
- Grid: one row per employee grouped by main job title (groups alphabetical, no title -> "Other", always last), days in the company time zone from `overtimeWeekStartsOn`, sticky names + day headers, today highlighted, day header shows shift count.
- Row header: avatar, name, role, hours as worked/scheduled with worked shown as "-" for now (e.g. -/40), OT tag (scheduled over `weeklyOvertimeThreshold`), inactive tag. Hide/show employee column = small icon at the top of that column; when hidden, chips show the short name.
- Cells: shift chips (time range, planned break, "as {Job}" when not their main job, site name when "All job sites"). Shifts at another site than the filter stay in the row, faded. Click chip -> existing ShiftModal (edit); click empty cell -> ShiftModal add, prefilled with that person's most common start/end, and with the Job site filter's site when a site filter is on. Read-only admins: nothing clickable to edit.
- Rows shown: active employees + anyone with a shift that week; with a site filter, people assigned to that site or with a shift there.
- Hours: scheduled only = existing `lib/scheduling.ts` helper (overlaps once, minus breaks, overnight on start day). Worked hours are NOT in Step 3 (they move to Step 5 with status colors, same clock-event read incl. the shiftReads path for site-limited admins). Do not read clockEvents in Step 3.
- Copy last week (in the "..." menu, Scheduling permission only): copies the previous week's shifts into the shown week (same weekday, +7 days), respecting the Job site filter, skipping duplicates (duplicate = same employee, site, day, start and end; break and job are ignored). Before writing it asks: "Copy N shifts from last week? M already exist and will be skipped." and writes only after confirm (an OrbitWorks-style modal, same pattern as the other modals, never window.confirm; if N = 0, no confirm, just show "Nothing new to copy from last week."), as ONE batched write through the existing `useShifts` write path (no new write path). Copies get no repeatGroupId. Show how many were copied / skipped.
- Unit tests in `test/scheduling.test.mjs` for any new pure logic (week days from week start, row filtering, most-common times, group order, Copy last week incl. site filter + duplicate skip + N/M counts).

NOT in Step 3: Day view (4), status colors + Issues panel contents (5; chips use the plain "scheduled" style for now, Issues can open an empty/"coming in Step 5" panel), punch -> shift job matching (6), settings (7; menu item can be disabled), PDFs (8), worked hours (5).

First, before writing code: reply with (1) the layout you'll build as a short ASCII sketch, (2) the files you'll add/change, (3) how Copy last week reuses the existing write path, (4) any questions. Wait for my OK. After building: say what changed, exact localhost test steps (full admin + read-only admin + site-limited admin on Crescent Krewe dev), test/lint/tsc results, then update the Progress section of the plan doc and wait for OK before committing.

## Step 4 prompt

Start every reply with one short line: "What we're doing here: ...".

We're on branch `scheduling-v1` in C:\Users\Epegu\orbitworks (web = orbitworks-web). Read `orbitworks-web/docs/scheduling-v1-plan.md` fully first: spec, Step 0 / 2 / 3 decisions, testing rule. Steps 0-3 are done (Step 3 = e1de3de: week view in `components/dashboard/schedule/ScheduleView.tsx` + `WeekGrid.tsx`, pure logic in `lib/scheduleWeek.ts`). Now do **Step 4 only: the Day view**, inside the existing Schedule page (same header, toolbar, filters, chips, "..." menu, ShiftModal).

Rules:
- Ask before deciding anything not covered by the plan or this prompt. If the plan and the code disagree, stop and ask.
- Repo conventions: types -> validator -> hook -> components -> page; page.tsx = composition only; one onSnapshot hook per collection (reuse `lib/hooks/useShifts.ts` - widen its range if needed, no second listener; reuse `lib/scheduling.ts` + `lib/scheduleWeek.ts`); no admin SDK in client code.
- OrbitsWorks look: reuse the Step 3 Tailwind patterns (toolbar, chips, ShiftChip look, tags, modals, `useFitBelow` so only the timeline scrolls, not the page). No new colors (status colors come in Step 5). Calm, not bundled up.
- Mock for logic/layout ONLY (not its colors, font or nav): https://claude.ai/artifact/FytnqqgZ51P6F7NVKUuBrG. Where it differs from the plan, the plan wins (no color legend row, no separate Issues/Copy/PDF/settings buttons, week starts on `overtimeWeekStartsOn`).
- Test on localhost only (`npm run dev` in orbitworks-web = orbitworks-dev-ew). No `next build`/`next start`, no dev-site-deploy.ps1, nothing to prod (orbitworks-7ef59).
- orbitworks-web/AGENTS.md: this Next.js version has breaking changes; read the relevant guide in `node_modules/next/dist/docs/` before writing code.
- Don't commit until I say OK.

What Step 4 includes:
- Week|Day toggle: Day is enabled. Clicking a day name (day header) in week view opens the Day view on that day. In Day view, prev / Today / next move one day and the range label shows the day (e.g. "Tue, Dec 1, 2026"). Days and "now" use the company time zone.
- Timeline: 24h, vertical hours, hour labels in a sticky left gutter, the timeline scrolls (1 AM ... 11 PM labels). It opens scrolled to 8 AM (a constant for now; the "Day view opens at" setting comes in Step 7).
- Columns: one per person scheduled that day (a shift starting that day, or an overnight shift from the night before that runs into it). Sticky column header: avatar, name, role, scheduled hours that day. Many people = horizontal scroll with the gutter + headers sticky.
- Column order: by their first start time that day, then name. People whose only shift that day started the night before go last, with "from last night" under their name.
- Overnight shifts: on the start day the block runs to midnight; on the next day the rest shows from 12 AM to its end, marked "(cont.)". Hours still belong to the start day (existing `lib/scheduling.ts` rule).
- Shift blocks: same content and rules as week chips (time range, planned break, "as {Job}" when not their main job, site name when "All job sites", plain "scheduled" style until Step 5). Shifts at another site than the Job site filter stay in the column, faded. Overlapping shifts in one column sit side by side.
- Filters: Job site, Search, Role and "show only {person}" work the same as week view. Clicking a person's column header shows only them (same removable chip). With a Job site filter on, a person gets a column if they have a shift that day at that site. "Only people with shifts" has no effect in Day view (everyone shown is scheduled) - hide or disable it there.
- Click a block -> existing ShiftModal (edit). Click an empty spot in a person's column -> ShiftModal add for that person and day, start = the clicked time snapped to 15 minutes, plus the Job site filter's site when one is on. Read-only admins (no Scheduling permission): nothing clickable to edit.
- Empty day: a calm "No one scheduled on {day}" message (Add shift stays in the header for editors).
- Unit tests in `test/scheduling.test.mjs` for any new pure logic (which shifts/segments land on a day incl. "(cont.)", column order with "from last night" last, side-by-side lanes for overlaps, click position -> snapped minutes, Day view filtering).

NOT in Step 4: status colors + "now" status / Issues panel contents (5), punch -> shift job matching (6), the "Day view opens at" setting (7; use 8 AM), PDFs (8), worked hours (5).

First, before writing code: reply with (1) the layout you'll build as a short ASCII sketch, (2) the files you'll add/change, (3) how the Day view reuses the Step 3 state, listener and chips (no second shifts listener), (4) any questions (e.g. which day Week -> Day opens on, the add-shift end time from a clicked spot, whether to show a "now" line on today). Wait for my OK. After building: say what changed, exact localhost test steps (full admin + read-only admin + site-limited admin on Crescent Krewe dev), test/lint/tsc results, then update the Progress section of the plan doc and wait for OK before committing.

## Step 5 prompt

Start every reply with one short line: "What we're doing here: ...".

We're on branch `scheduling-v1` in C:\Users\Epegu\orbitworks (web = orbitworks-web). Read `orbitworks-web/docs/scheduling-v1-plan.md` fully first: spec, Step 0 / 2 / 3 / 4 decisions, testing rule. Steps 0-4 are done (Step 4 = 7655ddb: Day view in `components/dashboard/schedule/DayTimeline.tsx`, pure logic in `lib/scheduleDay.ts`; week view in `ScheduleView.tsx` + `WeekGrid.tsx` + `lib/scheduleWeek.ts`). Now do **Step 5 only: worked hours + status colors + Issues panel + "Colors" info icon + the clock-in line in the Edit shift modal**, in both Week and Day view.

Rules:
- Ask before deciding anything not covered by the plan or this prompt. If the plan and the code disagree, stop and ask.
- Repo conventions: types -> validator -> hook -> components -> page; page.tsx = composition only; one onSnapshot hook per collection (shifts stay on the ONE `lib/hooks/useShifts.ts` listener; clock events get one read for the same loaded range); no admin SDK in client code.
- OrbitsWorks look: reuse the Step 3/4 Tailwind patterns (toolbar, chips, ShiftChip, tags, modals, side panel). The ONLY new colors are the shift status colors below. Calm, not bundled up.
- Mock for logic/layout ONLY (not its colors, font or nav): https://claude.ai/artifact/FytnqqgZ51P6F7NVKUuBrG. Where it differs from the plan, the plan wins (no legend row: the legend sits behind the "Colors" icon; no separate Issues/Copy/PDF/settings buttons).
- Test on localhost only (`npm run dev` in orbitworks-web = orbitworks-dev-ew). No `next build`/`next start`, no dev-site-deploy.ps1, nothing to prod (orbitworks-7ef59). If a functions change is truly needed for the site-limited path, ask first; it deploys to orbitworks-dev-ew only.
- orbitworks-web/AGENTS.md: this Next.js version has breaking changes; read the relevant guide in `node_modules/next/dist/docs/` before writing code.
- Don't run Prettier on existing files. Don't commit until I say OK.

What Step 5 includes:
- **Clock events for the loaded range** (previous + shown week, same as `useShifts`, plus whatever margin overnight shifts need). Full admins read clockEvents directly (reuse the existing clock-event hook pattern, e.g. `lib/hooks/useClockEvents.ts`). Site-limited admins go through the EXISTING server path (`lib/shiftData.ts` `fetchShiftData` -> `functions/src/shiftReads.ts`), the same way Approve Hours / Reports do for them. No new server path unless I OK it.
- **Worked hours** use the EXISTING session pairing + worked-hours rules (clock in/out, breaks, rounding as Approve Hours / Reports already do them). Find and reuse that code, no new math. Before building, name the exact functions you'll reuse.
- **Punch -> shift matching** by employee + time (NOT site). When two shifts overlap the punch, prefer the shift at the punch's site, else the earlier one. Put the matching in ONE pure function in its own file (e.g. `lib/shiftMatch.ts`), written so Step 6 can copy it unchanged into `functions/src/` (no `@/` imports, no Firebase, no React - same pattern as `lib/adminAccess.ts` -> `functions/src/adminAccessModel.ts`). Add a parity test like `test/adminAccess.test.mjs` that checks the functions copy is identical AND gives the same answers on the same cases (propose how it behaves until Step 6 creates the copy, e.g. skipped with a clear message).
- **Status colors** on week chips and Day view blocks (company time zone "now"):
  - green = scheduled (not started yet)
  - blue = working now (matched session clocked in, not out)
  - orange = late (matched clock-in more than `attendanceRules.gracePeriodMinutes` after start - the existing field, no new setting)
  - red = no clock-in (none by 15 min after start; a constant for now, the "No clock-in after" setting comes in Step 7)
  - gray = done (shift over and worked)
  - dashed gray = worked with no shift (a session that matches no shift shows as its own dashed chip/block on that day)
- **Row header** (week) shows worked/scheduled hours, e.g. 16/40 (replaces the "-"), plus the OT tag and a warning tag (propose what turns the warning tag on, e.g. "this person has an issue this week"). The Day view column header shows worked/scheduled for that day.
- **Issues panel** (the existing `IssuesPanel.tsx` side panel + the header count badge), for the shown week, respecting the current filters (site, role, search, show only). Items per the plan: double-booked same site, at two locations at once (allowed, informational), short rest, late, no clock-in, overtime, inactive employee still scheduled, worked but not scheduled. Reuse the `lib/scheduling.ts` warning logic where it fits. Clicking an item jumps to it: in Week view scroll to + highlight that person/day; in Day view go to that day + column (propose the exact behavior).
- **"Colors" info icon** in the toolbar (small, next to Filters or the "..." menu): opens a small popover with the status legend. No legend row.
- **Edit shift modal**: replace the placeholder "Clock-in match: shown here in a later step." with the matched punch: "Clocked in {time} at {site}" / "No clock-in" / "Not started yet" (plus the clock-out time when done, if it fits). Same match function as the colors.
- Unit tests for any new pure logic (in `test/scheduling.test.mjs`, or a new test file for the match): matching incl. overlap tie-breaks (site, then earlier) and overnight shifts, status per shift at a given "now" (incl. exactly at the grace / 15-min edges), worked-with-no-shift, the issue list per type + filter respect, worked/scheduled per row and per day.

NOT in Step 5: saving shiftId/jobId on clock events server-side (6), the settings UI (7; use the existing grace period + a 15-min constant), PDFs (8). No employee app changes.

First, before writing code: reply with (1) a short ASCII sketch of where the colors, worked/scheduled, the warning tag, the "Colors" popover and the Issues panel go (week + day), (2) the files you'll add/change, (3) exactly which existing session-pairing / worked-hours functions and which clock-event hook + server path you'll reuse (with file:line), and the clock-event read range, (4) the matching function's signature and how the Step 6 parity test will work, (5) any questions - at least: the time window a punch must fall in to match a shift (e.g. from X min before start to the shift end), how a session that starts in one shift and runs into the next is handled, what turns the warning tag on, and what "jump to it" does in each view. Wait for my OK. After building: say what changed, exact localhost test steps (full admin + read-only admin + site-limited admin on Crescent Krewe dev), test/lint/tsc results, then update the Progress section of the plan doc and wait for OK before committing.

## Step 6 prompt

Start every reply with one short line: "What we're doing here: ...".

We're on branch `scheduling-v1` in C:\Users\Epegu\orbitworks (web = orbitworks-web, Cloud Functions = orbitworks-web/functions). Read `orbitworks-web/docs/scheduling-v1-plan.md` fully first: spec ("Job on the timestamp"), Step 0 decisions 4 + 11, Step 5 decisions, the "To do in Step 6" list, testing rule. Steps 0-5 are done (Step 5 = e2e0574: `lib/shiftMatch.ts` is the pure punch -> shift matcher, written to be copied into functions). Now do **Step 6 only: server-side punch -> shift job matching**.

**This step is payroll-critical.** It changes which job (and so which pay rate / overtime rate) a punch is paid at. Approved hours must NEVER change. Go slower than in the UI steps: read every path end to end, list before changing, test in the emulator.

Rules:
- Ask before deciding anything not covered by the plan or this prompt. If the plan and the code disagree, stop and ask.
- Repo conventions: types -> validator -> function -> readers; no admin SDK in client code. `shiftId` / `scheduledJobId` on clock events are written by the server ONLY (firestore.rules must reject them from every client write path: employee app, supervisor app, Kiosk, admin).
- Deploy functions + rules + indexes to **orbitworks-dev-ew ONLY** (`firebase deploy --only functions,firestore:rules,firestore:indexes -P dev`, or narrower). NOTHING to prod (orbitworks-7ef59). No dev-site-deploy.ps1 (the website gets one deploy at the end, plan testing rule). Web changes are tested on localhost (`npm run dev`).
- orbitworks-web/AGENTS.md: this Next.js version has breaking changes; read the relevant guide in `node_modules/next/dist/docs/` before writing web code.
- Don't run Prettier on existing files. Don't commit until I say OK.

What Step 6 includes:
1. **One matcher, two copies.** Copy `lib/shiftMatch.ts` unchanged into `functions/src/shiftMatchModel.ts` with a 3-line header (same pattern as `lib/adminAccess.ts` -> `functions/src/adminAccessModel.ts`). Turn on the 2 parity tests in `test/shiftMatch.test.mjs` (identical file + same answers on every case); they must pass, not skip.
2. **On create:** in `onClockEventCreated` (`functions/src/clockEvents.ts`), for a clock-in ("in"): load that employee's shifts around the punch (company time zone; use the new index below), convert them to ms the same way the web does (`zonedMs` in `lib/scheduleStatus.ts` - say how the functions side gets the same math), call `matchClockIn`, and write `shiftId` + `scheduledJobId` (the shift's jobId; null when the shift has no job = main job) on the clock-in. No shift -> leave both unset/null (= main job, same as today). Never touch a clock-in whose hours are approved (`timesheetApprovals/{clockInId}.status === "approved"`). Every create path goes through this trigger (employee app, Kiosk, supervisor app incl. its offline queue, admin manual, temp links, auto clock-out) - confirm which create "in" events and that a late-synced offline punch (old timestamp) is matched by its own punch time, not the sync time.
3. **Re-match** (only while not approved): after `correctClockEvent`, `reassignClockEvent`, `reassignClockSession`, `assignSessionSite` (time / employee / site changes), and when a **shift** changes (job, day/start/end, employee) or is deleted: re-run the match for the affected clock-ins and update `shiftId` / `scheduledJobId` (clear them when nothing matches any more). Propose HOW shift changes trigger it (e.g. an `onDocumentWritten` trigger on `companies/{c}/shifts/{id}` that re-matches clock-ins of that employee in the old and new time windows) and how to stay idempotent (no write when nothing changed, no trigger loops).
4. **Readers** (decision 4): Approve Hours, Reports, overtime, payroll exports (CSV + Excel), shiftReads overtime, alerts - wherever a session's job is resolved - use **approved job -> `scheduledJobId` -> main job**. Approving a row freezes `scheduledJobId` into the approval doc's `jobId` when no job was picked manually (`functions/src/timesheetApprovals.ts`). Admins can still change the job in Approve Hours. **Before changing ANY reader: list every file that resolves a job for a session, with file:line, web AND functions, and wait for my OK.**
5. **shiftReads:** `functions/src/shiftReads.ts` also returns punches whose `shiftId` points to a shift at the site-limited admin's sites (closes the Step 5 gap: a shift at their site worked from another site shows red today). Then the Schedule's site-limited red tooltip can go back to plain "No clock-in" when that punch arrives - say if anything on the web side needs changing.
6. **Index:** add the shifts composite index (employeeId + day) to `firestore.indexes.json` and switch `useShifts.loadEmployeeShifts` (`lib/hooks/useShifts.ts`, today: equality on employeeId, days filtered in the browser) to the indexed range query. The server match uses the same query shape.
7. **Emulator tests** (functions/test, run like the existing suite: `firebase emulators:exec ... "cd functions && npm test"`, `demo-` project; add the new file to the `test` script), at least:
   - no shift -> main job (no shiftId / scheduledJobId)
   - overlapping shifts at two sites -> the shift at the punch's site; punch at a third site -> the earlier shift
   - back-to-back shifts -> the clock-in matches the first (the second is covered, nothing extra written)
   - 60 min early matches, 61 min early does not; after the shift end does not
   - approved hours never change: approve, then correct / reassign / edit the shift -> the clock-in's shiftId/scheduledJobId and the approval's job stay exactly as they were
   - offline punch synced late (written now, punch time hours ago) -> matched by the punch time
   - shift job changed while pending -> scheduledJobId follows; shift deleted -> cleared
   - rules: no client role can write shiftId / scheduledJobId
   - readers: a pending session with a scheduled job pays at that job's rate in Reports/exports; approved keeps its frozen job

NOT in Step 6: settings (7), PDFs (8), "Clocked in as {Job}" on the app/Kiosk (not for Tuesday), any employee app change.

First, before writing code: reply with (1) every clock-in create path and the trigger(s) that will match them, (2) the full reader list (file:line, web + functions) with what each does today and what it will do, (3) how shift edits/deletes trigger re-matching and how loops/duplicates are avoided, (4) the approved-hours guard (exactly what is checked, where), (5) the files you'll add/change and the emulator test list, (6) the dev deploy plan (exact commands, orbitworks-dev-ew only), (7) any questions. Wait for my OK - and wait again after the reader list before touching readers. After building: what changed, emulator + web test results, the exact dev deploy output, localhost test steps on Crescent Krewe dev (incl. a punch from the dev employee app matching a shift with a different job, and an approved session that must not change), then update the Progress section of the plan doc and wait for OK before committing.

## Step 7 prompt

Start every reply with one short line: "What we're doing here: ...".

We're on branch `scheduling-v1` in C:\Users\Epegu\orbitworks (web = orbitworks-web, Cloud Functions = orbitworks-web/functions). Read `orbitworks-web/docs/scheduling-v1-plan.md` fully first: spec ("Settings"), Step 0 decisions 1, 2, 5, 9, Step 5 / Step 6 / Split shift decisions, testing rule. Steps 0-6 are done (Step 6 = 1818d66), plus 4a94471 (chip colors follow the Colors legend) and 9fb4090 (split shifts). Now do **Step 7 only: Scheduling settings**.

Rules:
- Ask before deciding anything not covered by the plan or this prompt. If the plan and the code disagree, stop and ask.
- Repo conventions: types -> validator -> hook -> components -> page; page.tsx = composition only; one onSnapshot hook per collection (the company doc is already live in `lib/hooks/useCompanySettings.ts` - no second listener for the same doc on the Schedule page); no admin SDK in client code. Firestore rules must block the write, not just the UI.
- OrbitsWorks look: the gear modal uses the existing modal pattern, the Settings tab uses the existing Settings cards / `ThresholdField`. No new colors.
- **Chip colors keep following the Colors legend map** (`components/dashboard/schedule/shiftColors.ts`, guarded by `test/scheduleColors.test.mjs`). Don't change the legend: not its colors, labels or order.
- Deploy rules (and functions, only if a functions change is truly needed - ask first) to **orbitworks-dev-ew ONLY**, with `--project orbitworks-dev-ew`. NOTHING to prod (orbitworks-7ef59). No dev-site-deploy.ps1, no `next build` / `next start`. Web changes are tested on localhost (`npm run dev`).
- orbitworks-web/AGENTS.md: this Next.js version has breaking changes; read the relevant guide in `node_modules/next/dist/docs/` before writing web code.
- Don't run Prettier on existing files. Don't commit until I say OK. Don't push.

What Step 7 includes:
1. **The six values, one source each:**
   - Late after (min) = the EXISTING `attendanceRules.gracePeriodMinutes` (Settings > General > Business hours > "Grace period"). No copy. The plan spec says default 5, the code's default is 0: decision 9 says reuse the field, so don't change its default without asking.
   - Overtime after (h/week) = the EXISTING top-level `weeklyOvertimeThreshold` (Settings > Export Settings). No copy. Default 40.
   - NEW: No clock-in after (min, default 15), Day view opens at (default 8 AM, saved as minutes from midnight), Min rest between shifts (h, default 8), Max hours in a day (h, default 12). Propose where they live on the company doc (e.g. one `schedulingSettings` map), the allowed ranges / steps, and how a missing or bad value falls back to its default. No migration: a company that never saved them behaves exactly as today.
   - zod validator (`lib/validators/`) + firestore.rules type and range checks for the new fields, checked only when a write touches them (same pattern as `validCompanyOvertimeFields` / `validCompanyTipsFields`). Unknown keys in the map are refused.
2. **Gear:** "Schedule settings" in the Schedule "..." menu (`ScheduleMoreMenu.tsx`, disabled "Soon" today) opens a settings modal with the six values. **Read-only admins (no Scheduling permission) can't open the gear**: no menu item, and the modal can't be reached another way.
3. **Settings page:** a new "Scheduling" tab (`lib/hooks/useSettingsTabs.ts`, `SettingsTabBar`, `lib/hooks/useSettingsPage.ts`, `lib/settingsSearchIndex.ts`) shows the same six values. Both places write the SAME fields through the same validator. Late after / Overtime after also stay in their current cards; editing one on the Settings page changes the other right away (same state) and the dirty dots follow (propose which tab's dot lights).
4. **No lost saves:** the Settings page loads the company doc ONCE and its Save writes every field back, including the whole `attendanceRules` object. So a value saved from the gear could be overwritten by a Settings page opened earlier, and the other way round. Propose the fix (e.g. the gear writes only the changed fields, with the dotted path `attendanceRules.gracePeriodMinutes` so it never replaces the rest of the object; the Settings page only writes the scheduling / grace / overtime fields that were changed there). Keep it small; don't rework the rest of the Settings save.
5. **Replace the constants everywhere, web and server:** 8 AM `DAY_VIEW_OPENS_AT_MIN` (`lib/scheduleDay.ts`, `DayTimeline.tsx`), 15 min `NO_CLOCK_IN_AFTER_MIN` (`lib/scheduleStatus.ts`, and the number in the Colors legend's "No clock-in" hint), 8 h / 12 h `SCHEDULING_DEFAULTS` (`lib/scheduling.ts`, `ShiftModal.tsx`, `ScheduleView.tsx`). The constants stay only as the defaults, in one place. Look for a server copy too (none was found in `functions/src` when this prompt was written; confirm). Every consumer reads the setting: week chips, Day blocks, modal warnings, Issues, the warning (!) tag, the modal clock-in pill, the Day view's opening scroll. A change shows on an open Schedule page without a reload.
   - The legend's wording, colors and order stay as they are; only the minutes shown follow the setting (as "Late" already does).
   - NOT settings, don't touch: `MATCH_EARLY_MIN` (60 min, shared with the server matcher), `VERY_LONG_SHIFT_MINUTES` (16 h), `FALLBACK_SHIFT_LENGTH_MIN` (8 h prefill length; same number as the rest, different meaning), `FALLBACK_TIMES` (9-5 prefill).
   - **Short rest stays "different days only"** (split shift decision): two shifts that start on the same day never give a short-rest warning, whatever the setting. "Over max hours in a day" keeps using the day total.
6. **Who can edit - ASK ME, with a proposal.** Today `firestore.rules` lets ONLY the Settings permission (`hasPerm('set')`) update the company doc, and the Settings page itself is hidden without it. So an admin with Scheduling but not Settings can open the gear but couldn't save anything. Grace period and the OT threshold are Settings-permission fields and affect more than the Schedule (late alerts, Reports lateness, overtime pay of unapproved hours, alerts, the employee app config). Starting point to propose (change it if you find something better):
   - New fields: Scheduling OR Settings can edit, via a narrow extra rule: `hasPerm('sch')` may update the company doc only when the changed keys are nothing but the new map. Everything else on the doc keeps needing `set`.
   - Late after + Overtime after: Settings permission only. In the gear, an admin with Scheduling but not Settings sees them greyed out with "Needs the Settings permission"; the rules refuse the write too.
   - Settings but not Scheduling (incl. legacy admins, decision 5): can't open the gear; say what they see on the Settings > Scheduling tab (editable, or the new fields read-only).
   - Site-limited admins: say if they may change these company-wide values.
   - Give a small table: owner / Full access / Scheduling + Settings / Scheduling only / Settings only / neither / legacy x gear, Settings tab, each field.
7. **Tests:**
   - Web unit tests: validator (defaults, ranges, wrong types), resolving a missing / partial / bad map to defaults, each setting changes its consumer (15 -> other for "No clock-in" incl. the exact edge, rest and day max in modal + Issues + tag, Day view opening position), same-day split shift never short rest with any min rest, values unset = exactly today's behavior, dirty tabs, the two places write the same fields, `scheduleColors.test.mjs` still passes unchanged.
   - Emulator rules tests: each row of the permission table (allowed and denied), Scheduling-only can't change grace / OT / any other company field and can't sneak one in next to the new map, wrong types / out of range / unknown keys refused, cross-company refused, supervisor / employee / legacy as in the table, and the current Settings save still works on a company without the new fields.

NOT in Step 7: PDFs (8), any change to matching, pay or approved hours, any employee app change, the Approve Hours / Reports meaning of the grace period or OT threshold.

First, before writing code: reply with (1) the layout as a short ASCII sketch (gear modal + Settings tab), (2) the data shape, defaults, ranges and the zod + rules checks, (3) every place each constant / value is read today (file:line, web + functions) and what it will read, (4) the who-can-edit table and proposal, with the exact rules change, (5) how the gear and the Settings page avoid overwriting each other, (6) the files you'll add/change, the test list and the dev deploy plan (exact commands, orbitworks-dev-ew only), (7) any questions - at least: who can edit, the ranges, Late after's default (0 in code, 5 in the spec), what happens if Late after is longer than No clock-in after, and whether changing Late after / Overtime after from the gear needs a note that it also affects Reports, alerts and overtime. Wait for my OK. After building: say what changed, unit + emulator + tsc + lint results, the exact dev deploy output, localhost test steps on Crescent Krewe dev (owner, Scheduling + Settings, Scheduling only, Settings only, read-only, site-limited), then update the Progress section of the plan doc and wait for OK before committing.

## Step 8 prompt

Start every reply with one short line: "What we're doing here: ...".

We're on branch `scheduling-v1` in C:\Users\Epegu\orbitworks (web = orbitworks-web). Read `orbitworks-web/docs/scheduling-v1-plan.md` fully first: spec ("PDF (download only)", "Hours"), Step 0 decisions 2, 6, 7, 8, 10, Step 3 scope decisions (row groups, hours), Split shift decisions, testing rule. Steps 0-7 are done (Step 7 = d45c668). Now do **Step 8 only: PDFs (download only)**.

Rules:
- Ask before deciding anything not covered by the plan or this prompt. If the plan and the code disagree, stop and ask.
- Repo conventions: pure logic in `lib/` -> components -> page; page.tsx = composition only; no second Firestore listener (use the shifts, employees, sites, jobs and company settings the Schedule page already has); no admin SDK in client code.
- OrbitsWorks look: the modal uses the existing modal pattern (same as `ScheduleSettingsModal.tsx`) and existing selects / buttons. No new colors. Don't touch the Colors legend or `shiftColors.ts` (guarded by `test/scheduleColors.test.mjs`).
- Client-side only: `jspdf` + `jspdf-autotable` (decision 10). No server, no API route, no functions, no rules, no deploy of any kind. Load both with a dynamic `import()` when Download is clicked, so the Schedule page doesn't get heavier. Installing the two packages (package.json + lockfile) is OK; no other new package.
- NOTHING to prod (orbitworks-7ef59). No dev-site-deploy.ps1, no `next build` / `next start`. Test on localhost (`npm run dev`).
- orbitworks-web/AGENTS.md: this Next.js version has breaking changes; read the relevant guide in `node_modules/next/dist/docs/` before writing web code.
- Don't run Prettier on existing files. Don't commit until I say OK. Don't push.

What Step 8 includes:
1. **Menu + modal:** "Download PDF" in the Schedule "..." menu (`ScheduleMoreMenu.tsx`, disabled "Soon" today) is enabled for everyone who can see the Schedule, **read-only admins too** (decision 2). It opens a small modal:
   - Pick "Location week schedule" or "One employee's schedule".
   - Location: defaults to the Job site filter. Employee: defaults to the "show only" person. Nothing to default to = an empty picker and Download disabled.
   - Uses the **shown week** (Day view: the week that contains the shown day); the modal says which week. Download builds the file and closes the modal; an error shows inline and keeps it open.
   - Role, search and "Only people with shifts" filters don't change the PDF (only the modal's own choice does).
2. **Location week schedule (landscape):**
   - Only people with at least one shift at that location in that week, grouped by main job title like the grid (`groupRows` / `mainTitle`: titles alphabetical, "Other" last, names A-Z). Only that location's shifts are printed.
   - 7 day columns starting on `overtimeWeekStartsOn` (Mon-Sun is only the default), plus an Hours column (after breaks) and a total row.
   - Each cell = each shift's times + break, "as {Job}" when it isn't their main job (same rule as the chips), "(next day)" for overnight. Several shifts in one cell (split shift) = one under the other, by start. An overnight shift belongs to its start day.
   - Header: location name, week range, company name, printed date (company time zone).
3. **One employee's schedule (portrait):**
   - Every day of the week in order, "Off" when there is no shift. Columns: day, location, job ("as {Job}" rule), start, end, break, hours; a total row. Two shifts on one day = two rows.
   - Shifts at every location. The **total** counts overlapping shifts (two locations at once) once, minus breaks: `scheduledMinutes`, the same number as the grid. Rows show each shift's own hours (`shiftMinutes`); when the rows add up to more than the total, print a short note saying overlapping time is counted once.
   - Header: employee name, main job title, week range, company name, printed date.
4. **Long lists:** multi-page, the table header repeated on every page, rows not split across pages when they fit on one, a group's title never left alone at the bottom of a page, "Page 1 of 3" in the footer.
5. **ASCII only** in all PDF text (plain "-" not en/em dashes, no bullets, arrows or curly quotes) so the default jsPDF fonts render it: one `toAscii()` helper, used on every string that goes into the PDF (names, locations, jobs too). Accents become plain letters (Pena for Peña); propose what happens to a name that has no ASCII form.
6. **File name:** `Gilded-Oyster_week-of_Nov-30.pdf` / `Ana-Reyes_week-of_Nov-30.pdf` (ASCII, spaces -> "-", characters Windows refuses removed, never empty; "Nov-30" = the week's first day).
7. **Pure builder, thin jsPDF:** `lib/schedulePdf.ts` (no React, no jsPDF, no Firebase) turns shifts + employees + sites + jobs + week into { title lines, columns, rows, totals, orientation, file name }. The jsPDF part (its own small file) only draws that. Reuse `scheduledMinutes`, `shiftMinutes`, `formatShiftTime` / `formatCompactRange`, `BREAK_LABELS`, `groupRows`, `mainTitle`; no new hours math. No pay rates anywhere in a PDF, and no status colors or clock-ins (planned schedule only).
8. **Tests:**
   - Plain Node unit tests of the builder: only people at that location; grouping + order; week starting Monday and Sunday; overnight "(next day)" and start-day rule; previous-week and next-week shifts left out; split shift in one cell; "as {Job}" / Custom rate / no title; break labels; hours after breaks, total row; employee PDF "Off" days, two locations at once counted once, the note; inactive employee / site with shifts; unknown site or job; empty week; printed date in the company time zone (near midnight); file names (accents, slashes, very long, all non-ASCII).
   - ASCII: no character outside 0x20-0x7E in any built string, with accented and non-Latin names in the data.
   - One thin smoke test that renders with the real jsPDF in Node if it works there: 300 people -> several pages, header on each page, "Page 1 of N". If it doesn't work in Node, say so and check it in the browser instead.
   - Existing tests still pass (web, `scheduleColors.test.mjs` unchanged), tsc and eslint clean.

NOT in Step 8: printing from the browser, emailing or storing the PDF, the Day view as a PDF, month or multi-week PDFs, pay or labor cost, any change to shifts, settings, rules or functions.

First, before writing code: reply with (1) the modal as a short ASCII sketch, (2) both PDFs as ASCII sketches with realistic data (an overnight, a split shift, an "as {Job}", two locations at once), (3) the builder's types and what it reuses (file:line), (4) jspdf / jspdf-autotable versions and how they get loaded (check they work with this Next.js + React version), (5) the files you'll add / change and the test list, (6) any questions - at least: in the Location PDF, are the Hours only that location's hours (proposal: yes, with two overlapping shifts at that location counted once); does its total row show per-day totals too or only the week's; what the modal does when that location or person has no shifts that week (proposal: the location says "No shifts at {location} this week." and Download is disabled; a person still downloads, all days "Off"); which locations / employees the pickers list (proposal: active ones, plus inactive ones with shifts that week); what to do with non-ASCII names; Letter or A4 (proposal: Letter). Wait for my OK. After building: say what changed, unit + tsc + lint results, localhost test steps on Crescent Krewe dev (owner, read-only admin, site-limited admin, long location list, week starting Sunday), then update the Progress section of the plan doc and wait for OK before committing.

## Step 9 prompt

Start every reply with one short line: "What we're doing here: ...".

We're on branch `scheduling-v1` in C:\Users\Epegu\orbitworks (web = orbitworks-web). Read `orbitworks-web/docs/scheduling-v1-plan.md` fully first (every "Prod impact", "Prod release" and "Known gap" line, all decisions, testing rule), and `docs/prod-release-record.md` for how earlier releases were done. Steps 0-8 are done (Step 8 = 546935a). Now do **Step 9: A) dev deploy + full test, B) prod runbook (written only)**.

Rules:
- Ask before deciding anything not covered by the plan or this prompt. If the plan and the code disagree, stop and ask.
- **Part A touches orbitworks-dev-ew only.** Every firebase / gcloud command has `--project orbitworks-dev-ew` spelled out (dev-site-deploy.ps1 has it fixed inside). Print the project before each deploy.
- **Part B: write it, do not run it.** No command against orbitworks-7ef59 of any kind, not even a read (no rules read-back, no index list, no export, no function list, no logs, no Firestore read). No merge into main, no push to any branch. Facts that need a prod read become a step in the runbook with the exact command and the expected result.
- Commit only after my OK, never push. Never touch the 2 old pro-plan stashes. Don't run Prettier on existing files. Paste hashes from git output, never retype them.
- Browser: confirm the signed-in user from the page's Welcome line, never auth storage; don't type logins. The Colors legend stays as it is.
- Report each command as OK / FAILED with its key output. If one FAILS: stop, show the error, don't work around it, don't go on.
- Local builds: `SENTRY_SKIP_UPLOAD=true` must be in `.env.local` (Step 8); check it before `npm run build`. `npm run build` reads `.env.production.local` (prod public values): build only, never `next start`. Don't print any value from an env file.

### A) Dev (orbitworks-dev-ew)

1. **Sidebar check first** (so a fix, if approved, is in the one dev site deploy). `app/dashboard/layout.tsx`: the nav items are filtered by plan (`isPro`, from the company listener) and permissions (`useAdminAccess`). Do link positions shift while those load? A click at the Schedule link's position right after loading /dashboard once landed on Approvals. Check the code and the page (owner, full load): which items appear late, and whether the company logo / name block above the list moves it. If yes, propose ONE small fix (no redesign; same items, order and permission rules; no item ever shown to someone who may not see it) and wait for my OK. If not, say what else explains the wrong click.
2. **Tests:** web (`node --test` on test/*.test.mjs; deviceRules needs the emulator), functions (emulator, demo- project), `npx tsc --noEmit` (web + functions), eslint on the files changed in main..scheduling-v1, `npm run build`. Give counts.
3. **Deploys, in this order, one at a time, OK / FAILED each:**
   - `firebase deploy --only firestore:indexes --project orbitworks-dev-ew` (no --force; if it asks to delete indexes, answer no and tell me), then wait until every index is READY (show the list: `gcloud firestore indexes composite list --project orbitworks-dev-ew`).
   - `firebase deploy --only firestore:rules --project orbitworks-dev-ew`. storage.rules: deploy too only if main..scheduling-v1 changed it (today it didn't; say so).
   - **ALL functions:** `firebase deploy --only functions --project orbitworks-dev-ew`, so dev runs exactly this branch. Then: every exported function is ACTIVE on a new revision, `onShiftWritten` is there, and list any function on dev that isn't in the code (report it; don't delete it without my OK).
   - `powershell -File scripts\dev-site-deploy.ps1` from orbitworks-web (clean tree, HEAD committed).
   - Read back: deployed rules = repo file (line endings ignored), the site's build is the HEAD commit, and the Schedule page loads on the dev site.
4. **Smoke check** on the dev site as the Crescent Krewe owner (read-only: open Schedule Week + Day, Issues, Colors, Download PDF, Settings > Scheduling, Approve Hours, Reports; no console errors, no permission errors in the function logs since the deploy). No data changes; if a check needs data, ask first.
5. **Full test checklist for me** (dev site URL at the top, grouped, each line = what to do -> what I should see, with the account to use, a box to tick, and which lines need the phone / tablet). Say which data to set up and how to put it back. It must cover:
   - **Schedule:** permission (owner, Full, Scheduling admin, read-only admin, site-limited with and without Scheduling, legacy admin, no-access admin; a write refused by the rules, not just hidden); Add / edit / delete, repeat + "Just this / This and following", overnight, split shift, "as {Job}" pay notice, Custom rate, each warning + Save anyway; Week view (groups, filters, search, show only, hide list, "+", hours, OT tag, week start Monday / Sunday); Day view (opens-at time, clicked spot, "(cont.)", "(ends next day)", from last night); Copy last week (confirm, skips, N = 0, over 500); status colors + legend + each minute change; worked hours; Issues (each kind, badge, jump); settings from the gear and from Settings > Scheduling (both show the same values; Settings permission needed for Late after + Overtime after); both PDFs.
   - **Punch -> job:** punches from the dev employee app, Kiosk and supervisor app, online and offline / queued: the clock-in gets `shiftId` + `scheduledJobId`, two overlapping shifts pick the punch's site, no shift = main job, shift job changed later updates pending only, approved never changes; correct / reassign / site change re-match. Plus manual timestamp, temp link, auto clock-out.
   - **Regression:** Approve Hours (approve, unapprove, bulk, Job column + filter, approved = locked, approval history, tips); Reports with Overtime ON and OFF (screen, CSV, Excel, Payroll CSV, site picker, Site Costs); Settings full save (every tab, dirty dots, a value saved on one tab doesn't undo another); Permissions modal (Scheduling on / off, presets, legacy admin, owner only parts); Employees page (table, filters, roster export, employee history Excel); Time Tracking, Overview, Analytics open without errors.
   - **Older clients:** the current prod apps / old website shapes still pass on the new rules (liveClientsCompat / emulator tests that cover it); list any that aren't covered.

### B) Prod runbook -> `docs/scheduling-v1-prod-runbook.md` (written, NOT run)

Exact commands (PowerShell, full paths, `--project orbitworks-7ef59` spelled out), the expected output, and a "stop if" line for each step; a table to fill in OK / FAILED + time.
1. **Pre-checks:** branch + clean `git status` (the 2 stashes untouched), `origin/main` is still the merge base (today 6abff00; if main moved, stop), diff summary main..scheduling-v1 (files, lines, grouped: web / functions / rules / indexes / config / docs), the **list of changed functions** = every exported function whose code changed, including through a shared module (adminAccessModel, adminAccessValidators, clockEvents, overtimeFreeze, shiftReads, timesheetApprovals, shiftJobMatch, shiftMatchModel, shiftTimeModel, and anything that imports them) + the new `onShiftWritten`; rules: read the live ruleset, save it outside the repo (C:\Users\Epegu\orbitworks-rollback), record its id, and diff it against main's file (must be equal) and against the branch's; new indexes (today: shifts employeeId + day) vs the live list; functions env check (`functions/scripts/check-functions-env.js`) and that every secret in `apphosting.yaml` exists and the backend service account can read it (11/26 outage); package-lock in sync (`npm ci --dry-run`); current live App Hosting build id, live function revisions, Sentry clean.
2. **Backup:** Firestore export of orbitworks-7ef59 to the usual bucket (`gs://orbitworks-7ef59-backups/pre-scheduling-<UTC time>`) before anything else, wait for SUCCESSFUL, record the path; how to restore from it and when not to.
3. **Order:** indexes (no --force, wait READY) -> rules -> functions (propose: all, or only the changed list like the last release; say why) -> merge scheduling-v1 into main (fast-forward if main didn't move) + `git push origin main` (App Hosting builds) -> wait for the rollout to SUCCEED and serve 100%. After each stage, a short check before going on. State what works and what doesn't in the gap between stages: old website + new rules / functions (a permissions save from the old website counts as Scheduling off; the old full Settings save keeps working), and supervisor / employee / kiosk apps already installed.
4. **Prod smoke test list** (ShipMate or a company I name; few writes, each undone): old flows first (punch, approve, report, settings save), then Schedule.
5. **Rollback for each stage**, newest first, with exact commands, how long it takes, and what is left behind: website (App Hosting rollout of the previous build, then `git revert` + push), functions (deploy the previous code from a worktree at main's old commit; delete `onShiftWritten`), rules (previous ruleset / file), indexes (leave them: harmless). Which combinations are unsafe (e.g. old rules with the new website), and what data stays (shifts, shiftId / scheduledJobId on clock-ins, jobs frozen on approvals, the Scheduling permission and claims) and whether old code ignores it.
6. **W9 note:** the Overtime OFF Payroll CSV pay change (plan, "Prod impact (Step 6)") in plain words: what changes, who is affected, a worked example with numbers, the "Hourly Rate" column note, W8 left as is, plus a read-only way to count affected companies / days (a query for later, not run now) and a short draft client notice. I decide whether to send it; don't send anything.
7. **Bourbon St setup after deploy:** give their admins Scheduling (which admins, by whom: the owner in the Permissions modal; legacy admins need the owner to turn it on; they may have to reload / sign in again for the claim), check their settings (time zone, week start, Late after = grace period, Overtime after, the 4 Scheduling values, business hours), titles, sites and assigned sites; a 5-minute "first schedule" walk-through. Ask me for the exact company name / id and the admin list; don't look them up on prod.
8. **After:** record results in `docs/prod-release-record.md`, what to watch for 24 h (Sentry, function errors, `onShiftWritten` volume), and the follow-ups from the plan (changed-only Settings save, W8, the TODOs).

NOT in Step 9: new features, refactors, any prod command, any push or merge, client messages, app builds (EAS), deleting anything.

First, before running anything: reply with (1) the Part A plan with the exact commands in order, (2) the sidebar finding + fix proposal, (3) the list of changed functions and the main..scheduling-v1 diff summary (from git only), (4) anything in the code, rules or plan that could break an existing company at release, (5) questions - at least: the Bourbon St company + admins, which company to smoke test on prod, all functions or only the changed ones on prod, when to release (low-punch window, Central time), who tests on which phone / tablet, whether the dev site needs the dev kiosk / app builds that are already installed. Wait for my OK. Then Part A, one command at a time, stop on the first FAILED. Then write Part B, commit it (plan doc Progress too), and **stop and wait for my "go prod"**.
