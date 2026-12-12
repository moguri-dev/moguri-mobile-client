import { useCallback, useEffect, useRef, useState } from "react";

const PAUSE_MS = 15_000;

/** Calls back when the phone regains its network, or shows the app again after long enough in the background to have lost its connection. */
export function useResume(onResume: () => void): void {
  const latest = useRef(onResume);
  useEffect(() => { latest.current = onResume; });
  useEffect(() => {
    let hiddenAt: number | null = null;
    const online = () => latest.current();
    const visibility = () => {
      if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
      if (hiddenAt !== null && Date.now() - hiddenAt >= PAUSE_MS) latest.current();
      hiddenAt = null;
    };
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", visibility);
    return () => { window.removeEventListener("online", online); document.removeEventListener("visibilitychange", visibility); };
  }, []);
}

/** Runs one user action at a time and keeps its failure visible until the next attempt. */
export function useAction(): { busy: boolean; error: string | null; run: (action: () => Promise<unknown>) => Promise<boolean> } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try {
      await action();
      return true;
    } catch (failure) {
      console.error("Phone action failed.", failure);
      setError(failure instanceof Error ? failure.message : "The action failed. Nothing was resent.");
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run };
}
