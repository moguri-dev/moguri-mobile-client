import { useMoguri } from "@moguri-dev/sdk/react";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { PhoneClient } from "../gateway/client.ts";
import { clearCredential, loadCredential, type DeviceCredential } from "../gateway/credential.ts";
import { computerName } from "../gateway/computer.ts";
import { pushSupport, sessionFromHash } from "../gateway/push.ts";
import { ConnectionBanner } from "./ConnectionBanner.tsx";
import { Inbox } from "./Inbox.tsx";
import { Icon, IconButton } from "./Icon.tsx";
import { NewSession } from "./NewSession.tsx";
import { PairScreen } from "./PairScreen.tsx";
import { useSessionActions } from "./SessionActions.tsx";
import { SessionList } from "./SessionList.tsx";
import { loadSessionDefaults, saveSessionDefaults } from "./session-defaults.ts";
import { SessionScreen } from "./SessionScreen.tsx";
import { Settings } from "./Settings.tsx";
import { useResume } from "./hooks.ts";
import { inboxEntries, NO_FILTERS } from "./model.ts";
import { Tabs } from "./Tabs.tsx";

export function App() {
  const origin = location.origin;
  const [credential, setCredential] = useState<DeviceCredential | null>(() => loadCredential());
  const [notice, setNotice] = useState<string | null>(null);
  const forget = useCallback((message: string | null) => {
    // The saved defaults belong to this pairing; a later one starts from the computer's.
    if (credential) saveSessionDefaults(origin, credential.deviceId, null);
    clearCredential(); setNotice(message); setCredential(null);
  }, [origin, credential]);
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
  const [tab, setTab] = useState<"inbox" | "sessions">("inbox"), [screen, setScreen] = useState<"home" | "new" | "settings">("home");
  const [sessionId, setSessionId] = useState<string | null>(() => sessionFromHash(location.hash));
  useEffect(() => {
    // A tapped notification opens the app, or focuses it, on `#session=<id>`.
    const opened = () => { const id = sessionFromHash(location.hash); if (id) { setSessionId(id); setScreen("home"); history.replaceState(null, "", location.pathname + location.search); } };
    opened();
    window.addEventListener("hashchange", opened);
    return () => window.removeEventListener("hashchange", opened);
  }, []);
  const [filters, setFilters] = useState(NO_FILTERS);
  const answered = snapshot !== null;
  // An Android shell with notifications on gets this pairing again at every start, wherever the switch itself is shown.
  useEffect(() => { if (answered) pushSupport({ origin, credential }).catch((failure: unknown) => console.error("Refreshing the notification setup failed.", failure)); }, [answered, origin, credential]);
  useEffect(() => {
    client.onRevoked(onRefused);
    client.open();
    return () => client.disconnect();
  }, [client, onRefused]);
  // Back on screen and not connected: try at once instead of waiting out the pause between attempts.
  useResume((paused) => { if (paused || client.getState().status !== "connected") client.open(); });
  const session = sessionId ? snapshot?.sessions.find((candidate) => candidate.id === sessionId) ?? null : null;
  const left = useCallback((sessionIds: string[]) => setSessionId((open) => open !== null && sessionIds.includes(open) ? null : open), []);
  const actions = useSessionActions({ client, snapshot, onGone: left });
  // What an action did is said on the list it changed. Opening anything else takes the notice down.
  const home = screen === "home" && !session, noticed = actions.notice !== null, { dismiss } = actions;
  useEffect(() => { if (noticed && !home) dismiss(); }, [noticed, home, dismiss]);
  const banner = <ConnectionBanner status={status} error={error} link={link} stale={snapshot !== null} onRetry={() => client.open()} />;
  if (screen === "settings") return <>{banner}<Settings client={client} origin={origin} credential={credential} status={status} error={error} link={link} snapshot={snapshot} onBack={() => setScreen("home")} onForget={onForget} /></>;
  if (snapshot && session) return <>{banner}<SessionScreen key={session.id} client={client} origin={origin} deviceId={credential.deviceId} snapshot={snapshot} session={session} onOpenSession={setSessionId} onActions={actions.open}
    onBack={() => setSessionId(session.kind === "side" ? session.parentSessionId ?? null : null)} />{actions.sheets}</>;
  if (snapshot && screen === "new") return <>{banner}<NewSession client={client} snapshot={snapshot} saved={loadSessionDefaults(origin, credential.deviceId)} onBack={() => setScreen("home")} onCreated={(id) => { setScreen("home"); setSessionId(id); }} /></>;
  const unread = snapshot ? inboxEntries(snapshot).filter((entry) => !entry.attention.acknowledged).length : 0;
  return (
    <>
      {banner}
      <main className="home">
        <div className="top">
          <header className="bar">
            <div className="heading">
              <h1>Moguri</h1>
              <p className="status">{computerName().name}</p>
            </div>
            <div className="bar-actions">
              <IconButton icon="Settings" label="Settings" onClick={() => setScreen("settings")} />
              <button className="primary" disabled={!snapshot} onClick={() => setScreen("new")}><Icon name="Plus" /> New session</button>
            </div>
          </header>
          <Tabs label="Home" selected={tab} onSelect={setTab} tabs={[{ id: "inbox", label: <><Icon name="Inbox" /> Inbox{unread ? ` (${unread})` : ""}</> }, { id: "sessions", label: <><Icon name="Group" /> Sessions</> }]} />
        </div>
        {!snapshot ? <p className="empty">Your Inbox and sessions show here once your computer answers.</p>
          : tab === "inbox" ? <Inbox client={client} snapshot={snapshot} onOpen={setSessionId} /> : <SessionList snapshot={snapshot} filters={filters} onFilters={setFilters} onOpen={setSessionId} onActions={actions.open} />}
      </main>
      {actions.sheets}
      {actions.notice}
    </>
  );
}
