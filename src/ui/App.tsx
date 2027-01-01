import { useMoguri } from "@moguri-dev/sdk/react";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { PhoneClient } from "../gateway/client.ts";
import { clearCredential, loadCredential, type DeviceCredential } from "../gateway/credential.ts";
import { computerName } from "../gateway/computer.ts";
import { clearSavedState, loadSavedState, StateSaver, type SavedState } from "../gateway/saved-state.ts";
import { externalFromHash, pushSupport, sessionFromHash } from "../gateway/push.ts";
import { oneChatEnabled, waitingExternalApprovals } from "@moguri-dev/sdk";
import { ConnectionBanner } from "./ConnectionBanner.tsx";
import { ExternalList, ExternalRequests, ExternalScreen, hasExternal } from "./External.tsx";
import { FavoriteModelsProvider } from "./favorites.tsx";
import { ContinueAll } from "./Interrupted.tsx";
import { Inbox } from "./Inbox.tsx";
import { Icon, IconButton } from "./Icon.tsx";
import { NewSession } from "./NewSession.tsx";
import { OneChat } from "./OneChat.tsx";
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
    void clearSavedState();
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
  const { snapshot: live, status, error } = useMoguri(client);
  const [saved, setSaved] = useState<SavedState | null>(null);
  // Until the computer answers, the screens show what it sent last time. The banner says how old that is.
  const snapshot = live ?? saved?.snapshot ?? null;
  const link = useSyncExternalStore(client.subscribeLink, client.getLink);
  const [tab, setTab] = useState<"one" | "inbox" | "sessions" | "external" | null>(null), [screen, setScreen] = useState<"home" | "new" | "settings">("home");
  const [sessionId, setSessionId] = useState<string | null>(() => sessionFromHash(location.hash));
  const [externalId, setExternalId] = useState<string | null>(() => externalFromHash(location.hash));
  useEffect(() => {
    // A tapped notification opens the app, or focuses it, on `#session=<id>`, or on `#external=<id>` for a session started outside Moguri.
    const opened = () => {
      const id = sessionFromHash(location.hash), external = id ? null : externalFromHash(location.hash);
      if (!id && !external) return;
      setSessionId(id); setExternalId(external); setScreen("home");
      history.replaceState(null, "", location.pathname + location.search);
    };
    opened();
    window.addEventListener("hashchange", opened);
    return () => window.removeEventListener("hashchange", opened);
  }, []);
  const [filters, setFilters] = useState(NO_FILTERS);
  const answered = live !== null;
  // An Android shell with notifications on gets this pairing again at every start, wherever the switch itself is shown.
  useEffect(() => { if (answered) pushSupport({ origin, credential }).catch((failure: unknown) => console.error("Refreshing the notification setup failed.", failure)); }, [answered, origin, credential]);
  useEffect(() => {
    client.onRevoked(onRefused);
    client.open();
    return () => client.disconnect();
  }, [client, onRefused]);
  useEffect(() => {
    let current = true;
    void loadSavedState(origin, credential).then((state) => { if (current) setSaved(state); });
    return () => { current = false; };
  }, [origin, credential]);
  const saver = useMemo(() => new StateSaver(origin, credential), [origin, credential]);
  useEffect(() => { if (live) saver.offer(live); }, [live, saver]);
  useEffect(() => {
    // The last moment a phone promises to run anything before it may close the app.
    const hidden = () => { if (document.visibilityState === "hidden") saver.flush(); };
    document.addEventListener("visibilitychange", hidden);
    return () => { document.removeEventListener("visibilitychange", hidden); saver.stop(); };
  }, [saver]);
  // Back on screen and not connected: try at once instead of waiting out the pause between attempts.
  useResume((paused) => { if (paused || client.getState().status !== "connected") client.open(); });
  const session = sessionId ? snapshot?.sessions.find((candidate) => candidate.id === sessionId) ?? null : null;
  const left = useCallback((sessionIds: string[]) => setSessionId((open) => open !== null && sessionIds.includes(open) ? null : open), []);
  const actions = useSessionActions({ client, snapshot, onGone: left });
  // What an action did is said on the list it changed. Opening anything else takes the notice down.
  const external = externalId ? snapshot?.external?.sessions.find((candidate) => candidate.id === externalId) ?? null : null;
  const home = screen === "home" && !session && !external, noticed = actions.notice !== null, { dismiss } = actions;
  useEffect(() => { if (noticed && !home) dismiss(); }, [noticed, home, dismiss]);
  const banner = <ConnectionBanner status={status} error={error} link={link} seenAt={live ? link.snapshotAt : saved?.savedAt ?? null} onRetry={() => client.open()} />;
  const unread = snapshot ? inboxEntries(snapshot).filter((entry) => !entry.attention.acknowledged).length + waitingExternalApprovals(snapshot).length : 0;
  const externals = snapshot !== null && hasExternal(snapshot), oneChat = snapshot !== null && oneChatEnabled(snapshot);
  // While the computer is in one chat mode, that chat is where the phone starts too.
  const shownTab = tab === null ? oneChat ? "one" : "inbox" : tab === "external" && !externals || tab === "one" && !oneChat ? "inbox" : tab;
  const openSession = (id: string) => { setExternalId(null); setSessionId(id); };
  const page = screen === "settings" ? <Settings client={client} origin={origin} credential={credential} status={status} error={error} link={link} snapshot={snapshot} onBack={() => setScreen("home")} onForget={onForget} />
    : snapshot && session ? <><SessionScreen key={session.id} client={client} origin={origin} deviceId={credential.deviceId} snapshot={snapshot} session={session} onOpenSession={setSessionId} onActions={actions.open}
      onBack={() => setSessionId(session.kind === "side" ? session.parentSessionId ?? null : null)} />{actions.sheets}</>
    : snapshot && external ? <ExternalScreen key={external.id} client={client} origin={origin} deviceId={credential.deviceId} snapshot={snapshot} session={external} onBack={() => setExternalId(null)} />
    : live && screen === "new" ? <NewSession client={client} snapshot={live} saved={loadSessionDefaults(origin, credential.deviceId)} onBack={() => setScreen("home")} onCreated={(id) => { setScreen("home"); openSession(id); }} />
    : <>
      <main className={shownTab === "one" ? "home session" : "home"}>
        <div className="top">
          <header className="bar">
            <div className="heading">
              <h1>Moguri</h1>
              <p className="status">{computerName().name}</p>
            </div>
            <div className="bar-actions">
              <IconButton icon="Settings" label="Settings" onClick={() => setScreen("settings")} />
              <button className="primary" disabled={!live} onClick={() => setScreen("new")}><Icon name="Plus" /> New session</button>
            </div>
          </header>
          <Tabs label="Home" selected={shownTab} onSelect={setTab} tabs={[...(oneChat ? [{ id: "one" as const, label: <><Icon name="Comment" /> One chat</> }] : []), { id: "inbox", label: <><Icon name="Inbox" /> Inbox{unread ? ` (${unread})` : ""}</> }, { id: "sessions", label: <><Icon name="Group" /> Sessions</> },
            ...(externals ? [{ id: "external" as const, label: <><Icon name="External" /> External</> }] : [])]} />
        </div>
        {!snapshot ? <p className="empty">Your Inbox and sessions show here once your computer answers.</p>
          : shownTab === "one" ? <OneChat client={client} snapshot={snapshot} live={live !== null} onOpen={openSession} />
          : shownTab === "inbox" ? <><ExternalRequests snapshot={snapshot} onOpen={setExternalId} /><Inbox client={client} snapshot={snapshot} onOpen={openSession} quiet={waitingExternalApprovals(snapshot).length > 0} /></>
          : shownTab === "external" ? <ExternalList snapshot={snapshot} onOpen={setExternalId} />
          : <><ContinueAll client={client} snapshot={snapshot} /><SessionList snapshot={snapshot} filters={filters} onFilters={setFilters} onOpen={openSession} onActions={actions.open} /></>}
      </main>
      {actions.sheets}
      {actions.notice}
    </>;
  return <FavoriteModelsProvider client={client} snapshot={snapshot}>{banner}{page}</FavoriteModelsProvider>;
}
