"use client";

import { useEffect, useState } from "react";
import type { SeasonalRemoteConfig, SeasonalThemeId } from "@/lib/types";
import { loadSeasonalRemoteConfig } from "@/lib/firebase/remoteConfig";
import { SEASONAL_RECHECK_MS, SEASONAL_REMOTE_OFF } from "@/lib/seasonal/remoteConfigValues";
import { resolveSeasonalTheme } from "@/lib/seasonal/resolveTheme";
import { parseSeasonalPreview, type SeasonalPreview } from "@/lib/seasonal/preview";

// Holiday UI: the theme to show on the dashboard right now, or null.
// companyEnabled = the company's holidayUiEnabled. Remote Config is only
// checked while it is ON: at mount, every hour while the tab is open, and
// when a hidden tab comes back after an hour or more. Each check also
// re-reads today's date (a window can end while the tab stays open).
//
// Localhost only: ?holiday=<id>&date=YYYY-MM-DD replaces Remote Config and
// today's date (lib/seasonal/preview.ts). `preview` is always null in a
// production build - the NODE_ENV check below is a build-time constant.
export function useSeasonalTheme(companyEnabled: boolean): {
  theme: SeasonalThemeId | null;
  preview: SeasonalPreview | null;
} {
  const [remote, setRemote] = useState<SeasonalRemoteConfig>(SEASONAL_REMOTE_OFF);
  const [now, setNow] = useState(() => new Date());
  const [preview] = useState<SeasonalPreview | null>(() =>
    process.env.NODE_ENV === "development" && typeof window !== "undefined"
      ? parseSeasonalPreview(window.location.search, process.env.NODE_ENV, new Date())
      : null
  );

  useEffect(() => {
    if (!companyEnabled || preview) return;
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
  }, [companyEnabled, preview]);

  if (process.env.NODE_ENV === "development" && preview) {
    return {
      theme: resolveSeasonalTheme({ companyEnabled, remote: { enabled: true, theme: preview.theme }, now: preview.date }),
      preview,
    };
  }
  return { theme: resolveSeasonalTheme({ companyEnabled, remote, now }), preview: null };
}
