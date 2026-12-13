import type { Session, Snapshot, TerminalState } from "@moguri-dev/sdk";
import { useEffect, useRef, useState } from "react";
import type { PhoneClient } from "../gateway/client.ts";
import { useAction } from "./hooks.ts";
import { appendChunk, plainTerminal } from "./terminal-text.ts";

const LIVE: readonly TerminalState["status"][] = ["starting", "reattaching", "running"];
const FAST_MS = 600, IDLE_MS = 2000;
const KEYS = [["Ctrl+C", "\u0003"], ["Tab", "\t"], ["↑", "\u001b[A"], ["↓", "\u001b[B"], ["Esc", "\u001b"]] as const;

/** The session's own user terminal: the same shell the computer shows, read and typed into from the phone. */
export function Terminal({ client, snapshot, session }: { client: PhoneClient; snapshot: Snapshot; session: Session }) {
  const terminal = snapshot.terminals.find((candidate) => candidate.sessionId === session.id && LIVE.includes(candidate.status)) ?? null;
  const open = useAction();
  if (!terminal) {
    return (
      <section className="card" aria-label="Terminal">
        <p className="hint">Open a terminal in this session's folder on your computer. What you type runs there as you.</p>
        <button className="primary" disabled={open.busy} onClick={() => void open.run(() => client.command({ type: "terminal.open", sessionId: session.id, cols: 80, rows: 24 }))}>
          {open.busy ? "Opening…" : "Open terminal"}
        </button>
        {open.error && <p className="error" role="alert">{open.error}</p>}
      </section>
    );
  }
  return <LiveTerminal key={terminal.id} client={client} terminal={terminal} />;
}

function LiveTerminal({ client, terminal }: { client: PhoneClient; terminal: TerminalState }) {
  const [output, setOutput] = useState({ data: "", offset: 0 });
  const [readError, setReadError] = useState<string | null>(null);
  const [line, setLine] = useState("");
  const input = useAction(), close = useAction();
  const screen = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const stop = new AbortController();
    let offset = 0, timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      let wait = IDLE_MS;
      try {
        if (document.visibilityState !== "hidden") {
          const chunk = await client.readTerminal(terminal.id, offset, stop.signal);
          if (stop.signal.aborted) return;
          if (chunk.nextOffset !== offset) { wait = FAST_MS; setOutput((current) => appendChunk(current, chunk)); }
          offset = chunk.nextOffset;
          setReadError(null);
        }
      } catch (failure) {
        if (stop.signal.aborted) return;
        console.error("Reading the terminal failed; the next read retries.", failure);
        setReadError(failure instanceof Error ? failure.message : "The terminal could not be read.");
      }
      timer = setTimeout(() => void read(), wait);
    };
    void read();
    return () => { stop.abort(); clearTimeout(timer); };
  }, [client, terminal.id]);
  useEffect(() => { const element = screen.current; if (element) element.scrollTop = element.scrollHeight; }, [output.data]);
  const type = (data: string) => void input.run(() => client.typeTerminal({ action: "input", terminalId: terminal.id, data }));
  return (
    <section className="card terminal" aria-label="Terminal">
      <pre ref={screen} aria-label="Terminal output" tabIndex={0}>{plainTerminal(output.data) || " "}</pre>
      <form onSubmit={(event) => { event.preventDefault(); type(`${line}\r`); setLine(""); }}>
        <input aria-label="Command" value={line} onChange={(event) => setLine(event.target.value)} placeholder="Type a command" autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false} enterKeyHint="send" />
        <button className="primary" type="submit" disabled={input.busy}>Run</button>
      </form>
      <div className="actions">
        {KEYS.map(([label, data]) => <button key={label} type="button" onClick={() => type(data)}>{label}</button>)}
        <button type="button" className="danger" disabled={close.busy} onClick={() => void close.run(() => client.command({ type: "terminal.close", terminalId: terminal.id }))}>Close</button>
      </div>
      <p className="hint">Plain output only. Full-screen programs such as editors need the terminal on your computer.</p>
      {(input.error ?? close.error ?? readError) && <p className="error" role="alert">{input.error ?? close.error ?? readError}</p>}
    </section>
  );
}
