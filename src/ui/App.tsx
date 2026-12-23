import { useMoguri } from "@moguri-dev/sdk/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PhoneClient } from "../gateway/client.ts";
import { clearCredential, loadCredential, type DeviceCredential } from "../gateway/credential.ts";
import { computerName, openComputers } from "../gateway/computer.ts";
import { unpairDevice } from "../gateway/pairing.ts";
import { sessionFromHash } from "../gateway/push.ts";
import { Inbox } from "./Inbox.tsx";
import { NewSession } from "./NewSession.tsx";
import { Notifications } from "./Notifications.tsx";
import { PairScreen } from "./PairScreen.tsx";
import { SessionList } from "./SessionList.tsx";
import { SessionScreen } from "./SessionScreen.tsx";
import { useResume } from "./hooks.ts";
import { inboxEntries, NO_FILTERS } from "./model.ts";
import { Tabs } from "./Tabs.tsx";

export function App() {
  const origin = location.origin;
  const [credential, setCredential] = useState<DeviceCredential | null>(() => loadCredential());
  const [notice, setNotice] = useState<string | null>(null);
  const forget = useCallback((message: string | null) => { clearCredential(); setNotice(message); setCredential(null); }, []);
  const refused = useCallback((message: string, code: string) => {
    if (code === "device_revoked") return forget(message);
    // The stored credential stays: the right Moguri may answer the next time.
    setNotice(message);
    setCredential(null);
  }, [forget]);
  const retry = () => { setNotice(null); setCredential(loadCredential()); };
  if (!credential) return <PairScreen origin={origin} notice={notice} onRetry={loadCredential() ? retry : null} onPaired={(paired) => { setNotice(null); setCredential(paired); }} />;
  return <Connected key={credential.deviceId} origin={origin} credential={credential} onForget={forget} onRefused={refused} />;
}

function Connected({ origin, credential, onForget, onRefused }: { origin: string; credential: DeviceCredential; onForget: (notice: string | null) => void; onRefused: (message: string, code: string) => void }) {
  const client = useMemo(() => new PhoneClient(origin, credential), [origin, credential]);
  const { snapshot, status, error } = useMoguri(client);
  const [tab, setTab] = useState<"inbox" | "sessions">("inbox");
  const [sessionId, setSessionId] = useState<string | null>(() => sessionFromHash(location.hash));
  useEffect(() => {
    // A tapped notification opens the app, or focuses it, on `#session=<id>`.
    const opened = () => { const id = sessionFromHash(location.hash); if (id) { setSessionId(id); history.replaceState(null, "", location.pathname + location.search); } };
    opened();
    window.addEventListener("hashchange", opened);
    return () => window.removeEventListener("hashchange", opened);
  }, []);
  const [creating, setCreating] = useState(false), [filters, setFilters] = useState(NO_FILTERS);
  useEffect(() => {
    client.onRevoked(onRefused);
    client.connect().catch((failure: unknown) => console.error("Initial gateway connection failed; the client keeps retrying.", failure));
    return () => client.disconnect();
  }, [client, onRefused]);
  useResume(() => { client.resume().catch((failure: unknown) => console.error("Reconnecting after a pause failed; the client keeps retrying.", failure)); });
  const session = sessionId ? snapshot?.sessions.find((candidate) => candidate.id === sessionId) ?? null : null;
  const banner = status !== "connected" && (
    <p className={status === "connecting" ? "banner" : "banner offline"} role="status">
      {status === "connecting" ? "Connecting to Moguri…" : `Offline. ${error ?? ""} Your phone reaches Moguri only while your computer is awake, on your tailnet and has the phone gateway on.`}
    </p>
  );
  if (!snapshot) return <main className="loading">{banner || <p>Loading…</p>}</main>;
  if (session) return <>{banner}<SessionScreen key={session.id} client={client} snapshot={snapshot} session={session} onOpenSession={setSessionId}
    onBack={() => setSessionId(session.kind === "side" ? session.parentSessionId ?? null : null)} /></>;
  if (creating) return <>{banner}<NewSession client={client} snapshot={snapshot} onBack={() => setCreating(false)} onCreated={(id) => { setCreating(false); setSessionId(id); }} /></>;
  const { name: computer, switchable } = computerName();
  const unread = inboxEntries(snapshot).filter((entry) => !entry.attention.acknowledged).length;
  const unpair = async () => {
    if (!confirm(`Unpair this phone from ${computer}? You will need a new pairing code to reconnect.`)) return;
    client.disconnect();
    const confirmed = await unpairDevice(origin, credential);
    onForget(confirmed ? "This phone was unpaired." : "This phone forgot its credential, but Moguri did not confirm the revocation. Revoke it under Settings → Integrations → Phone on your computer.");
  };
  return (
    <>
      {banner}
      <main className="home">
        <div className="top">
          <header className="bar">
            <div className="heading">
              <h1>Moguri</h1>
              {switchable ? <button type="button" className="link computer" aria-label={`${computer}. Switch computer`} onClick={openComputers}>{computer} ▾</button> : <p className="status">{computer}</p>}
            </div>
            <div>
              <button className="link" onClick={() => void unpair()}>Unpair</button>
              <button className="primary" onClick={() => setCreating(true)}>New session</button>
            </div>
          </header>
          <Tabs label="Home" selected={tab} onSelect={setTab} tabs={[{ id: "inbox", label: `Inbox${unread ? ` (${unread})` : ""}` }, { id: "sessions", label: "Sessions" }]} />
        </div>
        <Notifications client={client} origin={origin} credential={credential} />
        {tab === "inbox" ? <Inbox client={client} snapshot={snapshot} onOpen={setSessionId} /> : <SessionList snapshot={snapshot} filters={filters} onFilters={setFilters} onOpen={setSessionId} />}
      </main>
    </>
  );
}
