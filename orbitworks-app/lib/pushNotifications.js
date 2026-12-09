import { Platform, Alert } from "react-native";
import { doc, getDoc, setDoc, serverTimestamp } from "firebase/firestore";
import { db } from "./firebase";
import { getOrCreatePushDeviceId } from "./pushDeviceId";
import { registerPushTokenOnce } from "./pushToken";

// Supervisor/admin push registration (company pushTokens). How
// expo-notifications is loaded (never at module scope, never in Expo Go)
// and the foreground handler live in notificationsModule.js; the token
// itself comes from lib/pushToken.js (one fetch per sign-in).

// Shows the "why we're asking" explanation only when the system
// permission is still undetermined (i.e. genuinely first launch after
// this shipped, or first launch ever for a new install) - never nags an
// already-granted or already-denied user again. Denying changes nothing
// else in the app; this just resolves false and the caller skips
// registration. Always resolves (a dismissed dialog = false), so a
// registration can never be left waiting on it.
async function ensureNotificationPermission(Notifications) {
  const { status, canAskAgain } = await Notifications.getPermissionsAsync();
  if (status === "granted") return true;
  if (status !== "undetermined" || !canAskAgain) return false;

  return new Promise((resolve) => {
    Alert.alert(
      "Stay on top of alerts",
      "OrbitsWorks can notify you about late clock-ins, missed clock-outs, and other issues that need attention - even when the app is closed.",
      [
        { text: "Not Now", style: "cancel", onPress: () => resolve(false) },
        {
          text: "Enable",
          onPress: async () => {
            try {
              const { status: newStatus } = await Notifications.requestPermissionsAsync();
              resolve(newStatus === "granted");
            } catch (e) {
              console.log("[pushNotifications] permission request failed:", e.message);
              resolve(false);
            }
          },
        },
      ],
      { cancelable: true, onDismiss: () => resolve(false) }
    );
  });
}

// The company pushTokens write: a merge that preserves an existing
// notificationsEnabled preference rather than resetting it. Throws on
// failure so lib/pushToken.js can retry later.
async function saveCompanyPushToken(companyId, token) {
  const deviceId = await getOrCreatePushDeviceId();
  if (!deviceId) throw new Error("no push device id");

  const ref = doc(db, "companies", companyId, "pushTokens", deviceId);
  const existing = await getDoc(ref);

  await setDoc(
    ref,
    {
      deviceId,
      token,
      platform: Platform.OS,
      notificationsEnabled: existing.exists() ? existing.data().notificationsEnabled ?? true : true,
      updatedAt: serverTimestamp(),
      ...(existing.exists() ? {} : { createdAt: serverTimestamp() }),
    },
    { merge: true }
  );
}

// Registers (or refreshes) this device's push token for the supervisor /
// admin signed in as uid. Safe to call more than once - the same sign-in
// shares one registration. A no-op on a simulator, if permission was
// denied, or in Expo Go. Never throws: notification setup failing must
// never affect the rest of the app. -> the token, or null.
export function registerSupervisorPush(uid, companyId) {
  if (!uid || !companyId) return Promise.resolve(null);
  return registerPushTokenOnce(
    `${uid}:supervisor:${companyId}`,
    (token) => saveCompanyPushToken(companyId, token),
    { ensurePermission: ensureNotificationPermission }
  );
}

// Settings screen toggle - flips the per-device preference without
// touching the token itself. Returns false on failure so the UI can
// revert the switch instead of showing a state that didn't actually save.
export async function setNotificationsEnabled(companyId, enabled) {
  try {
    const deviceId = await getOrCreatePushDeviceId();
    if (!companyId || !deviceId) return false;
    const ref = doc(db, "companies", companyId, "pushTokens", deviceId);
    const existing = await getDoc(ref);
    if (!existing.exists()) return false;
    await setDoc(ref, { notificationsEnabled: enabled, updatedAt: serverTimestamp() }, { merge: true });
    return true;
  } catch (e) {
    console.log("setNotificationsEnabled failed:", e.message);
    return false;
  }
}

// Reads this device's current registration/preference - null when never
// registered (e.g. permission was denied, or this ran on a simulator).
export async function getNotificationState(companyId) {
  try {
    const deviceId = await getOrCreatePushDeviceId();
    if (!companyId || !deviceId) return null;
    const snap = await getDoc(doc(db, "companies", companyId, "pushTokens", deviceId));
    if (!snap.exists()) return null;
    return { notificationsEnabled: snap.data().notificationsEnabled ?? true };
  } catch (e) {
    console.log("getNotificationState failed:", e.message);
    return null;
  }
}
