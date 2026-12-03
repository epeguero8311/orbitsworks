// Audit 12/02: load now, then every intervalMs - but only while the tab is
// visible. Hidden = no calls; visible again = an immediate load, then the
// interval again. Returns the stop function for the effect cleanup.
export function pollWhileVisible(load: () => unknown, intervalMs: number): () => void {
  const hasDocument = typeof document !== "undefined";
  const isHidden = () => hasDocument && document.visibilityState === "hidden";
  let timer: ReturnType<typeof setInterval> | null = null;
  const start = () => {
    if (timer === null) timer = setInterval(load, intervalMs);
  };
  const stop = () => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
  const onVisibility = () => {
    if (isHidden()) {
      stop();
    } else if (timer === null) {
      load();
      start();
    }
  };
  load();
  if (!isHidden()) start();
  if (hasDocument) document.addEventListener("visibilitychange", onVisibility);
  return () => {
    stop();
    if (hasDocument) document.removeEventListener("visibilitychange", onVisibility);
  };
}
