import { Platform } from "react-native";
import { httpsCallable } from "firebase/functions";
import { functions } from "./firebase";
import { getRegisteredPushToken, registerPushTokenOnce } from "./pushToken";

// Employee App Phase 7 - this phone's Expo push token for the signed-in
// employee. Saved by the server only (registerEmployeePushToken ->
// companies/{c}/employeePushTokens/{employeeId}, which no client can read),
// never the supervisor company pushTokens doc. Nothing here ever throws or
// blocks a punch, a break or sign-out. The token itself comes from
// lib/pushToken.js (one fetch per sign-in, never prompts for permission).

const registerFn = httpsCallable(functions, "registerEmployeePushToken", { timeout: 15000 });
const clearFn = httpsCallable(functions, "clearEmployeePushToken", { timeout: 3000 });

async function saveEmployeePushToken(token) {
  await registerFn({ token, platform: Platform.OS === "ios" ? "ios" : "android" });
}

// Saves this phone's token for the employee signed in as uid, when
// notifications are allowed. Safe to call on every foreground / grant:
// once it worked, later calls return the same promise.
// -> the token, or null (not allowed, simulator, Expo Go, offline, ...).
export function registerEmployeePush(uid) {
  if (!uid) return Promise.resolve(null);
  return registerPushTokenOnce(`${uid}:employee`, saveEmployeePushToken);
}

// Sign-out: the server removes the token only if it is still this phone's.
// Uses the token registered in this app run (or one in flight) - never a
// new fetch. The callable times out at 3 s; the sign-out never waits longer.
export async function clearEmployeePush() {
  try {
    const token = await getRegisteredPushToken();
    if (!token) {
      console.warn("[employeePush] no push token registered in this app run, server clear skipped");
      return false;
    }
    await clearFn({ token });
    return true;
  } catch (e) {
    console.log("[employeePush] clear failed:", e.message);
    return false;
  }
}
