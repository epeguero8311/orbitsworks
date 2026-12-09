import { useEffect } from "react";
import { loadNotifications } from "../notificationsModule";
import { navigateToEmployeeAlerts } from "../navigationRef";

function isEmployeeNotification(response) {
  const data = response?.notification?.request?.content?.data;
  return !!(data && (data.employeeAlertId || data.breakReminder));
}

// Employee App Phase 7 (mounted in EmployeeTabs, so only for an employee
// login): tapping an employee push or a break reminder opens the Alerts
// tab. The push token itself is registered by usePushToken (App.js root).
export function useEmployeeNotificationTaps() {
  useEffect(() => {
    const Notifications = loadNotifications();
    if (!Notifications) return undefined;
    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (isEmployeeNotification(response)) navigateToEmployeeAlerts();
      })
      .catch(() => {});
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      if (isEmployeeNotification(response)) navigateToEmployeeAlerts();
    });
    return () => sub.remove();
  }, []);
}
