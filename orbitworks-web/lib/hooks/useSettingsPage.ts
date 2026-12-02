"use client";

import { useEffect, useState } from "react";
import { doc, getDoc, updateDoc } from "firebase/firestore";
import { ref, uploadBytes, getDownloadURL } from "firebase/storage";
import { db, storage } from "@/lib/firebase";
import { useAuth } from "@/lib/AuthContext";
import { isProPlan } from "@/lib/stripe/tiers";
import {
  AttendanceRules,
  Alerts,
  AppSettings,
  FaceVerificationSettings,
  AutoClockOutSettings,
  OvertimeFields,
  DEFAULT_ATTENDANCE_RULES,
  DEFAULT_ALERTS,
  DEFAULT_APP_SETTINGS,
  DEFAULT_EXPORT_SETTINGS,
  DEFAULT_FACE_VERIFICATION_SETTINGS,
  DEFAULT_AUTO_CLOCK_OUT,
  DEFAULT_OVERTIME_FIELDS,
  resolveOvertimeFields,
} from "@/lib/hooks/useCompanySettings";
import { overtimeSettingsSchema } from "@/lib/validators/overtimeSettings";
import { tipsEnabledSchema } from "@/lib/validators/shiftTip";
import { schedulingValuesError } from "@/lib/validators/schedulingSettings";
import { shiftAlertsError } from "@/lib/validators/shiftAlerts";
import { holidayUiEnabledSchema } from "@/lib/validators/seasonal";
import { computeDirtyTabs, type SettingsSnapshot } from "@/lib/settingsDirtyTabs";
import {
  DEFAULT_SCHEDULING_SETTINGS,
  resolveSchedulingSettings,
  schedulingPatch,
  type SchedulingSettings,
} from "@/lib/schedulingSettings";
import type { ExportSettings } from "@/lib/types";
import { toastIfPermissionDenied } from "@/lib/permissionErrors";

export type AuthMode = "individual" | "shared";

