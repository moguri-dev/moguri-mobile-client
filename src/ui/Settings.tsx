import type { ClientState, Controls, Snapshot } from "@moguri-dev/sdk";
import { useMemo, useState } from "react";
import type { LinkState, PhoneClient } from "../gateway/client.ts";
import { computerName, openComputers } from "../gateway/computer.ts";
import type { DeviceCredential } from "../gateway/credential.ts";
import { unpairDevice } from "../gateway/pairing.ts";
import { About } from "./About.tsx";
import { Accounts } from "./Accounts.tsx";
import { startupControls } from "./controls.ts";
import { IconButton } from "./Icon.tsx";
import { isKupo } from "./model.ts";
import { Notifications } from "./Notifications.tsx";
import { Options } from "./Options.tsx";
import { loadSessionDefaults, savedControls, savedFrom, saveSessionDefaults, type SavedDefaults } from "./session-defaults.ts";
import { NEW_SESSION_KUPO_NOTE, OptionsLine, optionRows, OptionsSheet } from "./SessionOptions.tsx";

/** What belongs to this phone and its pairing. It opens without a snapshot, so unpairing and About also work while offline. */
export function Settings({ client, origin, credential, status, error, link, snapshot, onBack, onForget }: {
  client: PhoneClient; origin: string; credential: DeviceCredential; status: ClientState["status"]; error: string | null; link: LinkState; snapshot: Snapshot | null;
  onBack: () => void; onForget: (notice: string) => void;
}) {
  const { name: computer, switchable } = computerName();
  const unpair = async () => {
    if (!confirm(`Unpair this phone from ${computer}? You will need a new pairing code to reconnect.`)) return;
    client.disconnect();
    const confirmed = await unpairDevice(origin, credential);
    onForget(confirmed ? "This phone was unpaired." : "This phone forgot its credential, but Moguri did not confirm the revocation. Revoke it under Settings → Integrations → Phone on your computer.");
  };
  return (
    <main className="settings">
      <header className="bar">
        <IconButton icon="Back" label="Back to list" className="link" onClick={onBack} />
        <div className="heading"><h1>Settings</h1></div>
      </header>
      <section aria-label="Computer">
        <h2>Computer</h2>
        <p className="path">{computer}</p>
        <div className="actions">
          {switchable && <button type="button" onClick={openComputers}>Switch computer</button>}
          <button type="button" className="danger" onClick={() => void unpair()}>Unpair</button>
        </div>
        <p className="hint">Unpairing makes this phone forget your computer. You need a new pairing code to connect again.</p>
      </section>
      <Notifications client={client} origin={origin} credential={credential} />
      <section aria-label="New sessions">
        <h2>New sessions</h2>
        {snapshot ? <NewSessionDefaults snapshot={snapshot} origin={origin} deviceId={credential.deviceId} />
          : <p className="hint">This needs your computer. It shows here once your computer answers.</p>}
      </section>
      <Accounts snapshot={snapshot} />
      <About status={status} error={error} link={link} snapshot={snapshot} />
    </main>
  );
}

/** Whether new sessions start with the computer's defaults or with a choice kept on this phone. Nothing here is sent to the computer. */
function NewSessionDefaults({ snapshot, origin, deviceId }: { snapshot: Snapshot; origin: string; deviceId: string }) {
  const [saved, setSaved] = useState<SavedDefaults | null>(() => loadSessionDefaults(origin, deviceId));
  const [picking, setPicking] = useState(false), [error, setError] = useState<string | null>(null);
  const general = useMemo(() => startupControls(snapshot, null), [snapshot]);
  const custom = useMemo(() => saved && savedControls(snapshot, general, saved), [snapshot, general, saved]);
  const save = (controls: Controls | null) => {
    const next = controls && savedFrom(controls);
    try {
      saveSessionDefaults(origin, deviceId, next);
      setSaved(next);
      setError(null);
    } catch (failure) {
      console.error("Saving the defaults for new sessions on this phone failed.", failure);
      setError("This phone could not save your choice. Its storage may be full or blocked for this site.");
    }
  };
  return (
    <>
      <div role="radiogroup" aria-label="Defaults for new sessions">
        <label className="choice"><input type="radio" name="new-session-defaults" checked={!custom} onChange={() => save(null)} />Same as on your computer</label>
        <label className="choice"><input type="radio" name="new-session-defaults" checked={!!custom} onChange={() => save(general)} />Custom</label>
      </div>
      {custom ? <OptionsLine label="Your defaults on this phone" rows={optionRows(snapshot, custom.controls)} onChange={() => setPicking(true)} />
        : <Options label="Defaults on your computer" rows={optionRows(snapshot, general)} />}
      {custom?.notes.map((note) => <p key={note} className="notice" role="status">{note}</p>)}
      {error && <p className="error" role="alert">{error}</p>}
      <p className="hint">{custom ? "Kept on this phone only. Your computer's settings do not change, and you can still pick other options for one session when you start it."
        : "New sessions start with the defaults set on your computer."}</p>
      {custom && picking && <OptionsSheet snapshot={snapshot} controls={custom.controls} routing={null} busy={false} error={null} locked={null} onChange={save} onClose={() => setPicking(false)}
        kupoNote={isKupo(snapshot, custom.controls.modelId) ? NEW_SESSION_KUPO_NOTE : null} />}
    </>
  );
}
