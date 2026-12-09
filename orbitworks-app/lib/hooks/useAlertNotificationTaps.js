import { useEffect } from "react";
import { navigateToAlert } from "../navigationRef";
// expo-notifications is loaded lazily, never in Expo Go (notificationsModule.js).
import { isExpoGo, loadNotifications } from "../notificationsModule";

function extractAlertId(response) {
  return response?.notification?.request?.content?.data?.alertId ?? null;
}

// Supervisor/admin tap-to-open: tapping a push (app backgrounded,
// foregrounded, or launched cold from the notification) opens the Alerts
// tab at that alert. Best-effort - a failure here never blocks Home or
// crashes the app. Entirely skipped in Expo Go, where push was removed on
// Android in SDK 53. The push token itself is registered by usePushToken
// (App.js root).
export function useAlertNotificationTaps() {
  useEffect(() => {
    if (isExpoGo) {
      console.warn(
        "[useAlertNotificationTaps] skipped: push notifications are not supported in Expo Go, use a development build instead"
      );
      return;
    }

    const Notifications = loadNotifications();
    if (!Notifications) return;

    // App launched fresh by tapping a notification (cold start).
    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        const alertId = extractAlertId(response);
        if (alertId) navigateToAlert(alertId);
      })
      .catch(() => {});

    // App was already running (foreground or backgrounded) when tapped.
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      const alertId = extractAlertId(response);
      if (alertId) navigateToAlert(alertId);
    });

    return () => subscription.remove();
  }, []);
}
