# Holiday UI plan

Spec from Emilio, 2026-12-01 (saved as written, then updated to his later decisions). Branch `holiday-ui`, created
from local `scheduling-v1` at 500345ba935a7af636ac2f19cbdae23d5b0f4201.

We're adding an optional Holiday UI feature to OrbitsWorks (web admin = orbitworks-web). Small, fun seasonal decorations on the dashboard that never change its professional look. We start with Christmas ONLY.

## BRANCH / ENV
- Create a NEW branch "holiday-ui" off the local "scheduling-v1" branch (it isn't pushed, so branch from local). Confirm the base commit hash to me.
- Dev Firebase project only (orbitworks-dev-ew). NEVER deploy to prod (orbitworks-7ef59) unless I say "go prod" in this chat.
- Test on localhost (npm run dev, .env.local = dev).

## HOW I WANT YOU TO WORK
- Ask me before deciding anything. Don't assume. If the spec conflicts with the code, stop and ask.
- Start every reply with one line: "What we're doing here: ..."
- One step at a time. After each step: what changed, how to test, wait for my OK.
- Repo conventions: types -> validator (zod) -> rules -> hook/API -> components -> page. Types in lib/types.ts, converters, page.tsx = composition only. No admin/secret SDK in client code. ASCII only in code.
- New toggle defaults OFF so nothing changes for existing companies.
- First thing: save this spec as orbitworks-web/docs/holiday-ui-plan.md.

## SPEC
1. Toggle: Settings -> Appearance -> "Holiday UI" ON/OFF. Saved per company in Firestore and applies to all that company's dashboard users. OFF hides every decoration.
2. Global control: OrbitsWorks picks the active theme with Firebase Remote Config:
   seasonal_enabled: true
   seasonal_theme: "christmas"
   Customers never pick a holiday. They only turn Holiday UI on or off. Decorations show only when the company toggle is ON, seasonal_enabled is true, and the theme is one we support.
3. Holiday calendar (later themes, NOT this task, but design the system so adding one is easy):
   New Year's 3d, Lunar New Year 3d, Valentine's 3d, St. Patrick's 3d, Easter weekend, Cinco de Mayo 1d, Independence Day 3d, Halloween 3d, Dia de los Muertos 2d, Thanksgiving 3d, Christmas Dec 1-26. Moving holidays get calculated each year.
4. Christmas theme: subtle and tasteful. Must not block clicks, hurt readability, or slow the page.

## STEP 0 (no code yet): explore and report back
Find and tell me:
- How Settings tabs are built, and whether an "Appearance" tab exists or needs adding. Which admin permission should gate the toggle (Settings?).
- Where company settings live (useCompanySettings / companies doc) and how a new field + default gets added, incl. Firestore rules for it.
- Whether Firebase Remote Config is already used anywhere (web or functions), and what's needed to add it to the web client for dev and prod (fetch interval, defaults, what happens if the fetch fails).
- The dashboard layout shell (sidebar, top bar, logo) where decorations would mount, and whether any animation lib is installed.
- Whether the employee/supervisor/kiosk apps should be touched at all (my assumption: web dashboard only, confirm).
Then propose: the data field name, the theme registry structure (so new holidays plug in), and 2-3 Christmas decoration options (where they sit, how big, animated or not). Respect prefers-reduced-motion. Wait for my picks before building.

## Decisions (Emilio, 2026-12-01)

1. Decorations: A + B. A = string lights under the top bar (about 14px, slow soft twinkle). B = Santa hat on the Orbit icon in the sidebar (about 12px, static). No snow. Emilio sees both on localhost before they are committed.
2. Remote Config + calendar backup: a theme shows only if Remote Config enables it AND today is inside its date window (browser's local date). Christmas = Dec 1-26. Windows live in the theme registry with tests.
3. Field: holidayUiEnabled (top-level boolean on the company doc, missing = OFF, written only when changed).
4. Remote Config fetch: 1 hour on prod, 0 on localhost, 5 s timeout, hourly recheck while the tab is open. Fetched only when the toggle is ON. Code defaults: seasonal_enabled false, seasonal_theme "". Failed fetch = last values this browser got, else no decorations.
5. The toggle uses the normal Save changes button.
6. All dashboard users see the decorations, incl. "No access yet" admins. Settings permission changes the toggle.
7. The field goes in CompanySettings (lib/hooks/useCompanySettings.ts), new theme types in lib/types.ts, no converter.
8. Ships after Scheduling. Stay on holiday-ui.
9. No deploys during the build: localhost only. Rules are written and tested locally (emulator); the dev rules deploy is batched into step 6. One exception: step 4 publishes the 2 Remote Config values to orbitworks-dev-ew once (seasonal_enabled=true, seasonal_theme="christmas"), the only Firebase change before step 6. Dev website not touched until after 2026-12-07. Never prod.
10. Commit the spec now, then after each step Emilio OKs. No push.

Scope: ONLY the web admin dashboard (app/dashboard layout). Nothing on login/signup/join pages, the employee app, supervisor app, kiosk, emails, PDFs or Excel exports. No functions changes.

## Change 2026-12-01 (Emilio): no Appearance tab

The toggle lives in the existing General tab, in a new section at the bottom called "Extras" (ExtrasCard). Extras is for future optional add-ons (not only UI), built as a normal section more toggles can be added to. One toggle for now: "Holiday UI" with a one-line helper text. It uses General's save, unsaved dot and the settings search. Spec item 1 and decision 6 ("Settings permission changes the toggle") are unchanged. Steps 3, 4 and 5 run back to back, a commit after each (no push), stopping when the decorations are ready to look at on localhost.

## Done on dev

- 2026-12-02 (UTC): Remote Config published on orbitworks-dev-ew, template version 1: seasonal_enabled=true (BOOLEAN), seasonal_theme="christmas" (STRING), via the REST API. The only Firebase change before step 6.

## Build steps

1. Theme types, registry (date windows) and show/hide decision, with tests. Nothing visible.
2. holidayUiEnabled: zod validator, rules bool check + rules tests (emulator only, no deploy), CompanySettings field + default.
3. Settings -> General -> Extras section (no Appearance tab): card, Holiday UI toggle, General's save, unsaved dot, search entry.
4. Remote Config client + useSeasonalTheme hook, with tests. Publish the 2 values on dev once.
5. Christmas decorations A + B, mounted in the dashboard layout. Localhost review before the commit.
6. Final check: mobile, collapsed sidebar, no logo, past-due banner, reduced motion, print, toggle OFF, failed fetch; tsc, lint, all tests; dev rules deploy; prod checklist.

## Holiday preview (localhost only, added 2026-12-02)

On `npm run dev` only, a dashboard URL with `?holiday=<id>&date=YYYY-MM-DD` fakes the theme and today's date in place of Remote Config (no date = today). The Holiday UI toggle still applies (OFF = nothing). A date outside the holiday's window shows nothing. A small amber tag in the bottom-left corner reads "Preview: <holiday> on <date>", plus "- not shown (...)" with the reason when nothing shows. The preview stays until a full page reload without the parameters.

Code: lib/seasonal/preview.ts, lib/hooks/useSeasonalTheme.ts, components/seasonal/SeasonalPreviewTag.tsx. Every use sits behind `process.env.NODE_ENV === "development"`, a build-time constant, so production builds drop it.

Proof:
- test/seasonalPreview.test.mjs: any NODE_ENV other than development = no preview; the source guards are in place.
- Production build output (npm run build, 2026-12-02, BUILD_ID MrZ4nio3xHm7zahugBMzU): 0 runnable files (static + server, .map source maps excluded) contain "Preview: ", "outside its dates", "no such holiday", "Holiday UI is off", "parseSeasonalPreview", "seasonalPreview" or "holiday=". The lights ARE there ("Turn holiday lights off" in 2 files), so the check really looks at the dashboard code. Re-check before prod with:
  `grep -rlF --exclude=*.map "Preview: " .next/static .next/server` (expect no output). Only the Tailwind CSS for the tag's amber colors stays, as plain unused CSS.

## Holiday date windows (for review; NOT in the registry)

Only Christmas is built. The windows below live in lib/seasonal/plannedWindows.ts (not lib/seasonal/themes.ts), so nothing else can show. When a theme gets built, its registry entry uses its planned window, and test/holidayWindows.test.mjs already checks every window, every year 2027-2035 (lengths), the exact 2027 dates, Easter + Thanksgiving per year, and that a built theme matches its planned window. Moving holidays: Easter + Thanksgiving are calculated per year (lib/seasonal/holidayDates.ts); Lunar New Year comes from a fixed date table for 2027-2035 (a year missing from the table = no window that year, never an error). Windows are inclusive, in the browser's local date.

| Proposed id | Holiday | Length | Rule | 2027 | 2028 |
|---|---|---|---|---|---|
| new-year | New Year's | 3d | Dec 31 - Jan 2 (eve, day, day after) | 2027-12-31 to 2028-01-02 | 2028-12-31 to 2029-01-02 |
| lunar-new-year | Lunar New Year | 3d | days 1-3 of the new year, from a date table (2027-2035) | 2027-02-06 to 2027-02-08 | 2028-01-26 to 2028-01-28 |
| valentines | Valentine's Day | 3d | Feb 13-15 | 2027-02-13 to 2027-02-15 | 2028-02-13 to 2028-02-15 |
| st-patricks | St. Patrick's Day | 3d | Mar 16-18 | 2027-03-16 to 2027-03-18 | 2028-03-16 to 2028-03-18 |
| easter | Easter weekend | 3d | Good Friday - Easter Sunday, calculated per year | 2027-03-26 to 2027-03-28 | 2028-04-14 to 2028-04-16 |
| cinco-de-mayo | Cinco de Mayo | 1d | May 5 | 2027-05-05 to 2027-05-05 | 2028-05-05 to 2028-05-05 |
| independence-day | Independence Day | 3d | Jul 3-5 | 2027-07-03 to 2027-07-05 | 2028-07-03 to 2028-07-05 |
| halloween | Halloween | 3d | Oct 29-31 (ends before Dia de los Muertos) | 2027-10-29 to 2027-10-31 | 2028-10-29 to 2028-10-31 |
| dia-de-los-muertos | Dia de los Muertos | 2d | Nov 1-2 | 2027-11-01 to 2027-11-02 | 2028-11-01 to 2028-11-02 |
| thanksgiving | Thanksgiving | 3d | Thu - Sat, 4th Thursday of Nov, calculated per year | 2027-11-25 to 2027-11-27 | 2028-11-23 to 2028-11-25 |
| christmas | Christmas (BUILT) | Dec 1-26 | Dec 1-26 | 2027-12-01 to 2027-12-26 | 2028-12-01 to 2028-12-26 |

Decided (Emilio, 2026-12-02): Diwali removed completely; Easter weekend = Good Friday to Easter Sunday; Halloween = Oct 29-31 (ends before Dia de los Muertos, Nov 1-2).
- Lunar New Year = the first 3 days.
- Lunar New Year table (day 1): 2027-02-06, 2028-01-26, 2029-02-13, 2030-02-03, 2031-01-23, 2032-02-11, 2033-01-31, 2034-02-19, 2035-02-08. CHECKED against multiple calendar sources (Emilio, 2026-12-01); the code matched, nothing changed.
- Windows may overlap in the future; that's fine: Remote Config names one theme at a time.
- The ids are proposals; they become the Remote Config seasonal_theme values.

## Animations upgrade (Emilio, 2026-12-02)

New rules (replace "CSS only, no timers"): ONE shared effects engine for all holidays (lib/seasonal/effects/engine.ts, the only frame loop) with one scheduler (scheduler.ts): random timing; stops completely while the tab is hidden; not mounted at all with prefers-reduced-motion (static strip only) or while the strip is switched off; loaded lazily (components/seasonal/HolidayEffects.tsx via next/dynamic, each holiday's effects in its own chunk, lib/seasonal/effects/registry.ts). Everything ignores clicks (canvases are pointer-events none) except the strip button; hidden in print and from screen readers.
- Normal effects: subtle, always on, in the banner (falling things may go ~100px into the page and fade there).
- Special effects: one at a time, every 20-40 s at random (counted while nothing special runs and the tab is visible), each 2-5 s.
- Christmas has no canvas effects (unchanged).
- Localhost preview: add &fx=now to a preview URL = first special right away, then every special in turn with a 1.5 s gap.

Fireworks: adapted from animate-ui's FireworksBackground (lib/seasonal/effects/fireworks.ts). License: MIT + Commons Clause, Copyright (c) 2025 Elliot Sutton - use, modify and ship it as part of an application allowed (commercial too); NOT allowed: selling or redistributing the component itself in its original form. Notice kept in the file header and lib/seasonal/effects/fireworks.LICENSE.md (em dash written as "-" for ASCII only).

Checked 2026-12-02 on localhost (Chrome, 180 Hz screen, New Year's with &fx=now so specials ran back to back): 10 s of frames = 1801 frames, median 5.6 ms, worst 6.1 ms, 0 frames over 1.5x the median (no dropped frames). Hidden tab (visibilitychange): 0 engine frames in 5 s, back to full rate when visible. Lunar lanterns: canvas pointer-events none, clicks reach the page under them.

## seasonal_theme = "auto" (Emilio, 2026-12-02)

"auto" = the code shows the holiday whose date window has today (none = nothing). seasonal_enabled = false still turns everything off; a holiday id still forces that holiday (still only inside its window). Overlap rule: first match in registry order (lib/seasonal/themes.ts). The only overlap 2026-2035 is Lunar New Year / Valentine's Day (2029 Feb 13-15, 2032 Feb 13): Valentine's is listed first, so it wins shared days. Tests: test/seasonalAuto.test.mjs. Preview: ?holiday=auto&date=YYYY-MM-DD.
The value we publish on dev and prod from now on: seasonal_enabled = true, seasonal_theme = "auto". (Dev Remote Config still holds "christmas" from step 4 - switch it to "auto" at the dev deploy; nothing published in this step.)

## How to control holidays

1. Remote Config (Firebase console > Remote Config, separately in orbitworks-dev-ew and orbitworks-7ef59) - global, for every company:
   - seasonal_enabled: true / false. false = no decorations anywhere.
   - seasonal_theme: "auto" (normal: today's holiday from the calendar) or one id to force a holiday: christmas, new-year, valentines, lunar-new-year, st-patricks, easter, cinco-de-mayo, independence-day, halloween, dia-de-los-muertos, thanksgiving. Anything else or empty = nothing.
2. Company toggle: Settings > General > Extras > Holiday UI (needs the Settings permission). Default OFF. Applies to everyone in that company's dashboard, right away.
3. Each user: clicking the decoration strip turns it off/on in that browser (one setting for all holidays; off also stops all animations). With the OS "reduce motion" setting, the strip stays static and no animations load.
4. Calendar backup: a holiday only ever shows inside its date window (table above), whatever Remote Config says. Lunar New Year dates are in a table up to 2035 - extend it before then.
5. Delay: a browser re-checks Remote Config about every hour while the dashboard is open (results cached 1 hour), so a change reaches everyone within about 1 hour (up to ~2 hours for a tab left open the whole time; a reload after an hour always picks it up). The company toggle and the strip click are instant.
6. Testing on localhost only: ?holiday=<id or auto>&date=YYYY-MM-DD (+ &fx=now for the special effects); never in production builds.

## Status 2026-12-02: Holiday UI done on DEV (orbitworks-dev-ew)

Code: holiday-ui merged into scheduling-v1 (46e5fba); main merged in twice (4acc35f = invite sign-up name 9fb863b, fe7bc54 = test fix cddd1bf). Nothing pushed.
Checks on scheduling-v1: functions build, type check, web build + prod-build dead-code check (no preview code), web tests 448/448, rules + invite tests 328/328.
Dev vs prod compared read-only: only expected differences (Scheduling V1: checkShiftNoShows, onShiftWritten, one shifts index; Holiday UI: rules check, Remote Config) plus the prod items listed below.
On dev:
- Firestore rules (incl. validCompanyHolidayUi) + indexes deployed; all 91 functions deployed (2 scheduled ones needed a second deploy after a Cloud Scheduler HTTP 400 - fine on the retry).
- App Hosting backend runtime set to nodejs22 (was "nodejs"), same as prod.
- Remote Config version 2: seasonal_enabled = true, seasonal_theme = "auto".
- Dev website deployed: rollout build-2026-12-02-001 SUCCEEDED.
- Holiday UI stays OFF for every company until someone turns it on (Settings > General > Extras); the schedule test week is not affected.
Open on dev: Emilio signs in as a dev test admin, turns Holiday UI ON for Crescent Krewe and checks the Christmas lights (auto, Dec 1-26).

## Prod checklist (only after "go prod")

1. Order: Holiday UI ships with/after Scheduling V1 (it sits on scheduling-v1); follow the Scheduling V1 prod runbook first.
2. Push main's test fix cddd1bf (main is 1 ahead of origin) before merging scheduling-v1 into main.
3. Prod build dead-code check before release: npm run build, then grep -rlF --exclude=*.map for "Preview: ", "outside its dates", "__holidayFxFrames", 'get("fx")' in .next/static + .next/server - expect no output.
4. Deploy Firestore rules to prod (adds validCompanyHolidayUi; rules only type-check the field, saving works without it but deploy anyway).
5. Remote Config on prod (currently empty): check the template first, then publish seasonal_enabled = true, seasonal_theme = "auto" (Firebase console or the REST PUT with the template's etag).
6. Remote Config API + browser key on prod: confirm firebaseremoteconfig + firebaseinstallations APIs are enabled and allowed for the prod browser API key (both were fine on dev; never checked on prod).
7. Confirm the prod App Hosting runtime is still nodejs22 (dev now matches it).
8. Prod KIOSK_ENABLED: 69 prod functions still carry the old false (none of them read it; every function that does read it is true). The next full prod functions deploy fixes the label - no separate action.
9. Remove the unused ANTHROPIC_API_KEY secret on prod (nothing uses it since the chatbot was removed) - only after checking apphosting.yaml and the live backend don't reference it (see the 11/26 outage note: never delete a secret a live build still uses).
10. After release: Holiday UI stays OFF for every company until they turn it on; owner smoke check = turn it on for a test company, see today's holiday (or nothing outside the windows).
