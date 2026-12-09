# Local-first / SQLite audit - orbitworks-app

Date: 2026-12-03. Read-only audit of `main` at `f2e52dc` (what is live). Nothing was edited, installed, built or deployed.
All paths are relative to `orbitworks-app/` unless they start with `orbitworks-web/`.

> **Two corrections to the brief, up front**
> 1. The app is on **Expo SDK 57**, not 54 (`package.json`: `"expo": "~57.0.27"`).
> 2. **SQLite is already the app's main local store.** `expo-sqlite ~57.0.4` is installed and used by 3 database files. Every clock-in/out, break, kiosk punch, employee create and employee edit is **already saved to SQLite first**, and the green confirmation **already does not wait** for Firestore or Cloud Functions in any of the 3 clock modes.
>
> So this is not a "move to SQLite" project. The slow spots that are left are elsewhere: a GPS wait in the supervisor camera, the Create/Edit Employee screens, and cold-start data that is cached only in memory or AsyncStorage. Details below.

---

## PART 1 - Local storage used today

### 1.1 Packages (package.json)

| Package | Installed? | Used for |
|---|---|---|
| `expo-sqlite` ~57.0.4 | **Yes** | All write queues + PIN/site caches (3 DB files) |
| `@react-native-async-storage/async-storage` 2.2.0 | Yes | Firebase Auth session, home-screen caches, small flags |
| `expo-secure-store` ~57.0.4 | Yes | PINs, PIN verifiers, PIN locks, kiosk PIN table, device id |
| `expo-file-system` ~57.0.7 (`/legacy` API) | Yes | Photo files waiting to upload |
| `react-native-mmkv` | **No** | - |
| Firestore offline persistence | **No.** `lib/firebase.js:137` calls plain `getFirestore(app)`, so Firestore keeps data **in memory only**. After an app restart it has nothing. Comments in `lib/hooks/useHomeSnapshot.js:5-7` and `lib/employeeHomeCache.js:5-8` say the same. |

### 1.2 SQLite: yes, 3 separate database files

**Are we using SQLite today? YES.** Proof: `lib/db.js:39` `SQLite.openDatabaseAsync("orbitworks.db")`, `lib/punchQueueDb.js:59` `openDatabaseAsync("employee_punches.db")`, `lib/kioskQueue.js:32` `openDatabaseAsync("kiosk_punches.db")`.

All 3 use `PRAGMA journal_mode = WAL; busy_timeout = 5000` plus a JS write queue (`runExclusive` in `lib/db.js:29`, `runPunchWrite` in `lib/punchQueueDb.js:49`, `runWrite` in `lib/kioskQueue.js:74`). The JS queue was added because Android still threw "database is locked" even with busy_timeout set (`lib/db.js:17-28`).

**A. `orbitworks.db`: supervisor/admin app** (`lib/db.js`)

| Table | What it holds | Key | Written by |
|---|---|---|---|
| `pin_cache` (db.js:52) | Every employee: **unsalted SHA-256 of the PIN**, name, photo, sites, active, **last event type/time/site** (drives in/out decisions) | employeeId | `lib/pinSync.js` (full rebuild from `getPinSyncTable`) |
| `event_queue` (db.js:70 + migrations 216-260) | Every supervisor clock in/out, break, override. Has `syncStatus`, `attempts`, `nextAttemptAt`, `docSentAt`, photo path, location, device | localId | `lib/clockQueue.js` |
| `sync_meta` (db.js:101) | `pinTableLastSync`, `isPro`, `hasLocatedSites` | key | `lib/pinSync.js:210-222` |
| `sites_cache` (db.js:110) | Job sites + geofence (lat/lng/radius) | siteId | `lib/pinSync.js:189` |
| `declined_clock_ins` (db.js:126) | Blocked clock-ins (local only, never synced) | id | `lib/declinedClockIns.js` |
| `employee_queue` (db.js:148) | Create Employee / Kiosk Create account waiting to sync, **plaintext `clientPin` until synced** | localId | `lib/employeeQueue.js` |
| `employee_sync_alerts` (db.js:170) | Local "PIN changed / not created" notices | id | `lib/employeeQueueSync.js` |
| `employee_update_queue` (db.js:189) | Edit Employee (name/photo/PIN/birthday) waiting to sync, plaintext `pin` until synced | localId (+ `updateId` for the server) | `lib/employeeUpdateQueue.js` |

**B. `employee_punches.db`: Employee App** (`lib/punchQueueDb.js`)

| Table | What it holds | Key |
|---|---|---|
| `punch_queue` (:64) | Every employee-app punch: action, `queuedAtMs`, photo path, `photoUploaded`, `status` (waiting/syncing/synced/failed), uptime/expected time/`sessionId`/`lastServerMs` (time rule), location | **requestId = the server's event id** |
| `punch_meta` (:83) | `lastSynced:{company}:{employee}`, `clockAnchor` (server time + uptime) | key |
| `comment_queue` (:88) | Shift comments | requestId = shiftNotes doc id |
| `site_fence` (:104) | Leave-tracking state per shift | clockInEventId |
| `site_exit_queue` (:112) | Left-site / tracking-off events | requestId |
| `removed_report_queue` (:134) | "Employee removed a failed punch" reports to the admin | requestId |

