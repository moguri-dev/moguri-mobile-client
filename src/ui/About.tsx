import type { ClientState, Snapshot } from "@moguri-dev/sdk";
import type { LinkState } from "../gateway/client.ts";
import { androidAbout, androidApp, computerName } from "../gateway/computer.ts";
import { aboutFacts, aboutText, protocolAdvice } from "./about.ts";
import { CopyButton } from "./CopyButton.tsx";

/** Which versions are in play, for checking an update and for bug reports. It needs no snapshot, so it also opens while offline. */
export function About({ status, error, link, snapshot, onBack }: { status: ClientState["status"]; error: string | null; link: LinkState; snapshot: Snapshot | null; onBack: () => void }) {
  const facts = aboutFacts({ computer: computerName().name, address: location.host, android: androidApp(), status, error, link, userAgent: navigator.userAgent,
    hostVersions: snapshot ? snapshot.hostVersions : null });
  const advice = protocolAdvice(link.computerProtocol), openAndroidAbout = androidAbout();
  return (
    <main className="about">
      <header className="bar">
        <button className="link" onClick={onBack} aria-label="Back to list">‹ Back</button>
        <div className="heading"><h1>About</h1></div>
      </header>
      {advice && <p className="notice" role="status">{advice}</p>}
      <section aria-label="Versions">
        <dl className="facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd className="path">{value}</dd></div>)}</dl>
      </section>
      <div className="actions">
        <CopyButton className="primary" text={aboutText(facts)} label="Copy details" idle="Copy details" />
        <button type="button" onClick={() => location.reload()}>Reload app</button>
        {openAndroidAbout && <button type="button" onClick={openAndroidAbout}>About the Android app</button>}
      </div>
      <p className="hint">Copy details copies these lines for a bug report. They name your computer and its address, so read them before posting in public.</p>
    </main>
  );
}
