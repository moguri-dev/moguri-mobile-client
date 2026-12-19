import type { PaneRead } from "../hooks.ts";

/** The loading line or the error of a pane read. The last value stays on screen next to an error. */
export function PaneStatus({ read, loading }: { read: Pick<PaneRead<unknown>, "value" | "error" | "loading" | "reload">; loading: string }) {
  if (read.error) return <p className="error" role="alert">{read.error} <button type="button" className="link" onClick={read.reload}>Try again</button></p>;
  return read.loading && read.value === null ? <p className="hint" role="status">{loading}</p> : null;
}