export function useSettingsPage() {
  const { userData } = useAuth();
  const [loading, setLoading] = useState(true);

  const [companyName, setCompanyName] = useState("");
  const [authMode, setAuthMode] = useState<AuthMode>("individual");
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [businessOpen, setBusinessOpen] = useState("08:00");
  const [businessClose, setBusinessClose] = useState("17:00");
  const [otThreshold, setOtThreshold] = useState("40");
  const [otMultiplier, setOtMultiplier] = useState("1.5");
  const [overtime, setOvertime] = useState<OvertimeFields>(DEFAULT_OVERTIME_FIELDS);
  const [tipsEnabled, setTipsEnabled] = useState(false);
  const [attendanceRules, setAttendanceRules] = useState<AttendanceRules>(
    DEFAULT_ATTENDANCE_RULES
  );
  const [alerts, setAlerts] = useState<Alerts>(DEFAULT_ALERTS);
  const [appSettings, setAppSettings] = useState<AppSettings>(
    DEFAULT_APP_SETTINGS
  );
  const [isPro, setIsPro] = useState(false);
  const [exportSettings, setExportSettings] = useState<ExportSettings>(
    DEFAULT_EXPORT_SETTINGS
  );
  const [faceVerification, setFaceVerification] = useState<FaceVerificationSettings>(
    DEFAULT_FACE_VERIFICATION_SETTINGS
  );
  const [autoClockOut, setAutoClockOut] = useState<AutoClockOutSettings>(
    DEFAULT_AUTO_CLOCK_OUT
  );
  const [schedulingSettings, setSchedulingSettings] = useState<SchedulingSettings>(
    DEFAULT_SCHEDULING_SETTINGS
  );
  const [holidayUiEnabled, setHolidayUiEnabled] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // Captured once right after load, and again right after a successful
  // save - the "clean" baseline computeDirtyTabs diffs the live state
  // against below.
  const [originalSnapshot, setOriginalSnapshot] = useState<SettingsSnapshot | null>(null);

  useEffect(() => {
    if (!userData?.companyId) return;

    async function loadCompany() {
      try {
        const companyRef = doc(db, "companies", userData!.companyId);
        const snapshot = await getDoc(companyRef);
        if (snapshot.exists()) {
          const data = snapshot.data();
          const resolved: SettingsSnapshot = {
            companyName: data.name ?? "",
            businessOpen: data.businessHours?.open ?? "08:00",
            businessClose: data.businessHours?.close ?? "17:00",
            otThreshold:
              data.weeklyOvertimeThreshold != null
                ? String(data.weeklyOvertimeThreshold)
                : "40",
            otMultiplier:
              data.overtimeMultiplier != null ? String(data.overtimeMultiplier) : "1.5",
            overtime: resolveOvertimeFields(data),
            tipsEnabled: data.tipsEnabled === true,
            attendanceRules: {
              ...DEFAULT_ATTENDANCE_RULES,
              ...(data.attendanceRules ?? {}),
            },
            alerts: {
              ...DEFAULT_ALERTS,
              ...(data.alerts ?? {}),
            },
            appSettings: {
              ...DEFAULT_APP_SETTINGS,
              ...(data.appSettings ?? {}),
            },
            exportSettings: {
              ...DEFAULT_EXPORT_SETTINGS,
              ...(data.exportSettings ?? {}),
            },
            faceVerification: {
              ...DEFAULT_FACE_VERIFICATION_SETTINGS,
              ...(data.faceVerification ?? {}),
            },
            autoClockOut: {
              ...DEFAULT_AUTO_CLOCK_OUT,
              ...(data.autoClockOut ?? {}),
            },
            schedulingSettings: resolveSchedulingSettings(data.schedulingSettings),
            holidayUiEnabled: data.holidayUiEnabled === true,
          };

          setCompanyName(resolved.companyName);
          setAuthMode((data.authMode as AuthMode) ?? "individual");
          setLogoUrl(data.logoUrl ?? null);
          setBusinessOpen(resolved.businessOpen);
          setBusinessClose(resolved.businessClose);
          setOtThreshold(resolved.otThreshold);
          setOtMultiplier(resolved.otMultiplier);
          setOvertime(resolved.overtime);
          setTipsEnabled(resolved.tipsEnabled);
          setAttendanceRules(resolved.attendanceRules);
          setAlerts(resolved.alerts);
          setAppSettings(resolved.appSettings);
          setIsPro(isProPlan(data.planTier));
          setExportSettings(resolved.exportSettings);
          setFaceVerification(resolved.faceVerification);
          setAutoClockOut(resolved.autoClockOut);
          setSchedulingSettings(resolved.schedulingSettings);
          setHolidayUiEnabled(resolved.holidayUiEnabled);

          setOriginalSnapshot(resolved);
        }
      } catch (err) {
        console.error("Load company error:", err);
        setError("Couldn't load company settings.");
      } finally {
        setLoading(false);
      }
    }

    loadCompany();
  }, [userData?.companyId]);

  function handleLogoChange(file: File | null) {
    setLogoFile(file);
    setLogoPreview(file ? URL.createObjectURL(file) : null);
  }

  async function handleSave() {
    if (!userData?.companyId) return;
    setError("");
    setSuccess("");

    // Overtime (Task 1): same blank -> default fallbacks as before for the
    // two existing fields, then one zod check over all six before writing.
    const overtimeParsed = overtimeSettingsSchema.safeParse({
      overtimeEnabled: overtime.overtimeEnabled,
      weeklyOvertimeThreshold: otThreshold.trim() ? parseFloat(otThreshold.trim()) : 40,
      dailyOvertimeThreshold: overtime.dailyOvertimeThreshold,
      overtimeWeekStartsOn: overtime.overtimeWeekStartsOn,
      overtimeMultiplier: otMultiplier.trim() ? parseFloat(otMultiplier.trim()) : 1.5,
      overtimeRoundMinutes: overtime.overtimeRoundMinutes,
    });
    if (!overtimeParsed.success) {
      setError(overtimeParsed.error.issues[0]?.message ?? "Check the Overtime settings.");
      return;
    }
    const overtimeValues = overtimeParsed.data;
    const tipsParsed = tipsEnabledSchema.safeParse(tipsEnabled);
    if (!tipsParsed.success) {
      setError("Check the Tips setting.");
      return;
    }
    // Scheduling V1 Step 7: same validator as the Schedule gear. Overtime
    // after was already checked above (overtimeSettingsSchema).
    const schedulingError = schedulingValuesError(
      { ...schedulingSettings, lateAfterMin: attendanceRules.gracePeriodMinutes },
      { lateAfterMin: originalSnapshot?.attendanceRules.gracePeriodMinutes }
    );
    if (schedulingError) {
      setError(schedulingError);
      return;
    }
    const alertsError = shiftAlertsError(alerts);
    if (alertsError) {
      setError(alertsError);
      return;
    }
    const holidayUiParsed = holidayUiEnabledSchema.safeParse(holidayUiEnabled);
    if (!holidayUiParsed.success) {
      setError("Check the Holiday UI setting.");
      return;
    }

    setIsSaving(true);

    try {
      const companyRef = doc(db, "companies", userData.companyId);

      let newLogoUrl = logoUrl;
      if (logoFile) {
        const logoRef = ref(
          storage,
          `companies/${userData.companyId}/logo.jpg`
        );
        await uploadBytes(logoRef, logoFile);
        newLogoUrl = await getDownloadURL(logoRef);
      }

      await updateDoc(companyRef, {
        name: companyName.trim(),
        authMode,
        logoUrl: newLogoUrl,
        businessHours: {
          open: businessOpen,
          close: businessClose,
        },
        weeklyOvertimeThreshold: overtimeValues.weeklyOvertimeThreshold,
        overtimeMultiplier: overtimeValues.overtimeMultiplier,
        overtimeEnabled: overtimeValues.overtimeEnabled,
        dailyOvertimeThreshold: overtimeValues.dailyOvertimeThreshold,
        overtimeWeekStartsOn: overtimeValues.overtimeWeekStartsOn,
        overtimeRoundMinutes: overtimeValues.overtimeRoundMinutes,
        tipsEnabled: tipsParsed.data,
        attendanceRules,
        alerts,
        appSettings,
        exportSettings,
        // Face Verification is Pro-only, and firestore.rules enforces that:
        // it denies the WHOLE update if faceVerification is among the
        // affected keys on a non-Pro company's doc. A non-Pro company has
        // never had this field saved at all, so writing even its unchanged
        // default would "add" the key and trip that denial - blocking
        // every other field in this same save, not just this one. Omitting
        // it entirely for non-Pro companies is what keeps every other
        // Settings tab saveable on every plan, Free included.
        ...(isPro ? { faceVerification } : {}),
        autoClockOut,
        // Only the Scheduling fields changed on this page, one by one, so
        // this save never overwrites what the Schedule gear saved.
        ...(originalSnapshot ? schedulingPatch(schedulingSettings, originalSnapshot.schedulingSettings) : {}),
        // Holiday UI: written only when changed, so a company that never
        // touches it never gets the field.
        ...(originalSnapshot && holidayUiParsed.data !== originalSnapshot.holidayUiEnabled
          ? { holidayUiEnabled: holidayUiParsed.data }
          : {}),
      });

      setLogoUrl(newLogoUrl);
      setLogoFile(null);
      setLogoPreview(null);
      setSuccess("Saved.");

      // Clears every tab's dirty dot - this save just persisted exactly
      // this snapshot, so it's the new "clean" baseline to diff against.
      setOriginalSnapshot({
        companyName,
        businessOpen,
        businessClose,
        otThreshold,
        otMultiplier,
        overtime,
        tipsEnabled,
        attendanceRules,
        alerts,
        appSettings,
        exportSettings,
        faceVerification,
        autoClockOut,
        schedulingSettings,
        holidayUiEnabled,
      });
    } catch (err) {
      console.error("Save company error:", err);
      if (toastIfPermissionDenied(err, { action: "change settings", permission: "settings" })) return;
      setError("Couldn't save changes. Try again.");
    } finally {
      setIsSaving(false);
    }
  }

  const dirtyTabs = computeDirtyTabs(
    {
      companyName,
      businessOpen,
      businessClose,
      otThreshold,
      otMultiplier,
      overtime,
      tipsEnabled,
      attendanceRules,
      alerts,
      appSettings,
      exportSettings,
      faceVerification,
      autoClockOut,
      schedulingSettings,
      holidayUiEnabled,
    },
    originalSnapshot,
    logoFile !== null
  );
  const isDirty = dirtyTabs.size > 0;

  return {
    loading,
    dirtyTabs,
    isDirty,
    companyName,
    setCompanyName,
    logoUrl,
    logoPreview,
    handleLogoChange,
    businessOpen,
    setBusinessOpen,
    businessClose,
    setBusinessClose,
    otThreshold,
    setOtThreshold,
    otMultiplier,
    setOtMultiplier,
    overtime,
    setOvertime,
    tipsEnabled,
    setTipsEnabled,
    attendanceRules,
    setAttendanceRules,
    alerts,
    setAlerts,
    appSettings,
    setAppSettings,
    isPro,
    exportSettings,
    setExportSettings,
    faceVerification,
    setFaceVerification,
    autoClockOut,
    setAutoClockOut,
    schedulingSettings,
    setSchedulingSettings,
    holidayUiEnabled,
    setHolidayUiEnabled,
    isSaving,
    error,
    success,
    handleSave,
  };
}