**C. `kiosk_punches.db`: Kiosk iPad** (`lib/kioskQueue.js`)

| Table | What it holds | Key |
|---|---|---|
| `kiosk_queue` (:36) | Every kiosk punch, photo path, location JSON, time-rule fields, comment, status | requestId = event id |
| `kiosk_meta` (:57) | `lastSyncedAtMs` | key |

### 1.3 SecureStore (keychain/keystore)

| Key | What | File |
|---|---|---|
| `punchPin_{requestId}` | Plain PIN for a queued employee-app in/out, kept **until the punch syncs or fails** (`lib/punchQueueLogic.js:233-238`) | `lib/punchQueue.js:20-22` |
| `kioskPin_{requestId}` | Salted PIN proof `{salt,hash}` for a queued kiosk punch (never the PIN) | `lib/kioskQueue.js:22` |
| `pinVerifier.{company}.{employee}` | Salted hash of the employee's own PIN (from `getMyPinVerifier`) | `lib/pinCheck.js:302` |
| `pinLock.{company}.{employee}` | Employee-app wrong-PIN lock (3 wrong = 60 s) | `lib/pinCheck.js:303` |
| saved PIN (Settings tab) | Employee's own PIN for display | `lib/savedPinStore.js` via `lib/pinCheck.js:353` |
| `kioskTable.{uid}.n` / `.{i}` | Kiosk PIN table (salted hashes), in chunks | `lib/kioskPinStore.js:24-25` |
| `kioskPinLock` | Kiosk wrong-PIN wait (3 wrong = 45 s, tablet-wide) | `lib/kioskLock.js:9` |
| device id | Device Recognition | `lib/deviceId.js`, `lib/pushDeviceId.js` |

