import { useMoguri } from "@moguri-dev/sdk/react";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { PhoneClient } from "../gateway/client.ts";
import { clearCredential, loadCredential, type DeviceCredential } from "../gateway/credential.ts";
import { computerName, openComputers } from "../gateway/computer.ts";
import { unpairDevice } from "../gateway/pairing.ts";
import { sessionFromHash } from "../gateway/push.ts";
import { About } from "./About.tsx";
import { ConnectionBanner } from "./ConnectionBanner.tsx";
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
  const link = useSyncExternalStore(client.subscribeLink, client.getLink);
  const [tab, setTab] = useState<"inbox" | "sessions">("inbox"), [screen, setScreen] = useState<"home" | "new" | "about">("home");
  const [sessionId, setSessionId] = useState<string | null>(() => sessionFromHash(location.hash));
  useEffect(() => {
    // A tapped notification opens the app, or focuses it, on `#session=<id>`.
    const opened = () => { const id = sessionFromHash(location.hash); if (id) { setSessionId(id); setScreen("home"); history.replaceState(null, "", location.pathname + location.search); } };
    opened();
    window.addEventListener("hashchange", opened);
    return () => window.removeEventListener("hashchange", opened);
  }, []);
  const [filters, setFilters] = useState(NO_FILTERS);
  useEffect(() => {
    client.onRevoked(onRefused);
    client.open();
    return () => client.disconnect();
  }, [client, onRefused]);
  // Back on screen and not connected: try at once instead of waiting out the pause between attempts.
  useResume((paused) => { if (paused || client.getState().status !== "connected") client.open(); });
  const session = sessionId ? snapshot?.sessions.find((candidate) => candidate.id === sessionId) ?? null : null;
  const banner = <ConnectionBanner status={status} error={error} link={link} stale={snapshot !== null} onRetry={() => client.open()} />;
  if (screen === "about") return <>{banner}<About status={status} error={error} link={link} snapshot={snapshot} onBack={() => setScreen("home")} /></>;
  if (snapshot && session) return <>{banner}<SessionScreen key={session.id} client={client} snapshot={snapshot} session={session} onOpenSession={setSessionId}
    onBack={() => setSessionId(session.kind === "side" ? session.parentSessionId ?? null : null)} /></>;
  if (snapshot && screen === "new") return <>{banner}<NewSession client={client} snapshot={snapshot} onBack={() => setScreen("home")} onCreated={(id) => { setScreen("home"); setSessionId(id); }} /></>;
  const { name: computer, switchable } = computerName();
  const unread = snapshot ? inboxEntries(snapshot).filter((entry) => !entry.attention.acknowledged).length : 0;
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
              <button className="primary" disabled={!snapshot} onClick={() => setScreen("new")}>New session</button>
            </div>
          </header>
          <div className="tabs-row">
            <Tabs label="Home" selected={tab} onSelect={setTab} tabs={[{ id: "inbox", label: `Inbox${unread ? ` (${unread})` : ""}` }, { id: "sessions", label: "Sessions" }]} />
            <button className="link" onClick={() => setScreen("about")}>About</button>
          </div>
        </div>
        {snapshot ? <>
          <Notifications client={client} origin={origin} credential={credential} />
          {tab === "inbox" ? <Inbox client={client} snapshot={snapshot} onOpen={setSessionId} /> : <SessionList snapshot={snapshot} filters={filters} onFilters={setFilters} onOpen={setSessionId} />}
        </> : <p className="empty">Your Inbox and sessions show here once your computer answers.</p>}
      </main>
    </>
  );
}
