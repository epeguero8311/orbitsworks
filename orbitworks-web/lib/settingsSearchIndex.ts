import type { SettingsTabId } from "@/lib/hooks/useSettingsTabs";

// Single source of truth for the Settings search bar. One entry per
// individual setting row - `id` doubles as the DOM anchor id each card
// wraps its matching row with (see CompanyProfileCard.tsx etc.), so a
// search result can scroll to and highlight the exact row, not just the
// card it lives in. Add a new setting here whenever a new one is added to
// a card, and give its wrapper div the same id.
export interface SettingsSearchEntry {
  id: string;
  label: string;
  tab: SettingsTabId;
  keywords: string[];
  helperText?: string;
}

export const SETTINGS_SEARCH_INDEX: SettingsSearchEntry[] = [
  // General
  {
    id: "company-name",
    label: "Company name",
    tab: "general",
    keywords: ["name", "profile", "company"],
  },
  {
    id: "company-logo",
    label: "Company logo",
    tab: "general",
    keywords: ["logo", "image", "branding", "upload"],
  },
  {
    id: "business-hours",
    label: "Business hours",
    tab: "general",
    keywords: ["open", "close", "hours", "schedule"],
    helperText: "Applies company-wide for now.",
  },
  {
    id: "grace-period",
    label: "Grace period",
    tab: "general",
    keywords: ["late", "grace", "minutes", "clock-in"],
    helperText: "Minutes after the scheduled start time before a clock-in counts as late.",
  },
  {
    id: "holiday-ui",
    label: "Holiday UI",
    tab: "general",
    keywords: ["holiday", "christmas", "seasonal", "decorations", "extras", "add-ons", "appearance", "theme"],
    helperText: "Small seasonal decorations on the dashboard for everyone in your company.",
  },

  // Export Settings
  {
    id: "round-daily-minutes",
    label: "Round daily worked hours",
    tab: "export",
    keywords: ["rounding", "payroll", "daily"],
    helperText: "Each day's worked hours are rounded up. Shown in the Daily Breakdown.",
  },
  {
    id: "round-total-minutes",
    label: "Round total worked hours",
    tab: "export",
    keywords: ["rounding", "payroll", "total"],
    helperText: "The final payroll total is rounded up. Shown in the summary at the top.",
  },
  {
    id: "round-overtime-minutes",
    label: "Round overtime hours",
    tab: "export",
    keywords: ["rounding", "overtime", "ot", "daily"],
    helperText: "Each day's overtime is rounded up.",
  },
  {
    id: "overtime-enabled",
    label: "Overtime",
    tab: "export",
    keywords: ["overtime", "ot", "payroll", "export"],
    helperText: "Adds overtime hours and overtime pay to exports. Off by default.",
  },
  {
    id: "tips-enabled",
    label: "Tips",
    tab: "export",
    keywords: ["tips", "tip", "gratuity", "pay", "export", "est. pay", "estimated pay"],
    helperText: "Admins add a tip to each shift in Approve Hours. Added into Estimated Pay. Off by default.",
  },
  {
    id: "weekly-overtime-after",
    label: "Weekly overtime after",
    tab: "export",
    keywords: ["overtime", "ot", "weekly", "40", "hours", "threshold", "warning"],
    helperText: "Hours per week before overtime starts. Also sets when the Overtime warning fires.",
  },
  {
    id: "daily-overtime-after",
    label: "Daily overtime after",
    tab: "export",
    keywords: ["overtime", "ot", "daily", "hours", "threshold"],
    helperText: "Hours per day before overtime starts. 0 = off.",
  },
  {
    id: "overtime-week-start",
    label: "Week starts on",
    tab: "export",
    keywords: ["overtime", "week", "start", "monday", "sunday", "pay period"],
  },
  {
    id: "overtime-multiplier",
    label: "Overtime pay multiplier",
    tab: "export",
    keywords: ["overtime", "pay", "multiplier", "1.5", "time and a half", "rate", "analytics"],
    helperText: "Overtime pay = job rate x multiplier, unless the job has its own Overtime rate.",
  },

  // Scheduling
  {
    id: "scheduling-late-after",
    label: "Late after",
    tab: "scheduling",
    keywords: ["late", "grace", "schedule", "shift", "minutes"],
    helperText: "Same value as Grace period (General).",
  },
  {
    id: "scheduling-no-clock-in-after",
    label: "No clock-in after",
    tab: "scheduling",
    keywords: ["no clock-in", "missed", "no show", "schedule", "shift", "minutes"],
  },
  {
    id: "scheduling-early-clock-out-after",
    label: "Early clock-out after",
    tab: "scheduling",
    keywords: ["early", "clock-out", "left early", "not completed", "schedule", "shift", "minutes"],
  },
  {
    id: "scheduling-early-after",
    label: "Early after",
    tab: "scheduling",
    keywords: ["early", "clock-in", "early clock-in", "orange", "schedule", "shift", "minutes"],
  },
  {
    id: "scheduling-left-late-after",
    label: "Left late after",
    tab: "scheduling",
    keywords: ["late", "clock-out", "left late", "stayed late", "pink", "schedule", "shift", "minutes"],
  },
  {
    id: "scheduling-overtime-after",
    label: "Overtime after",
    tab: "scheduling",
    keywords: ["overtime", "ot", "weekly", "schedule", "hours"],
    helperText: "Same value as Weekly overtime after (Export Settings).",
  },
  {
    id: "scheduling-min-rest",
    label: "Min rest between shifts",
    tab: "scheduling",
    keywords: ["rest", "short rest", "schedule", "shift", "hours"],
  },
  {
    id: "scheduling-max-day",
    label: "Max hours in a day",
    tab: "scheduling",
    keywords: ["max", "day", "schedule", "shift", "hours"],
  },
  {
    id: "scheduling-day-view-opens",
    label: "Day view opens at",
    tab: "scheduling",
    keywords: ["day view", "schedule", "time", "opens"],
  },

  // Automations
  {
    id: "automatic-break-minutes",
    label: "Automatic Break",
    tab: "automations",
    keywords: ["break", "payroll", "deduction", "minutes"],
    helperText: "Deducted per shift, in addition to any real tracked break.",
  },
  {
    id: "minimum-shift-hours",
    label: "Minimum Shift Length",
    tab: "automations",
    keywords: ["shift", "minimum", "hours", "break"],
    helperText: "The Automatic Break only applies to shifts at least this long.",
  },
  {
    id: "auto-clock-out",
    label: "Auto clock-out",
    tab: "automations",
    keywords: ["clock out", "cap", "automatic", "hours", "worked"],
    helperText: "Automatically clocks an employee out once they've worked this many hours in a shift.",
  },

  // Alerts
  {
    id: "late-clockin-alert",
    label: "Late clock-in alert",
    tab: "alerts",
    keywords: ["late", "clock in", "overview"],
  },
  {
    id: "early-clockout-alert",
    label: "Early clock-out alert",
    tab: "alerts",
    keywords: ["early", "clock out", "overview"],
  },
  {
    id: "shift-late-alert",
    label: "Late for a scheduled shift",
    tab: "alerts",
    keywords: ["late", "shift", "schedule", "clock in"],
  },
  {
    id: "shift-no-show-alert",
    label: "No-show for a scheduled shift",
    tab: "alerts",
    keywords: ["no show", "no clock-in", "shift", "schedule"],
  },
  {
    id: "shift-left-early-alert",
    label: "Left a scheduled shift early",
    tab: "alerts",
    keywords: ["early", "left", "shift", "schedule", "clock out"],
  },
  {
    id: "shift-early-clockin-alert",
    label: "Early clock-in for a scheduled shift",
    tab: "alerts",
    keywords: ["early", "clock in", "shift", "schedule", "overview"],
  },
  {
    id: "shift-left-late-alert",
    label: "Left a scheduled shift late",
    tab: "alerts",
    keywords: ["late", "left late", "stayed late", "clock out", "shift", "schedule", "overview"],
  },
  {
    id: "max-hours-warning",
    label: "Max hours warning",
    tab: "alerts",
    keywords: ["hours", "overtime", "max", "warning"],
    helperText: "With Overtime on (Export Settings), counts all of the day's shifts together.",
  },
  {
    id: "overtime-warning",
    label: "Overtime warning",
    tab: "alerts",
    keywords: ["overtime", "warning", "weekly", "alert"],
    helperText: "Fires at Weekly overtime after (Export Settings).",
  },
  {
    id: "missed-clockout-alert",
    label: "Missed clock out alert",
    tab: "alerts",
    keywords: ["missed", "clock out", "overview"],
  },
  {
    id: "max-break-warning",
    label: "Max break time warning",
    tab: "alerts",
    keywords: ["break", "too long", "warning"],
  },
  {
    id: "outside-geofence-alert",
    label: "Clocked in outside geofence",
    tab: "alerts",
    keywords: ["geofence", "location", "outside", "pro"],
  },
  {
    id: "left-job-site-alert",
    label: "Left the job site",
    tab: "alerts",
    keywords: ["geofence", "left", "leave", "job site", "exit", "location", "pro"],
  },
  {
    id: "site-mismatch-alert",
    label: "Clocked in at unassigned site",
    tab: "alerts",
    keywords: ["site", "mismatch", "unassigned", "pro"],
  },
  {
    id: "face-recognition-alerts",
    label: "Face recognition alerts",
    tab: "alerts",
    keywords: ["face", "pro", "recognition", "biometric", "mismatch"],
  },

  // Mobile App
  {
    id: "allow-supervisor-override",
    label: "Allow supervisor override",
    tab: "mobile",
    keywords: ["supervisor", "override", "app"],
  },
  {
    id: "require-override-reason",
    label: "Require Reason for Supervisor Overrides",
    tab: "mobile",
    keywords: ["reason", "override", "supervisor"],
  },
  {
    id: "allow-app-employee-create",
    label: "Allow creating employees from the app",
    tab: "mobile",
    keywords: ["employee", "create", "app", "pin", "photo"],
  },
  {
    id: "allow-app-employee-update",
    label: "Allow updating employees from the app",
    tab: "mobile",
    keywords: ["employee", "update", "app", "photo"],
  },
  {
    id: "ask-job-site-each-time",
    label: "Ask for job site each time",
    tab: "mobile",
    keywords: ["job site", "clock in", "device"],
  },
  {
    id: "kiosk-create-account",
    label: "Kiosk: Create account",
    tab: "mobile",
    keywords: ["kiosk", "create", "account", "employee", "tablet"],
  },
  {
    id: "kiosk-require-admin-pin",
    label: "Kiosk: Require admin PIN",
    tab: "mobile",
    keywords: ["kiosk", "admin", "pin", "create", "account"],
  },
  {
    id: "devices",
    label: "Devices",
    tab: "mobile",
    keywords: ["device", "phone", "pin", "lock", "pro"],
    helperText: "Devices seen clocking in for this company.",
  },
];

const MAX_RESULTS = 8;

// Case-insensitive substring match against label, keywords, and helper
// text, in that priority order - a label match ranks above a
// keyword/helper-text-only match, so searching "break" puts "Automatic
// Break" ahead of "Max break time warning"'s helper-text-only hit... both
// actually match on label here, but the ordering still holds for purely
// keyword/helper-text matches elsewhere. Capped to MAX_RESULTS so the
// dropdown never grows unbounded on a very broad query like "a".
export function searchSettings(query: string): SettingsSearchEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const labelMatches: SettingsSearchEntry[] = [];
  const otherMatches: SettingsSearchEntry[] = [];

  for (const entry of SETTINGS_SEARCH_INDEX) {
    if (entry.label.toLowerCase().includes(q)) {
      labelMatches.push(entry);
      continue;
    }
    const keywordHit = entry.keywords.some((k) => k.toLowerCase().includes(q));
    const helperHit = entry.helperText?.toLowerCase().includes(q) ?? false;
    if (keywordHit || helperHit) {
      otherMatches.push(entry);
    }
  }

  return [...labelMatches, ...otherMatches].slice(0, MAX_RESULTS);
}
