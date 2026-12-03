import { useCallback, useState } from "react";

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
