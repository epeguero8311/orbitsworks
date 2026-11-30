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
