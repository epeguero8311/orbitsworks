# Scheduling V1 - test checklist (dev)

**Site:** https://orbitsworks-backend--orbitworks-dev-ew.us-central1.hosted.app
**Company:** Crescent Krewe (dev). Never prod.
**PHONE** = needs the dev employee app, supervisor app or kiosk tablet. Everything else is the website.
"Approve Hours" is **Approvals** in the sidebar. "Export" is **Export Settings**. Late after is the same value as **Grace period** in Settings > General.
Times are the company time zone (Central) unless a line says otherwise.

## 0. Before you start

Note the current values first, so you can put them back at the end (section 12).

- [ ] Settings > General: Grace period (Late after) = ____ . Settings > Scheduling: No clock-in after ____ , Day view opens at ____ , Min rest ____ , Max hours ____ . Settings > Export: Overtime on/off ____ , weekly overtime after ____ , week starts on ____ .
- [ ] Settings > Alerts: the three "scheduled shift" toggles are OFF, and left early = 15. (Expected: nobody turned them on.)
- [ ] Accounts: owner, a Full access admin, an admin with only Scheduling, an admin with Scheduling + limited to 1 site, an admin with no Scheduling, a legacy admin (if you have one), a "no access yet" admin.
- [ ] Pick 2 test people with different job titles (called **A** and **B** below), and 2 job sites (**S1**, **S2**). Write them down: ____________
- [ ] Use a future week for schedule tests and today for punch tests.

## 1. Permission (owner + each admin)

- [ ] Owner: Schedule is in the sidebar right after Approvals; Add shift works.
- [ ] Full access admin: same.
- [ ] Admin with only Scheduling: can add / edit / delete, copy last week, open the gear.
- [ ] Admin without Scheduling: sees the schedule, no Add shift, no "+" on hover, chips don't open an edit form, no Copy last week, no gear. PDF download works.
- [ ] Site-limited admin with Scheduling: sees every shift; can add one at a site that isn't theirs (Scheduling isn't site-scoped).
- [ ] Site-limited admin: shifts at other sites are neutral gray, "Status not shown (other site)"; worked hours show "-".
- [ ] Site-limited admin WITHOUT Scheduling: read-only as above.
- [ ] Legacy admin (never edited in Permissions): read-only. Owner opens Permissions and turns Scheduling on -> after a reload / new sign-in they can edit.
- [ ] No-access admin: no Schedule link.
- [ ] Take Scheduling away from an admin while their page is open with the Add shift form filled in, then save -> refused by the server (an error, no new shift), not only hidden.

## 2. Add / edit / delete

- [ ] Add shift for A: employee, site, date, start, end, break -> chip in the right cell, hours in the row header go up.
- [ ] Click an empty cell -> the form has that person, that day and their usual times.
- [ ] Pick another job -> "This changes their pay to the {Job} rate ($X/h) for this shift."; the chip says "as {Job}".
- [ ] Person with no title -> "Custom rate ($X/h)".
- [ ] Overnight (10 PM - 6 AM) -> "ends next day", hours count on the start day.
- [ ] Split shift: two shifts the same day -> both chips, no "short rest" warning.
- [ ] "+" on hover adds another shift in a cell that already has one.
- [ ] Repeat Mon / Wed / Fri for 2 weeks -> 6 shifts, only on or after the date.
- [ ] Edit one repeated shift, "Just this shift" -> only that one changes. "This and following" -> that one and the later ones, each keeps its date.
- [ ] Delete "Just this" and "This and following".
- [ ] Each warning appears and "Save anyway" still saves: inactive employee, not assigned to this site, ends next day, very long (over 16 h), starts in the past, double-booked same site, at another site at the same time, short rest (different days), over max hours in a day, over weekly overtime.

## 3. Week view

- [ ] Groups by job title A-Z, "Other" last.
- [ ] Filters: Job site, Role, "Only people with shifts"; "Filters (N)" counts them; "Job site: {name}" chip removes it; Clear filters clears all.
- [ ] With a Job site filter: shifts at other sites stay in the row, faded. Clicking an empty cell prefills that site.
- [ ] Search by name. Click a person -> show only them; click again / clear -> everyone.
- [ ] Hide the employee column -> the chips show the name.
- [ ] Row header: worked / scheduled hours, OT tag over the weekly limit, (!) warning tag, Inactive tag.
- [ ] Settings > Export > week starts Sunday, then Monday -> the week columns follow.
- [ ] Prev / Today / next. Day header click -> Day view.

## 4. Day view

