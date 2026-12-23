import { useState, type FormEvent } from "react";
import { saveCredential, type DeviceCredential } from "../gateway/credential.ts";
import { normalizePairingCode, pairDevice, pairingCodeFromHash } from "../gateway/pairing.ts";
import { useAction } from "./hooks.ts";

export function PairScreen({ origin, notice, onRetry, onPaired }: { origin: string; notice: string | null; onRetry: (() => void) | null; onPaired: (credential: DeviceCredential) => void }) {
  const [code, setCode] = useState(() => pairingCodeFromHash(location.hash) ?? "");
  const [name, setName] = useState("My phone");
  const { busy, error, run } = useAction();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const credential = await pairDevice(origin, code, name);
      saveCredential(credential);
      history.replaceState(null, "", location.pathname);
      onPaired(credential);
    });
  };
  const valid = normalizePairingCode(code) !== null;
  return (
    <main className="pair">
      <img src="/icon.svg" alt="" width="96" height="77" />
      <h1>Pair this phone with Moguri</h1>
      {notice && <p className="notice" role="status">{notice}</p>}
      {onRetry && <>
        <p>This phone kept its pairing. If you did not unpair it, check that the right Moguri is running and that Tailscale uses the right account, then try again.</p>
        <button type="button" onClick={onRetry}>Try again</button>
      </>}
      <p>Get a code on your computer. It expires after five minutes and works once.</p>
      <ul>
        <li><strong>Moguri desktop app:</strong> <strong>Settings → Integrations → Phone</strong>, then <strong>Pair a phone</strong>.</li>
        <li><strong>Moguri TUI:</strong> run <code>/phone pair</code>.</li>
      </ul>
      <form onSubmit={submit}>
        <label>Pairing code
          <input value={code} onChange={(event) => setCode(event.target.value)} autoComplete="one-time-code" autoCapitalize="characters" inputMode="text" placeholder="ABCD-2345" required />
        </label>
        <label>Name for this phone
          <input value={name} onChange={(event) => setName(event.target.value)} maxLength={64} />
        </label>
        <button type="submit" className="primary" disabled={busy || !valid}>{busy ? "Pairing…" : "Pair"}</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      <p className="hint">A paired phone can read sessions, send and steer prompts, stop work and answer questions or approvals. It cannot change settings, permissions, credentials or autonomy.</p>
    </main>
  );
}
