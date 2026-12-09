import Constants from "expo-constants";
import * as Device from "expo-device";
import { ensureAndroidChannel, ensureNotificationHandler, loadNotifications } from "./notificationsModule";

// The ONLY place in the app that asks Expo for a push token
// (getExpoPushTokenAsync). Sentry ORBITWORKS-APP-K (1.1.7 build 40): the
// employee hook re-registered from its own addPushTokenListener, and every
// getExpoPushTokenAsync makes iOS re-emit the device token, so it looped -
// ~12 getExpoPushToken in flight, then ~100 updateDeviceToken from
// expo-notifications' built-in auto-registration listener, then a crash in
// Sentry's URLSession swizzle. Rules now:
//   - one registration per key (uid + role) per sign-in: a second call for
//     the same key gets the same promise, in flight or done
//   - not allowed / timed out / failed -> the state is cleared, so a later
//     foreground or permission grant can try again (still one at a time)
//   - the app adds NO push token listener of its own. The Expo token stays
//     the same when the APNs/FCM token rotates, and expo-notifications'
//     own listener already re-maps it on Expo's server.

const TOKEN_TIMEOUT_MS = 20000;

// { key, gen, promise } of the current registration, or null.
let current = null;
// Bumped by every new registration and by reset, so a superseded run never
// saves a token or clears the newer state.
let generation = 0;
// This phone's Expo push token, once fetched in this sign-in.
let cachedToken = null;
// TEMP (__DEV__ only): counts token fetches, to check 1 fetch per sign-in.
let devFetchCount = 0;

function easProjectId() {
  return Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
}

// Default permission step: check only, never prompt (the Employee App asks
// once after the first clock-in, notificationPermission.js).
async function checkPermissionOnly(Notifications) {
  const { status } = await Notifications.getPermissionsAsync();
  return status === "granted";
}

function withTimeout(promise, ms) {
  let timer = null;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`push token timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function fetchExpoToken(Notifications, key) {
  if (__DEV__) {
    devFetchCount += 1;
    console.log(`[pushToken] DEV token fetch #${devFetchCount} (${key})`);
  }
  const projectId = easProjectId();
  const res = await withTimeout(
    Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined),
    TOKEN_TIMEOUT_MS
  );
  return res?.data || null;
}

async function runRegistration(key, gen, save, ensurePermission) {
  if (!Device.isDevice) return null;
  const Notifications = loadNotifications();
  if (!Notifications) return null;
  ensureNotificationHandler(Notifications);
  await ensureAndroidChannel(Notifications);
  const granted = await ensurePermission(Notifications);
  if (!granted || gen !== generation) return null;
  const token = cachedToken || (await fetchExpoToken(Notifications, key));
  if (!token || gen !== generation) return null;
  cachedToken = token;
  await save(token);
  return token;
}

function clearIfCurrent(gen) {
  if (current && current.gen === gen) current = null;
}

// key: who this phone registers for (uid + role, see the callers).
// save(token): stores the token (Firestore or a callable); may throw.
// options.ensurePermission(Notifications) -> Promise<boolean>; default
// checks only. -> Promise of the token, or null. Never rejects.
export function registerPushTokenOnce(key, save, options = {}) {
  if (!key || typeof save !== "function") return Promise.resolve(null);
  if (current && current.key === key) return current.promise;
  generation += 1;
  const gen = generation;
  const entry = { key, gen, promise: null };
  current = entry;
  const ensurePermission = options.ensurePermission || checkPermissionOnly;
  entry.promise = runRegistration(key, gen, save, ensurePermission).then(
    (token) => {
      if (!token) clearIfCurrent(gen);
      return token;
    },
    (e) => {
      console.log("[pushToken] register failed:", e?.message);
      clearIfCurrent(gen);
      return null;
    }
  );
  return entry.promise;
}

// Sign-out: the token this phone registered, without a new fetch - the
// cached one, or the one an in-flight registration brings back. null when
// none (not allowed, failed, or nothing ran in this app run).
export async function getRegisteredPushToken() {
  if (cachedToken) return cachedToken;
  if (current) return current.promise;
  return null;
}

// Logout: the next sign-in registers again (one fetch for that user).
export function resetPushRegistration() {
  generation += 1;
  current = null;
  cachedToken = null;
}