All use `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, so they **can't be read while the phone is locked**. That's why the employee queue only syncs with the app in front (`lib/hooks/usePunchQueueSync.js:88-89`).

### 1.4 AsyncStorage

| Key | What | File |
|---|---|---|
| Firebase Auth session | Login survives restart | `lib/firebase.js:132-134` |
| `homeSnapshot:{uid}` | Supervisor Home: employee statuses + sites, name, photo | `lib/hooks/useHomeSnapshot.js:14` |
| `employeeHomeCache:v1:{kind}:{company}:{employee}` | Employee Home: `selfView`, `config`, `recentEvents`, `weekEvents`, `homeSite`, `jobSites`, `shiftComments` | `lib/employeeHomeCache.js:19-23` |
| `orbitworks_device_id`, `orbitworks.deviceName.{company}` | Device id fallback + device name | `lib/deviceId.js:5-10` |
| site-tracking consent + server fence per shift | Leave tracking | `lib/siteTracking.js:185-239` |
| break reminder log, "asked" flags, theme, update-banner dismissed | UI flags | `lib/breakReminderScheduler.js`, `lib/alwaysLocationAsk.js`, `lib/notificationPermission.js:91`, `lib/ThemeContext.js:5`, `lib/hooks/useAppUpdate.js:11` |

**Important:** no queued (unsent) work is in AsyncStorage. It holds only caches and flags. Everything that must not be lost is in SQLite + SecureStore + files.

### 1.5 Files (expo-file-system)

| Folder | What |
|---|---|
| `documentDirectory/clockPhotos/` | Supervisor clock photos waiting to upload (`lib/clockQueue.js:78-84`) |
| `documentDirectory/punch-queue/{requestId}.jpg` | Employee-app punch photos (`lib/punchQueue.js:17,71-77`) |
| `documentDirectory/kiosk-queue/{requestId}.jpg` | Kiosk punch photos (`lib/kioskQueue.js:20,129-135`) |
| employee reference photos | Create/Edit Employee (`lib/employeeQueue.js:46-50`) |

---

## PART 2 - Every "green light" flow, step by step

Legend: **L** = LOCAL, **N** = NETWORK. **Waits?** = does the green confirmation wait for this step.
Times are **estimates from the code's timeouts and from normal device speeds, not measurements.** The dev build logs real numbers (`lib/punchTimings.js`, `[sync-timing]` logs) if you want measured values.

### a. Supervisor app clock in / out

`PinEntryScreen` -> `ClockCameraScreen` -> `ClockConfirm`

| # | Step | L/N | Waits? | Proof |
|---|---|---|---|---|
| 1 | Screen focus fires `syncPinTable()` in the background | N | No (fire-and-forget) | `screens/supervisor/PinEntryScreen.js:42-46` |
| 2 | 4th digit: lockout check (5 tries / 60 s, **memory only**) | L | Yes, ~0 ms | `lib/clockLogic.js:11`, `lib/pinLockout.js` |
| 3 | SHA-256 of PIN, look it up in `pin_cache` | L | Yes, ~10-50 ms | `lib/pinSync.js:248-256` |
| 4 | Camera screen: read local status (in/out/break) from `pin_cache` + `event_queue` | L | - | `ClockCameraScreen.js:61-78`, `lib/clockStatusLocal.js:21` |
| 5 | If "Ask for job site each time" + clock-in: site picker (from `sites_cache`) | L | user tap | `ClockCameraScreen.js:70-71,98-123` |
| 6 | Shutter: `takePictureAsync` **in parallel with** GPS fix (Pro only) | L (GPS = device) | **Yes, both** | `ClockCameraScreen.js:136-139` |
| 6a | ↳ GPS: `getCurrentPositionAsync`, **up to 6 s**. If permission isn't granted it asks first, **up to 6 s more** | L | **Yes, up to 6-12 s on Pro** | `lib/location.js:7,32-42` |
| 7 | Site auto-detect against `sites_cache` (Pro) | L | Yes, ~ms | `ClockCameraScreen.js:156,188` |
| 8 | Copy photo to `clockPhotos/`, insert `event_queue` row(s) (auto breakEnd first if on break) | L | Yes, ~50-150 ms | `lib/clockQueue.js:114-160` |
| 9 | `drainQueue()`: upload doc, then photo | N | **No** (fire-and-forget) | `ClockCameraScreen.js:225` |
| 10 | `navigation.replace("ClockConfirm")` = green screen | L | - | `ClockCameraScreen.js:233` |

- **Core plan:** ~0.5-1.5 s from shutter to green (camera capture is most of it).
- **Pro plan:** the same, **plus whatever the GPS takes, up to 6 s** (12 s if a permission prompt hangs). Indoors or on a cold GPS, the 6 s ceiling is realistic.
- **What the user sees:** a spinner inside the shutter button; back and Comment buttons are disabled (`ClockCameraScreen.js:270-293`).

### b. Employee app clock in / out

`ClockPunchScreen` + `lib/hooks/useClockPunch.js`

| # | Step | L/N | Waits? | Proof |
|---|---|---|---|---|
| 1 | Screen opens: GPS lookup **starts now**, in the background, no prompt | L | No | `useClockPunch.js:49`, `lib/punchLocation.js:12` |
| 2 | Saved lock read (SecureStore) | L | - | `useClockPunch.js:56-64` |
| 3 | 4th digit: `checkPinOnPhone` -> lock check -> hash vs saved verifier | L | Yes, ~20-80 ms | `lib/pinCheck.js:407`, `lib/pinVerifier.js:151-180` |
| 3a | ↳ Only if the saved verifier doesn't match or doesn't exist: NetInfo check + `getMyPinVerifier` | N | **Yes, max 3 s total**, then "unknown" (camera opens, server checks later) | `lib/pinVerifier.js:22,156-172` |
| 4 | Camera -> photo -> "Use photo" | L | user | |
| 5 | `punchClockFields()` (uptime + anchor from `punch_meta`) | L | Yes, ~10 ms | `lib/clockAnchor.js:151` |
| 6 | Copy photo, PIN -> SecureStore, row -> `punch_queue`, **in parallel with** `isOnline()` | L (NetInfo is a local query) | Yes, ~50-200 ms | `useClockPunch.js:97-112`, `lib/punchQueue.js:83-115` |
| 7 | Green overlay (`setResult`); says "Will sync when online" if offline, weak signal, or PIN unchecked | L | - | `useClockPunch.js:114-117` |
| 8 | `kickPunchSync()` -> photo upload -> `employeeClockPunch` callable | N | **No** | `lib/punchQueue.js:114`, `lib/punchQueueSync.js:288-358` |

- **Normal:** ~100-300 ms from "Use photo" to green. PIN step instant when the verifier matches.
- **Worst case:** the PIN step waits up to **3 s** (wrong-looking PIN with signal, or no verifier saved yet). The pad shows "checking".
- GPS never delays this flow: `fix.take()` uses whatever is ready.

### c. Kiosk clock in / out

`KioskHomeScreen` -> `KioskActionScreen` -> `KioskCameraScreen` -> `KioskDone`

| # | Step | L/N | Waits? | Proof |
|---|---|---|---|---|
| 1 | Home focus: `refreshTable()` (getKioskPinTable) | N | No | `screens/kiosk/KioskHomeScreen.js:48-54` |
| 2 | 4th digit: salted hash, look up in the in-memory table (loaded from SecureStore) | L | Yes, ~10-30 ms | `lib/kioskPinStore.js:143-147` |
| 3 | Build PIN proof `{salt,hash}` | L | Yes, ~ms | `lib/kioskPinStore.js:164-168` |
| 4 | Action screen -> Camera; GPS starts when the camera opens | L | No | `KioskCameraScreen.js:35-37` |
| 5 | "Use": `fix.take()`, `punchClockFields()`, copy photo, proof -> SecureStore, row -> `kiosk_queue` | L | Yes, ~100-300 ms | `lib/hooks/useKiosk.js:381-404`, `lib/kioskQueue.js:145-164` |
| 6 | `sendNow()` -> upload + `kioskPunch` | N | **No** | `useKiosk.js:400` |
| 7 | `navigation.replace("KioskDone")` | L | - | `KioskCameraScreen.js:47` |

~100-300 ms. **Already instant.**

### d. Start / end break (all 3 modes)

| Mode | Flow | Network wait? | Proof |
|---|---|---|---|
| Supervisor | Breaks PIN -> list -> select -> Start/End: `queueBreakEvent` per employee (SQLite only), then `drainQueue` fire-and-forget, haptic | **None.** The list itself needs `useTodayShift` loaded (spinner until then, see g) | `screens/supervisor/BreaksEmployeeListScreen.js:52-86`, `lib/clockQueue.js:168-191` |
| Employee app | Tap -> confirm -> `enqueuePunch` (no PIN, no photo) ∥ `isOnline()` -> green overlay | **None** | `lib/hooks/useBreakPunch.js:44-70` |
| Kiosk | PIN -> Break screen -> `recordPunch` (PIN proof kept) -> stays on screen (start) / back to Home (end) | **None** | `screens/kiosk/KioskBreakScreen.js:44-62` |

All ~50-200 ms.

### e. PIN check

| | Supervisor app | Employee app | Kiosk |
|---|---|---|---|
| Where checked | Phone, `pin_cache` | Phone, own verifier; server again on sync | iPad, kiosk table; server again on sync |
| What's cached | **Every** employee's PIN as **unsalted** SHA-256 (server sends plain PINs: `lib/pinSync.js:132-148`, `orbitworks-web/functions/src/pins.ts:379-392`) | This employee's **salted** hash only | Every active employee's **salted** hash (new salt each pull) |
| Stored in | SQLite (`orbitworks.db`) | SecureStore | SecureStore (chunked) |
| Refreshed | PIN screen focus, foreground, login, reconnect, 20-min timer, after a create/edit syncs | Sign-in, app open, reconnect, after a wrong PIN at sync, within the 3 s check | App open, Home focus, 20 min, foreground, reconnect |
| Wrong-PIN lock | **5 tries per 60 s window, in memory, resets on app restart** (`lib/pinLockout.js:1-9`) | **3 wrong = 60 s**, saved in SecureStore, survives restart (`lib/pinVerifier.js:17-18`) | **3 wrong = 45 s, whole tablet**, saved in SecureStore (`lib/kioskLogic.js:9`, `lib/kioskLock.js`) |
| Server-side | (no server check; Firestore rules only) | Queued punch: no 3-strike lock; own 24 h count, alert on the 1st, block from the 5th (`orbitworks-web/functions/src/employeeClockQueued.ts:46-52`) | Per-kiosk 5 wrong/min (`lib/kioskLock.js:6-7`) |

So the "3 wrong / 45 s / 60 s" rules are: **employee app = 3 wrong / 60 s; kiosk = 3 wrong / 45 s; supervisor = 5 tries / 60 s (memory only).**

### f. Create Employee / Update Employee / Kiosk Create account

**Create Employee and Kiosk Create account** share one screen (`screens/supervisor/CreateEmployeeScreen.js`, `mode: "kiosk"` for the kiosk).

| # | Step | L/N | Waits? | Proof |
|---|---|---|---|---|
| 1 | Name, birthday, reference photo (notice first) | L | user | |
| 2 | **Continue**: `pinForNewEmployee`: if online, call `reserveEmployeePin` (duplicate check + holds a unique PIN 10 min) | **N** | **Yes, up to 10 s** (falls back to a local guess on signal trouble) | `lib/employeeCreateFlow.js:14-38`, `CreateEmployeeScreen.js:70-87` |
| 3 | "Your PIN" modal -> **OK**: copy photo, insert `employee_queue`, add to `pin_cache` | L | Yes, ~100 ms | `lib/employeeQueue.js:66-91` |
| 4 | If NetInfo says connected: **`syncEmployeeQueueItemNow`**: photo upload + `createEmployee` callable | **N** | **Yes, up to 10 s** (`ONLINE_ATTEMPT_TIMEOUT_MS`) | `CreateEmployeeScreen.js:30,105-108` |
| 5 | Alerts if the PIN changed / not created, then go Home | L | - | `CreateEmployeeScreen.js:110-119` |

**Edit/Update Employee** (`screens/supervisor/EditEmployeeScreen.js`): queue locally (`:83`), then if connected **wait up to 10 s** on `syncEmployeeUpdateQueueItemNow` (`:20,96-98`), then go back.

- **Times:** Continue ~1-3 s warm, **5-10 s on a cold Cloud Function**. OK -> back ~2-5 s normally (photo upload + function), **up to 10 s** on weak signal. Edit ~1-4 s, up to 10 s.
- **What the user sees:** a spinner on the button, for up to ~20 s total on Create.
- **These are the slowest user-facing waits in the app today.**

### g. App startup

| What | Source | Cached on the phone? | Blocks the screen? | Proof |
|---|---|---|---|---|
| Who is signed in + role | Firebase Auth (AsyncStorage) + token claims | Yes | Splash waits up to **1.5 s** for claims, then up to **2 s** for the "account still active" check | `lib/AuthContext.js:24-30,296-304`, `App.js:348` |
| Supervisor: employees + who's clocked in | `useTodayShift`: 3 live Firestore listeners (employees, events since yesterday, sites) + **one extra listener per employee with no recent event** | Only as `homeSnapshot` in AsyncStorage | **Yes. Spinner until all answer.** The saved snapshot is shown **only when offline/fromCache**, not when online-but-slow | `lib/hooks/useTodayShift.js:26-111`, `screens/supervisor/DashboardScreen.js:70,88,157` |
| Supervisor: PIN list, sites, isPro (for clocking) | `getPinSyncTable` -> SQLite | **Yes (SQLite)** | No | `lib/pinSync.js` |
| Company settings (`appSettings`, `isPro`) for screens | `useCompanySettings`: `onSnapshot(companies/{id})` | **No, memory only** | Shows **defaults** until it answers | `lib/hooks/useCompanySettings.js:25-52` |
| Employee app Home | Hooks read the AsyncStorage cache first, then live | Yes (AsyncStorage) | No (cache shown at once) | `lib/hooks/useEmployeeSelfView.js:19`, `useMyClockEvents.js:29,64`, etc. |
| Kiosk team | PIN table from SecureStore, then `getKioskPinTable` | Yes | Only on the very first run ("Loading your team...") | `KioskHomeScreen.js:83-91` |

- Supervisor Home online: ~1-3 s spinner on a normal connection. More with many employees who have no event since yesterday (one listener each).
- **Bug found:** `useCompanySettings` isn't cached. On an **offline cold start** it returns its defaults: `isPro: false` and `askJobSiteEachTime: true`. In the supervisor camera that means a Pro company **records no GPS and skips auto site detection**, and the job-site picker is forced (`ClockCameraScreen.js:70,138,156`). Yet `isPro` *is* already saved in `sync_meta` (`lib/pinSync.js:214`) and read by `lib/geofenceCheck.js:81`. Two sources disagree.

---

## PART 3 - Offline queue + sync

### 3.1 How each queue works

**Supervisor (`event_queue`, `lib/queueSync.js`)**
- **One item** = one `event_queue` row (columns in Part 1). `localId` = `${Date.now()}-${random}` (`lib/clockQueue.js:9-11`) = **the Firestore doc id**.
- **When it runs:** login, foreground, any NetInfo change, every 60 s while anything is pending (`lib/hooks/useQueueSync.js:12,37-51`); right after each clock/break/override; pull-to-refresh; Sync Now; Retry (`lib/hooks/useSyncQueue.js:169-185`). `resetStuckSyncs()` runs before each trigger if no drain is running.
- **How:** up to 3 employees in parallel, each employee's rows one at a time, oldest first (`queueSync.js:110-115,861`). **Doc first, photo second.** Step 1 `setDoc(merge)` with `photoPending: true` (event is on the server in about 1 s). Step 2 uploads the photo and merges `photoUrl` (`queueSync.js:317-335,447-583`). Up to 3 photo uploads in parallel.
- **Retries:** backoff 5 s, 15 s, 30 s, 1 min, 2 min, 5 min (`:125`), cleared by login/foreground/netChange/Sync Now. Doc step goes **`dead` after 8 failures**, photo step after 20 (`:107,119`). Dead rows are kept with their photo; Retry on the Sync Queue tab revives them (`:1165`).
- **Fails halfway:** per-step timeouts + a 210 s per-item cap + a 7-min stall detector with an epoch guard, so a dead drain can't overwrite rows (`:52-97,26-38`). Doc sent but photo not = row stays `photoPending` and only the photo is retried.
- Synced rows are deleted 1 h later (`:49`), so the local overlay never flickers back to stale data.
- Rows also get a best-effort backup to `queueBackups/{localId}` (`:272-315`).

**Employee app (`punch_queue`, `lib/punchQueueSync.js`)**
- **One item** = one `punch_queue` row, **requestId = event id**. Plain PIN in SecureStore under `punchPin_{requestId}`.
- **When:** mount (after resetting `syncing` -> `waiting`), every save (kick), network back, foreground, every 30 s; **only while the app is in front** (`lib/hooks/usePunchQueueSync.js:69-113`). Manual: Sync tab and Settings "send now" (`EmployeeSyncScreen.js:60`, `EmployeeSettingsScreen.js:87`).
- **How:** only the signed-in employee's rows, oldest `queuedAtMs` first, one at a time (`punchQueueLogic.js:174-181`). Per row: photo upload (30 s cap), then `employeeClockPunch` (30 s cap). Accepted = `synced` (PIN + photo deleted, row kept 4 days). Signal/timeout = back to `waiting`, stop this run. Refused = `failed`, and **the queue pauses** until the employee taps Remove (`punchQueueSync.js:193-214`). Then comments, site exits and removed-reports drain in the same run.

**Kiosk (`kiosk_queue`, `lib/kioskQueueSync.js`)**
- **When:** start, after each punch, every 30 s, foreground, reconnect (`lib/hooks/useKiosk.js:347-377`).
- **How:** all employees, oldest first, one at a time, max 100 per run. Upload, then `kioskPunch`. Refused = `failed` and **it moves on** (no pause). Signal = `waiting`, stop. A `syncing` row left by a killed app is simply sent again (`kioskQueueSync.js:105-130`). Synced rows are kept 24 h.

**Employee create/update queues** (`lib/employeeQueueSync.js`, `lib/employeeUpdateQueueSync.js`): same shape. `employeeId` / `updateId` are generated on the phone so a retry is idempotent. Photo goes to its final path first, then the callable. A terminal refusal = `rejected` + local alert.

### 3.2 How the Sync tabs read the queue

- **Supervisor Sync Queue tab:** `lib/hooks/useSyncQueue.js` reads `event_queue` + `employee_queue` + `employee_update_queue` straight from SQLite, merges them into one list, and refreshes on the `notifyQueueChange` pub/sub + NetInfo changes. It never polls and never writes, except the human Retry. Synced rows stay visible 3 s (`:55`).
- **Employee Sync tab:** `screens/employee/EmployeeSyncScreen.js` uses `usePunchQueue` / `useCommentQueue`, which read `punch_queue` / `comment_queue` and refresh on `subscribePunchQueue` (`lib/punchQueueEvents.js`).
- **Kiosk:** `useKiosk` keeps `kiosk_queue` rows in state via `subscribeKioskQueue`; Kiosk Settings shows `unsentCount` and `failed`.

### 3.3 The time rule

The rule runs **on the server** (`orbitworks-web/functions/src/employeeClockQueued.ts` + `employeeClock.ts`). It applies to the **employee app and kiosk only**.

- Phone side: each punch saves `uptimeAtMs`, `expectedAtMs` (last server time + uptime since), `sessionId` (app run), `lastServerMs` (`lib/clockAnchor.js:151-162`). At send, `fastWaitMs` returns the wait **only if** it's the same app run, uptime didn't go backwards, the wait is ≤ 2 min, and the wall clock agrees with uptime (`lib/punchQueueLogic.js:137-144`).
- Server side: `FAST_SYNC_MAX_MS = 2 min` (`employeeClockQueued.ts:52`). Fast = event time = **server now - waitMs**, written like an online punch (`employeeClock.ts:519-521,613`). Otherwise = **phone time, capped at server now** (`queuedEventMs`, `employeeClockQueued.ts:83-85`), `queued: true`, `syncedLate` if ≥ 5 min.
- `phoneClockOff` is **not always set** on the slow path. It is set only when the phone clock was proven wrong: fast path, phone time > 2 min from server time; slow path, phone time > 2 min **earlier** than `expectedAtMs` (`employeeClockQueued.ts:61-65`), plus the `lastServerMs` check (`employeeClock.ts:727-737`).
- **The supervisor app does NOT use this rule.** Its events are written with `timestamp = clientTimestamp` = phone time (`lib/queueSync.js:394-396`). A supervisor phone with a wrong clock writes wrong times with no flag.

### 3.4 Risks

| Risk | Today | Verdict |
|---|---|---|
| **Duplicate punches** | All 3 queues use a phone-made id as the server doc id (supervisor `localId` via `setDoc(merge)`, employee/kiosk `requestId`; the server returns the first result on replay, `employeeClock.ts:534-536`). Supervisor permission-denied on retry -> `findLandedDoc` treats it as sent (`queueSync.js:427-445`). | **Well covered.** Minor: supervisor `localId` is time + 8 random chars, not a UUID. Collision is very unlikely but not impossible. |
| **Lost punches** | Employee: a keychain read that returns nothing -> `failed` "noPin" (`punchQueueSync.js:298-302`). App uninstall / "clear data" loses everything unsent on any mode. Supervisor dead rows are never deleted. Logout with unsent rows: owner-scoped rows wait for that login (`lib/queueOwnerLogic.js`, `lib/hooks/useLogoutUnsent.js`). | OK. Uninstall is the main real loss path. |
| **Out-of-order** | Each queue sends per employee, oldest first. Server places queued punches by time (`latePunchPlacement.ts`). Supervisor lanes are per employee too. | OK. Cross-device order (supervisor phone + kiosk for the same person) relies on server placement. Supervisor events are not placed; they use phone time. |
| **Photo uploaded, event not written** | Employee/kiosk: the server's `reject()` deletes the punch's own photo (`employeeClock.ts:527-530`). A timeout after upload keeps `photoUploaded=1` and retries the callable only. | OK. A punch the user *removes* after upload may leave an orphan photo (small). |
| **Event written, photo not** | Supervisor (by design): doc lands with `photoPending: true`. If the photo step dies (20 failures) the event **stays `photoPending` forever on the website** until someone taps Retry. Employee/kiosk: photo missing -> sent with `photoMissing`. | Watch: dead photo steps need a human. |
| **App killed mid-sync** | Supervisor: `resetStuckSyncs` puts `syncing` back to `pending`/`photoPending` (`queueSync.js:1149-1156`). Employee: `cleanupPunchQueue({resetSyncing:true})` on mount. Kiosk: `syncing` is resent. All idempotent. | OK. |
| **iOS keychain locked** | Employee PINs can't be read in the background, so it syncs only in the foreground. | By design. A punch made just before locking the phone waits until the app is opened again. |
| **Stale comments** | `lib/punchQueue.js:11-14` and `:126` still say the PIN is deleted "after 24 h". Since B (2026-11-21) it's kept until sent (`punchQueueLogic.js:233-238`). | Doc-only fix. |

---

## PART 4 - Where SQLite (and local-first) would help: plan only

### 4.1 Slowest spots, ranked (most user-visible first)

| Rank | Spot | Today's wait | SQLite needed? | Fix idea |
|---|---|---|---|---|
| **1** | **Create Employee / Kiosk Create account** | Up to 10 s (`reserveEmployeePin`) + up to 10 s (online create) = **up to ~20 s of spinner** | No (already queued in SQLite) | Don't wait on step 4: go Home after the local save and report the outcome via the Sync tab/alerts (same as clock events). Step 2 (`reserveEmployeePin`) is a **decision for you**: it gives a guaranteed-unique PIN and a duplicate-name check *before* the PIN is shown. Going local-first means the PIN shown may be swapped later (already handled with an alert). |
| **2** | **Supervisor camera on Pro: GPS wait** | Up to **6 s** after the shutter (12 s with a stuck prompt) | No | Start the GPS fix when the camera screen opens and `take()` at the shutter, exactly like the employee app and kiosk already do (`lib/punchLocation.js` `startPunchFix`). |
| **3** | **Supervisor Home / Breaks list on a slow connection** | Spinner until 3+ listeners and every per-employee query answer (~1-3 s, more on weak signal) | Helps | Show the saved snapshot immediately, **always** (not only offline), and swap in live data when it arrives. Persist it in SQLite (`today_status_cache`) instead of one big AsyncStorage JSON. |
| 4 | **Edit / Update Employee** | Up to 10 s | No | Same as #1: queue, then go back right away. |
| 5 | **Company settings not cached** (correctness more than speed) | Defaults until Firestore answers; **offline cold start = isPro false** | Yes, small | `settings_cache` in SQLite, read first by `useCompanySettings`. |
| 6 | Employee-app PIN check without a verifier | Up to 3 s (rare) | No | Already capped; leave it. |

### 4.2 Proposed expo-sqlite additions

Add to **`orbitworks.db`** (supervisor). Keep the 3 files separate; the split is deliberate (`lib/punchQueueDb.js:4-6`) and avoids lock fights. **Do not** rebuild the existing queue tables: `event_queue`, `punch_queue` and `kiosk_queue` already *are* the `pending_punches` the brief asks about.

```sql
-- Company settings as last seen from the server (one row per company)
CREATE TABLE IF NOT EXISTS settings_cache (
  companyId   TEXT PRIMARY KEY,
  json        TEXT NOT NULL,       -- { businessHours, appSettings, attendanceRules }
  planTier    TEXT,
  isPro       INTEGER NOT NULL DEFAULT 0,
  serverAtMs  INTEGER NOT NULL,    -- when the server last confirmed it
  updatedAt   INTEGER NOT NULL
);

