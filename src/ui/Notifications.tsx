import { useEffect, useState } from "react";
import type { PhoneClient } from "../gateway/client.ts";
import type { DeviceCredential } from "../gateway/credential.ts";
import { androidApp } from "../gateway/computer.ts";
import { disablePush, enablePush, pushSupport, type PushSupport } from "../gateway/push.ts";
import { useAction } from "./hooks.ts";

/** Off until the user turns it on here and on the computer. A notification names its session and quotes the reply only when the computer's preview setting allows it. */
export function Notifications({ client, origin, credential }: { client: PhoneClient; origin: string; credential: DeviceCredential }) {
  const [support, setSupport] = useState<PushSupport | null>(null);
  const { busy, error, run } = useAction();
  useEffect(() => { pushSupport({ origin, credential }).then(setSupport, (failure: unknown) => { console.error("Checking notification support failed.", failure); setSupport({ state: "unsupported", via: null }); }); }, [origin, credential]);
  if (!support || support.state === "unsupported") return (
    <section className="notify" aria-label="Notifications">
      <h2>Notifications</h2>
      {support && <p className="hint">This browser cannot show notifications. On iPhone, add Moguri to your Home Screen first.</p>}
    </section>
  );
  const on = support.state === "on";
  // A shell that says how often it checks no longer holds a connection while the app is off screen. Older shells do, and say nothing.
  const checkMinutes = on && support.via === "android" ? androidApp()?.details?.backgroundCheckMinutes ?? null : null;
  return (
    <section className="notify" aria-label="Notifications">
      <h2>Notifications</h2>
      <button disabled={busy || support.state === "denied"} aria-pressed={on}
        onClick={() => void run(async () => setSupport(on ? await disablePush(client) : await enablePush(client, origin, credential)))}>
        {busy ? "Working…" : on ? "Notifications on" : "Turn on notifications"}
      </button>
      {checkMinutes !== null && <p className="hint">Notifications arrive at once while this app is open, and within about {checkMinutes} minutes otherwise (later while the phone is idle).</p>}
      {support.state === "denied" && <p className="hint">Notifications are blocked for this site. Allow them in your browser's site settings.</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