- [ ] Opens at "Day view opens at"; one column per person working that day; red "now" line on today.
- [ ] Click a spot -> form with that time (snapped to 15 min) and the person's usual length.
- [ ] Overnight shift: "(ends next day)" on the first day, "(cont.)" on the next; people only from last night are last, "from last night".
- [ ] Delete a person's last shift there -> the empty column stays so you can add again.
- [ ] Empty day -> "No one scheduled on {day}."; with filters hiding people -> "No one matches these filters."

## 5. Copy last week

- [ ] Asks "Copy N shifts from last week? M skipped (X already there, Y inactive, Z in the past)." Cancel writes nothing.
- [ ] Confirm copies; running it again -> "Nothing new to copy from last week."
- [ ] With a Job site filter: only that site's shifts are copied.
- [ ] (Optional) a week with over 500 shifts copies in batches.

## 6. Colors, hours, Issues

- [ ] Colors popover: green scheduled, blue working now, orange late, red no clock-in, gray done, dashed = worked, no shift. The "No clock-in" minutes follow the setting.
- [ ] **PHONE** A shift that started 2+ min ago with Late after = 0: clock A in -> orange "Late N min", pulsing dot while working; after clock-out still orange.
- [ ] **PHONE** Clock in on time -> blue; clock out -> gray.
- [ ] A shift with no clock-in past "No clock-in after" -> red. Change the setting to a longer time -> back to green. Put it back.
- [ ] **PHONE** Clock in someone with no shift -> dashed chip "Worked, no shift"; clicking it adds a shift.
- [ ] **PHONE** One session across two back-to-back shifts -> both count as worked, the second one is not red.
- [ ] Worked hours in the row go up while someone is clocked in and match Approve Hours after clock-out.
- [ ] Issues: each kind appears (double-booked, short rest, over max hours, late, no clock-in, overtime, inactive, two locations, worked no shift); the badge leaves out "Worked, no shift" and "At two locations"; clicking an item jumps to it.

## 7. Settings and PDFs

- [ ] Schedule "..." > Schedule settings and Settings > Scheduling show the same 6 values; a change in one shows in the other.
- [ ] Bad values are refused with a message (No clock-in after 0 or 241, half-hour rule, letters).
- [ ] Admin with Scheduling but not Settings: Late after and Overtime after are greyed, "Needs Settings permission"; the other 4 save.
- [ ] Late after longer than No clock-in after -> soft note, save allowed.
- [ ] Location PDF: right location, people, "as {Job}", overnight, totals per day and week, accents readable; a week with nobody -> Download disabled.
- [ ] Employee PDF: every location, Off days, total. Title line only if they have one.

## 8. Punch -> job (the pay part)

Set up: A's shift today at S1 with another job than A's main job; B has no shift.

- [ ] **PHONE** A punches on the dev employee app -> Approve Hours shows the shift's job (not the main job); pending.
- [ ] **PHONE** Same with the kiosk, and with the supervisor app (PIN).
- [ ] **PHONE** Airplane mode: clock in, clock out, then reconnect -> matched by the time it happened, job as above.
- [ ] **PHONE** B punches with no shift -> main job, exactly as before.
- [ ] **PHONE** Two overlapping shifts at S1 and S2 -> the shift at the site of the punch.
- [ ] Clock in 60 min early -> matches; 61+ min early -> no match.
- [ ] Change the shift's job while pending -> the row's job follows. Approve it, then change the shift's job -> the approved row does NOT change.
- [ ] Move or delete the shift while pending -> back to the main job.
- [ ] Adjust time / change employee / change job site on a pending row -> re-matched.
- [ ] Manual timestamp, temp link, auto clock-out -> clock-in gets the shift's job like any other.
- [ ] Approve with another job picked by hand -> that job is kept.

## 9. Existing features (regression)

- [ ] **Approve Hours:** approve, unapprove, bulk approve; Job column and filter; approved rows locked; approval history (i); tips; late / early review flags as before.
- [ ] **Reports, Overtime ON:** screen, Excel, CSV, Payroll CSV, site picker, Site Costs. Totals agree with Approve Hours.
- [ ] **Reports, Overtime OFF:** the same. A day worked under one other job pays that job's rate in the Payroll CSV (W9 - this is the one pay change).
- [ ] A day with no job, or 2 different jobs, pays as before.
- [ ] **Employees:** table, filters, add / edit / deactivate, roster export, employee history Excel.
- [ ] **Permissions modal:** presets, Scheduling on / off, sites, owner-only parts; saving doesn't change other boxes.
- [ ] **Settings:** change one value on every tab, dirty dots, Save all, reload -> all kept, nothing else changed. Logo stays.
- [ ] **Overview, Time Tracking, Analytics, Invites, Devices, Billing** open with no error; Clock In / Out from the website works.
- [ ] **Overview alerts** (old ones): Late clock-in / Early clock-out still fire for a punch with no shift when their toggles are on.
- [ ] **PHONE** Employee app: sign in, clock in / break / out, history, alerts, offline punch syncs.
- [ ] **PHONE** Supervisor app: PIN clock in / out, break, job site pick, override, Alerts tab, push arrives.
- [ ] **PHONE** Kiosk tablet: PIN clock in / out, face photo, create account (if on).
- [ ] **PHONE** Face check, geofence badge, wrong-site flag on a normal punch.

