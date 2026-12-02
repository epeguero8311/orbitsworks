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
   New Year's 3d, Lunar New Year 3d, Valentine's 3d, St. Patrick's 3d, Easter weekend, Cinco de Mayo 1d, Independence Day 3d, Halloween 3d, Dia de los Muertos 2d, Diwali 3d, Thanksgiving 3d, Christmas Dec 1-26. Moving holidays get calculated each year.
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
