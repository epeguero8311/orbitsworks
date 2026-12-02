import type { RemoteConfig } from "firebase/remote-config";
import app from "@/lib/firebase";
import type { SeasonalRemoteConfig } from "@/lib/types";
import {
  SEASONAL_FETCH_TIMEOUT_MS,
  SEASONAL_RC_DEFAULTS,
  SEASONAL_RC_KEYS,
  SEASONAL_REMOTE_OFF,
  parseSeasonalRemote,
  seasonalFetchIntervalMs,
} from "@/lib/seasonal/remoteConfigValues";

// Holiday UI: Firebase Remote Config on the web client (browser only). The
// SDK is loaded on first use, so a company with Holiday UI OFF never
// downloads it. Never throws: any failure = the last values this browser
// got, else the in-code defaults (= no decorations).

type Loaded = { rc: RemoteConfig; sdk: typeof import("firebase/remote-config") };
let loading: Promise<Loaded | null> | null = null;

function loadSdk(): Promise<Loaded | null> {
  loading ??= (async () => {
    const sdk = await import("firebase/remote-config");
    if (!(await sdk.isSupported())) return null;
    const rc = sdk.getRemoteConfig(app);
    rc.settings = {
      minimumFetchIntervalMillis: seasonalFetchIntervalMs(process.env.NODE_ENV),
      fetchTimeoutMillis: SEASONAL_FETCH_TIMEOUT_MS,
    };
    rc.defaultConfig = { ...SEASONAL_RC_DEFAULTS };
    return { rc, sdk };
  })().catch(() => null);
  return loading;
}

export async function loadSeasonalRemoteConfig(): Promise<SeasonalRemoteConfig> {
  const loaded = await loadSdk();
  if (!loaded) return SEASONAL_REMOTE_OFF;
  const { rc, sdk } = loaded;
  try {
    await sdk.fetchAndActivate(rc);
  } catch {
    // Offline / blocked / timed out: fall back to the last activated values.
    try {
      await sdk.ensureInitialized(rc);
    } catch {
      // Nothing stored either: the defaults below.
    }
  }
  try {
    return parseSeasonalRemote({
      enabled: sdk.getString(rc, SEASONAL_RC_KEYS.enabled),
      theme: sdk.getString(rc, SEASONAL_RC_KEYS.theme),
    });
  } catch {
    return SEASONAL_REMOTE_OFF;
  }
}
