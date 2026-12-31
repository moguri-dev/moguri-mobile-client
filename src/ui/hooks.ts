import { useCallback, useEffect, useRef, useState } from "react";
import { refusalText } from "../gateway/refusals.ts";

const PAUSE_MS = 15_000;

/**
 * Calls back when the phone regains its network or shows the app again. `paused` says the connection may be dead without knowing it:
 * the network changed, or the app spent long enough in the background.
 */
export function useResume(onResume: (paused: boolean) => void): void {
  const latest = useRef(onResume);
  useEffect(() => { latest.current = onResume; });
  useEffect(() => {
    let hiddenAt: number | null = null;
    const online = () => latest.current(true);
    const visibility = () => {
      if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
      latest.current(hiddenAt !== null && Date.now() - hiddenAt >= PAUSE_MS);
      hiddenAt = null;
    };
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", visibility);
    return () => { window.removeEventListener("online", online); document.removeEventListener("visibilitychange", visibility); };
  }, []);
}

/** Whole seconds left until `at`, counted down once a second. Null without a time to wait for. */
export function useCountdown(at: number | null): number | null {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (at === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [at]);
  return at === null ? null : Math.max(0, Math.ceil((at - now) / 1000));
}

/** True once `active` has lasted `ms` without a break. */
export function useLasting(active: boolean, ms: number): boolean {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => setLasting(true), ms);
    return () => { clearTimeout(timer); setLasting(false); };
  }, [active, ms]);
  return active && lasting;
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
      setError(refusalText(failure));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run };
}

export interface PaneRead<T> { value: T | null; error: string | null; loading: boolean; reload: () => void }

/** Reads once per `key` and again on `reload`, which keeps the last value on screen until the new one arrives. A null `read` waits. */
export function useRead<T>(key: string, read: ((signal: AbortSignal) => Promise<T>) | null): PaneRead<T> {
  const [state, setState] = useState<{ key: string; value: T | null; error: string | null; loading: boolean }>({ key, value: null, error: null, loading: read !== null });
  const [round, setRound] = useState(0);
  const latest = useRef(read);
  useEffect(() => { latest.current = read; });
  const ready = read !== null;
  useEffect(() => {
    const current = latest.current;
    if (!current) return;
    const stop = new AbortController();
    setState((previous) => ({ key, value: previous.key === key ? previous.value : null, error: null, loading: true }));
    current(stop.signal).then((value) => { if (!stop.signal.aborted) setState({ key, value, error: null, loading: false }); }, (failure: unknown) => {
      if (stop.signal.aborted) return;
      console.error("Reading a session pane failed.", failure);
      setState((previous) => ({ ...previous, key, error: failure instanceof Error && failure.message ? failure.message : "Moguri could not read this.", loading: false }));
    });
    return () => stop.abort();
  }, [key, round, ready]);
  const reload = useCallback(() => setRound((value) => value + 1), []);
  return state.key === key ? { value: state.value, error: state.error, loading: state.loading, reload } : { value: null, error: null, loading: ready, reload };
}

/** Calls back on an interval while `active` and the page is visible. */
export function useWhile(active: boolean, intervalMs: number, callback: () => void): void {
  const latest = useRef(callback);
  useEffect(() => { latest.current = callback; });
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => { if (document.visibilityState !== "hidden") latest.current(); }, intervalMs);
    return () => clearInterval(timer);
  }, [active, intervalMs]);
}
