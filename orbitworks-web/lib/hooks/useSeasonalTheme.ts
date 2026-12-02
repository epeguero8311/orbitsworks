"use client";

import { useEffect, useState } from "react";
import type { SeasonalRemoteConfig, SeasonalThemeId } from "@/lib/types";
import { loadSeasonalRemoteConfig } from "@/lib/firebase/remoteConfig";
import { SEASONAL_RECHECK_MS, SEASONAL_REMOTE_OFF } from "@/lib/seasonal/remoteConfigValues";
import { resolveSeasonalTheme } from "@/lib/seasonal/resolveTheme";

// Holiday UI: the theme to show on the dashboard right now, or null.
// companyEnabled = the company's holidayUiEnabled. Remote Config is only
// checked while it is ON: at mount, every hour while the tab is open, and
// when a hidden tab comes back after an hour or more. Each check also
// re-reads today's date (a window can end while the tab stays open).
export function useSeasonalTheme(companyEnabled: boolean): SeasonalThemeId | null {
  const [remote, setRemote] = useState<SeasonalRemoteConfig>(SEASONAL_REMOTE_OFF);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (!companyEnabled) return;
    let cancelled = false;
    let lastCheck = 0;

    async function check() {
      if (document.visibilityState === "hidden") return;
      lastCheck = Date.now();
      const values = await loadSeasonalRemoteConfig();
      if (cancelled) return;
      setRemote(values);
      setNow(new Date());
    }
    function onVisibilityChange() {
      if (document.visibilityState === "visible" && Date.now() - lastCheck >= SEASONAL_RECHECK_MS) void check();
    }

    void check();
    const timer = window.setInterval(() => void check(), SEASONAL_RECHECK_MS);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [companyEnabled]);

  return resolveSeasonalTheme({ companyEnabled, remote, now });
}
