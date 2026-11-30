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
