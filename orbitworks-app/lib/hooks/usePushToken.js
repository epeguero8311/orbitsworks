import { useEffect } from "react";
import { AppState } from "react-native";
import { useAuth } from "../AuthContext";
import { registerEmployeePush } from "../employeePush";
import { registerSupervisorPush } from "../pushNotifications";
import { onNotificationsGranted } from "../notificationPermission";
import { resetPushRegistration } from "../pushToken";

// The one root-level place that registers this phone's push token (mounted
// once in RootNavigator, App.js). The effect is keyed on strings only (uid,
// kind, companyId), never on userData / currentUser objects. Every trigger
// goes through lib/pushToken.js, so one sign-in = at most one token fetch.
//   - employee: on sign-in / app start, right after notifications are
//     allowed (first clock-in ask, Settings) and on every foreground (allowed
//     in the phone's Settings meanwhile) - each a no-op once registered
//   - supervisor / admin: on sign-in / app start (asks with an explanation
//     the first time); the Settings switch can ask again
//   - kiosk, website-only, disabled account, role change in progress: none
// No push token listener: see lib/pushToken.js.
export function usePushToken() {
  const { currentUser, userData, accountDisabled, roleUpdate } = useAuth();
  const uid = currentUser?.uid || "";
  const role = userData?.role || "";
  const companyId = userData?.companyId || "";
  const roleChanging = !!(roleUpdate && roleUpdate.step !== "notice");

  let kind = "";
  if (uid && !accountDisabled && !roleChanging) {
    if (role === "employee") kind = "employee";
    else if (role !== "kiosk" && role !== "websiteOnly" && companyId) kind = "supervisor";
  }

  // Signed out (any path): the next sign-in registers again.
  useEffect(() => {
    if (!uid) resetPushRegistration();
  }, [uid]);

  useEffect(() => {
    if (kind === "employee") {
      const register = () => {
        registerEmployeePush(uid);
      };
      register();
      const offGranted = onNotificationsGranted(register);
      const appState = AppState.addEventListener("change", (next) => {
        if (next === "active") register();
      });
      return () => {
        offGranted();
        appState.remove();
      };
    }
    if (kind === "supervisor") {
      registerSupervisorPush(uid, companyId);
    }
    return undefined;
  }, [uid, kind, companyId]);
}
