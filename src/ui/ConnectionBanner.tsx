import type { ClientState } from "@moguri-dev/sdk";
import type { LinkState } from "../gateway/client.ts";
import { computerName, openComputers } from "../gateway/computer.ts";
import { clockTime, protocolAdvice } from "./about.ts";
import { useLasting } from "./hooks.ts";

const SLOW_MS = 8000;
const REACH = "Your phone reaches Moguri only while your computer is awake, on your tailnet and has the phone gateway on.";

/**
 * Says what the connection is doing above whatever screen is open, and always offers a way on: try again, switch computer in the Android
 * shell, or reload when the two sides speak different protocol versions. `stale` means a snapshot from before the outage is still on screen.
 */
export function ConnectionBanner({ status, error, link, stale, onRetry }: {
  status: ClientState["status"]; error: string | null; link: LinkState; stale: boolean; onRetry: () => void;
}) {
  // The first attempt has no failure to report yet. Later ones keep the last failure on screen instead of flickering between two messages.
  const connecting = status !== "connected" && !error && (status === "connecting" || link.attempting);
  const slow = useLasting(connecting, SLOW_MS);
  if (status === "connected") return error ? <div className="banner"><p role="status">{error}</p></div> : null;
  const advice = protocolAdvice(link.computerProtocol), { switchable } = computerName();
  const seen = stale && link.snapshotAt !== null ? ` What you see is from ${clockTime(link.snapshotAt)} and may be out of date.` : "";
  return (
    <div className={connecting ? "banner" : "banner offline"}>
      <p role="status">
        {connecting ? `Connecting to Moguri…${slow ? " This is taking a while: your computer may be asleep or off your tailnet." : ""}`
          : `Offline. ${advice ?? `${error ?? "Moguri is not connected."} ${REACH}`}${seen}${link.attempting ? " Trying again now." : link.retrying && !advice ? " Trying again automatically." : ""}`}
      </p>
      <div className="actions">
        <button type="button" onClick={onRetry}>Try again</button>
        {advice && <button type="button" onClick={() => location.reload()}>Reload app</button>}
        {switchable && <button type="button" onClick={openComputers}>Switch computer</button>}
      </div>
    </div>
  );
}