## 10. Shift alerts (Step 10)

Start: all three toggles OFF, the old Late / Early toggles as they are.

- [ ] Toggles OFF: a late punch on a shift, a missed shift and an early clock-out -> no shift alert anywhere.
- [ ] Settings > Alerts: search "shift" finds the three; minutes 0-240 only (241, 1.5 refused); Save, reload -> kept.
- [ ] **PHONE** Late ON, Late after 0: A clocks in 2+ min after the start -> Overview "A - Late for Shift, Clocked in N min late for the ... shift"; supervisor app Alerts tab shows it (name, text, site, time look normal) and a push arrives starting with A's name.
- [ ] **PHONE** In the supervisor app the new alert shows under All and Unread, Mark Seen works, tapping the push opens the Alerts tab. It has no entry of its own in the filter list (expected until the next app release).
- [ ] **PHONE** On time, or within Late after -> no alert.
- [ ] **PHONE** Late ON and the old "Late clock-in alert" ON: one punch on a shift -> only ONE alert (the shift one). A punch with no shift -> only the old one.
- [ ] **PHONE** Clock out for lunch, back in on the same shift -> no second late alert.
- [ ] No-show ON: a shift with nobody clocked in -> alert within about 5 min after "No clock-in after" (default 15). Nobody inactive. It doesn't come twice.
- [ ] **PHONE** After a no-show, the person clocks in late -> late alert too; the no-show stays.
- [ ] **PHONE** One session across two back-to-back shifts -> no no-show for the second.
- [ ] Turn No-show on an hour after a shift started -> no alert for that old shift.
- [ ] **PHONE** Left early ON, 15: clock out 16+ min before the end -> alert + push; 15 min or less -> none.
- [ ] Auto clock-out (set it low) -> its own alert, no "Left shift early".
- [ ] Edit the shift's times after an alert -> no second alert.
- [ ] Ignore an alert on Overview -> it goes away and stays away.

## 11. Anything odd

- [ ] No red errors in the browser console on Schedule, Approve Hours, Reports, Settings.
- [ ] Notes: ____________________________________________

## 12. Put it back

- [ ] Delete the test shifts you added (Week view), and the test punches or leave them pending and note them.
- [ ] Settings back to the values from section 0; shift alert toggles OFF; admins' Scheduling back as they were.

## Automated run, Dec 1 2026 (dev, Crescent Krewe)

Owner in the browser; admins A-D in the browser and through the client SDK (78 access checks). All test data deleted, settings back to the snapshot.

| Area | Result |
|---|---|
| Permissions A-D (menu, schedule, gear, Settings, other sites, server refusals) | PASS |
| Add, different job, split, overnight, repeat, this and following, just this | PASS, 1 UI bug (below) |
| Week, Day, filters, search, Issues, colors, Copy last week (twice) | PASS |
| PDFs (location, employee) | PASS |
| Punch -> job: 60 min early yes, 61 no, two sites, no shift, pending edit / move follows, approved frozen, picked job kept, unapprove | PASS |
| Reports, Overtime ON and OFF, payroll CSV | PASS |
| Shift alerts: late, no-show, left early once each; late after no-show; none without a shift, on time, back-to-back or split; edit doesn't repeat; Ignore | PASS |
| Settings: 241 refused, search, saved values | PASS, 1 bug (below) |
| Cleanup counts | PASS |

Failures (logged, not fixed):
1. **Settings / Crew Access tabs stuck** when the page is opened or refreshed with `?tab=...` in the link. Opening the page without it works. Crew Access has the same bug and its tab code isn't in this branch. Waiting for Emilio's check on prod.
2. **Repeat days:** changing the date in Add shift adds the new weekday but keeps the old one, so Mon 21 preselected Mon + Tue (`ShiftModal.tsx` line 322). "N shifts will be added" shows it before saving.

Question: a clock-in 61 min early doesn't get the shift's job, but the Schedule shows that shift as done (the session covers it).

Not tested live: real phones, supervisor app, kiosk, push, offline, punches from the apps, auto clock-out, the old and new alerts ON together, alerts with the toggles OFF, Late / No-show minutes other than 5 / 15, legacy / no-access / Full access admins, losing access with the form open, adjust time / employee / site on a pending row, every warning text, Excel exports, Site Costs, roster, 500+ shift copy, Permissions presets.