-- Supervisor Home: who's in / on break / out, from server data only
CREATE TABLE IF NOT EXISTS today_status_cache (
  companyId     TEXT NOT NULL,
  employeeId    TEXT NOT NULL,
  name          TEXT NOT NULL,
  photoUrl      TEXT,
  status        TEXT NOT NULL,     -- in | break | out
  statusSinceMs INTEGER,
  shiftSiteId   TEXT,
  assignedSiteIds TEXT,            -- JSON array
  active        INTEGER NOT NULL DEFAULT 1,
  serverAtMs    INTEGER NOT NULL,
  PRIMARY KEY (companyId, employeeId)
);
CREATE INDEX IF NOT EXISTS idx_today_status_company_status ON today_status_cache(companyId, status);

-- Local diagnostics: one row per sync attempt (trimmed to the last N days)
CREATE TABLE IF NOT EXISTS sync_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  queue      TEXT NOT NULL,        -- event | employee | employeeUpdate
  itemId     TEXT NOT NULL,
  trigger    TEXT,
  outcome    TEXT NOT NULL,        -- synced | docSent | retry | dead | rejected
  errorCode  TEXT,
  ms         INTEGER,
  atMs       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_log_at ON sync_log(atMs);
```

Recommended indexes on the existing queue tables (they have none today besides the primary keys; cheap and safe):
```sql
CREATE INDEX IF NOT EXISTS idx_event_queue_status ON event_queue(syncStatus, nextAttemptAt);
CREATE INDEX IF NOT EXISTS idx_event_queue_emp    ON event_queue(employeeId, clientTimestamp);
CREATE INDEX IF NOT EXISTS idx_pin_cache_hash     ON pin_cache(hashedPin);
-- employee_punches.db
CREATE INDEX IF NOT EXISTS idx_punch_queue_emp    ON punch_queue(companyId, employeeId, status, queuedAtMs);
-- kiosk_punches.db
CREATE INDEX IF NOT EXISTS idx_kiosk_queue_uid    ON kiosk_queue(kioskUid, status, queuedAtMs);
```

`employees_cache` is **not needed** as a new table: `pin_cache` already is one (`lib/db.js:52-68`). `today_status_cache` adds only the live status.

### 4.3 Moving existing AsyncStorage data without losing anything

- **Nothing queued lives in AsyncStorage**, so no unsent punch is at risk. Queues are already in SQLite and stay where they are.
- For the caches (`homeSnapshot:{uid}`, `employeeHomeCache:v1:*`): on first launch of the new build, **read the old AsyncStorage key, write it into the new SQLite table, and keep the old key** for one release as a fallback. Delete it in the release after. The worst case if this fails is one extra spinner. These caches are refilled from the server anyway.
- New tables are `CREATE TABLE IF NOT EXISTS` and new columns use the existing migration list pattern (`lib/db.js:215-278`, `lib/punchQueueDb.js:155-171`), so a phone with rows still queued from an old build keeps every row. This is exactly how every earlier column was added.
- **Never** drop or rename an existing queue table or column in this work.

### 4.4 Syncing with Firestore

- **Idempotency keys already exist** and should stay the rule: supervisor `localId` = clockEvents doc id; employee/kiosk `requestId` = event id (server replay check, `employeeClock.ts:534-536`); creates use a phone-made `employeeId`; edits use `updateId`. Improvement: make new supervisor `localId`s `Crypto.randomUUID()` (old rows keep their ids).
- **Conflict rules (keep today's):** the **server wins** for status, site, face check and event time (employee/kiosk). The **phone wins only for "what I just did"** until the server confirms it. That's the overlay pattern already in `lib/clockStatusLocal.js` / `useLocalStatusOverlay`. Caches are written **only from server data** (`fromCache === false`), never from local guesses, which is what `useHomeSnapshot` already does.
- **PIN cache when an admin changes a PIN:**
  - Today: supervisor `pin_cache` is fully rebuilt on PIN-screen focus / foreground / 20 min / reconnect. Employee verifier refreshes within the 3 s check or on reconnect. Kiosk table every 20 min + Home focus. A queued punch with the old PIN is still accepted by the server if that PIN was right at the punch time (`lib/pinHistory.ts`).
  - Gap: up to 20 min where an old PIN still works / a new PIN fails on a phone that stays on one screen.
  - Proposal: when a PIN changes, have the server send a silent data push (FCM, already wired) saying "PINs changed" -> the phone calls `syncPinTable` / `syncKioskTable` / `refreshPinVerifier`. Server change + app change. Network-only by nature.
  - **Security note:** the supervisor `pin_cache` holds **unsalted** SHA-256 of 4-digit PINs, built from **plain PINs** that `getPinSyncTable` sends. That's trivially reversible on a lost phone. The kiosk already uses the safer salted design (`lib/kioskPinStore.js`). Worth moving supervisor phones to it in the same project.

### 4.5 What stays NETWORK-only

- Rekognition face checks (server trigger on `photoUrl`)
- Stripe / plan tier changes (the phone only *reads* `isPro`)
- `reserveEmployeePin` uniqueness + duplicate-name check, and `createEmployee` itself (unique PIN across the company, permissions)
- Anything Firestore rules or callables decide: role/permissions, site-limited admins (`pins.ts:389-391`), queued-PIN acceptance + 24 h wrong-PIN cap, `badTime`, late-punch placement, `phoneClockOff`, account active/inactive
- Getting fresh PIN tables/verifiers, auth token refresh, push tokens

### 4.6 Effort + build order (smallest safe step first)

| Step | What | Size | Risk |
|---|---|---|---|
| **1** | Supervisor camera: start GPS on open, `take()` at shutter (reuse `startPunchFix`). No SQLite. | ~0.5 day + device test | Low |
| 2 | `settings_cache` + `useCompanySettings` reads it first. Fixes the offline isPro=false bug. | ~1 day | Low |
| 3 | Create / Edit Employee: stop waiting after the local save (and decide on `reserveEmployeePin`). | ~1-2 days | Medium (the PIN-shown-vs-final-PIN rule) |
| 4 | Supervisor Home/Breaks: show the saved status immediately; move the snapshot to `today_status_cache`. | ~2 days | Medium (stale status rules) |
| 5 | Queue table indexes + `sync_log` | ~0.5 day | Low |
| 6 | PIN-change push refresh + salted supervisor PIN table | ~2-3 days (app + functions) | Medium, security-sensitive |
| 7 | (Optional, low value) employee-app AsyncStorage caches -> SQLite | ~1 day | Low |

Total for steps 1-5: about **5-6 working days** plus testing. Step 6 is separate.

### 4.7 What would need retesting

- **Phase 4 offline tests** and the deferred ones in `orbitworks-web/docs/test-run-phase6.md` (Group G: N5, 5d-1..5d-5) for anything touching the employee queue.
- **Supervisor Sync Queue tab** (rows, Retry, dead rows) if `event_queue` gets indexes or `sync_log`.
- **Kiosk:** Home pad, Create account (step 3 changes it), offline punches, 45 s lock.
- **Android vs iOS:** Android had real "database is locked" errors (`lib/db.js:17-28`), so every new write must go through `runExclusive`. iOS: SecureStore reads fail while locked; GPS permission prompt behavior differs (step 1). Camera `pictureSize` differs per platform (`ClockCameraScreen.js:19-26`).
- **Offline cold start** on each mode (airplane mode -> kill -> open), especially Pro companies after step 2.
- **Upgrade test:** install the current store build, queue punches offline, install the new build, confirm every queued row syncs (protects 4.3).
