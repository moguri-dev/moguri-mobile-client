import { sessionLocalFolder, type Session, type Snapshot, type TerminalState } from "@moguri-dev/sdk";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { PhoneClient } from "../gateway/client.ts";
import { useAction } from "./hooks.ts";
import { IconButton } from "./Icon.tsx";
import { appendChunk, shortenFolder, terminalView } from "./terminal-text.ts";

const LIVE: readonly TerminalState["status"][] = ["starting", "reattaching", "running"];
const FAST_MS = 600, IDLE_MS = 2000, ECHO_MS = 120;
/** `line` says what a key does with the text still in the input: send it first, drop it, or leave it. */
const KEYS = [
  { label: "Ctrl+C", data: "\u0003", line: "drop" }, { label: "Tab", data: "\t", line: "send" }, { label: "↑", data: "\u001b[A", line: "drop", spoken: "Previous command" },
  { label: "↓", data: "\u001b[B", line: "drop", spoken: "Next command" }, { label: "Esc", data: "\u001b", line: "keep" },
] as const satisfies readonly { label: string; data: string; line: "send" | "drop" | "keep"; spoken?: string }[];

/** The session's own user terminal: the same shell the computer shows, read and typed into from the phone. */
export function Terminal({ client, snapshot, session }: { client: PhoneClient; snapshot: Snapshot; session: Session }) {
  const terminal = snapshot.terminals.find((candidate) => candidate.sessionId === session.id && LIVE.includes(candidate.status)) ?? null;
  const open = useAction(), card = useRef<HTMLElement>(null), ruler = useRef<HTMLSpanElement>(null);
  const start = () => {
    // The shell wraps and redraws its prompt for this width, so it should be the phone's and not a desktop's.
    const character = (ruler.current?.getBoundingClientRect().width ?? 0) / 10, width = (card.current?.clientWidth ?? 0) - 42;
    const cols = character > 0 && width > 0 ? Math.min(120, Math.max(40, Math.floor(width / character))) : 80;
    return client.command({ type: "terminal.open", sessionId: session.id, cols, rows: 24 });
  };
  if (!terminal) {
    return (
      <section ref={card} className="card terminal" aria-label="Terminal">
        <p className="hint">Open a terminal in this session's folder on your computer. What you type runs there as you.</p>
        <button className="primary" disabled={open.busy} onClick={() => void open.run(start)}>{open.busy ? "Opening…" : "Open terminal"}</button>
        <span ref={ruler} className="ruler" aria-hidden="true">0000000000</span>
        {open.error && <p className="error" role="alert">{open.error}</p>}
      </section>
    );
  }
  return <LiveTerminal key={terminal.id} client={client} terminal={terminal} folder={sessionLocalFolder(session, snapshot).path ?? null} />;
}

function LiveTerminal({ client, terminal, folder }: { client: PhoneClient; terminal: TerminalState; folder: string | null }) {
  const [output, setOutput] = useState({ data: "", offset: 0 });
  const [readError, setReadError] = useState<string | null>(null);
  // `line` is still in the input. `sent` went to the shell, which has not shown it yet.
  const [line, setLine] = useState(""), [sent, setSent] = useState(""), [fullPaths, setFullPaths] = useState(false);
  const input = useAction(), close = useAction();
  const screen = useRef<HTMLPreElement>(null), readSoon = useRef<() => void>(() => {});
  useEffect(() => {
    const stop = new AbortController();
    let offset = 0, timer: ReturnType<typeof setTimeout> | undefined, reading = false, again = false;
    const read = async () => {
      let wait = IDLE_MS;
      reading = true;
      try {
        if (document.visibilityState !== "hidden") {
          const chunk = await client.readTerminal(terminal.id, offset, stop.signal);
          if (stop.signal.aborted) return;
          if (chunk.nextOffset !== offset) { wait = FAST_MS; setOutput((current) => appendChunk(current, chunk)); setSent(""); }
          offset = chunk.nextOffset;
          setReadError(null);
        }
      } catch (failure) {
        if (stop.signal.aborted) return;
        console.error("Reading the terminal failed; the next read retries.", failure);
        setReadError(failure instanceof Error ? failure.message : "The terminal could not be read.");
      }
      reading = false;
      timer = setTimeout(() => void read(), again ? ECHO_MS : wait);
      again = false;
    };
    // Typing is followed by a read at once, so the shell's answer does not wait for the idle interval.
    readSoon.current = () => { if (reading) { again = true; return; } clearTimeout(timer); timer = setTimeout(() => void read(), ECHO_MS); };
    void read();
    return () => { stop.abort(); clearTimeout(timer); };
  }, [client, terminal.id]);
  const view = useMemo(() => terminalView(output.data, { cols: terminal.cols, rows: terminal.rows }), [output.data, terminal.cols, terminal.rows]);
  const shown = (text: string) => fullPaths ? text : shortenFolder(text, folder), before = shown(view.before), after = shown(view.after);
  const shortened = !fullPaths && (before !== view.before || after !== view.after);
  useEffect(() => { const element = screen.current; if (element) element.scrollTop = element.scrollHeight; }, [before, after, line, sent]);
  const type = (data: string) => void input.run(async () => { await client.typeTerminal({ action: "input", terminalId: terminal.id, data }); readSoon.current(); });
  const submit = (event: FormEvent) => { event.preventDefault(); type(`${line}\r`); setSent(line); setLine(""); };
  const press = (key: (typeof KEYS)[number]) => {
    type(key.line === "send" ? `${line}${key.data}` : key.data);
    if (key.line === "send") setSent(line);
    if (key.line !== "keep") setLine("");
  };
  return (
    <section className="card terminal" aria-label="Terminal">
      <pre ref={screen} aria-label="Terminal output" tabIndex={0}>{before}<span className="typing">{sent}{line}</span><span className="cursor" aria-hidden="true">▏</span>{after}</pre>
      <form onSubmit={submit}>
        <input aria-label="Command" value={line} onChange={(event) => setLine(event.target.value)} placeholder="Type a command" autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false} enterKeyHint="send" />
        <button className="primary" type="submit" disabled={input.busy}>Run</button>
      </form>
      <div className="actions">
        {KEYS.map((key) => <button key={key.label} type="button" aria-label={"spoken" in key ? key.spoken : undefined} onClick={() => press(key)}>{key.label}</button>)}
        {(shortened || fullPaths) && <button type="button" aria-pressed={fullPaths} onClick={() => setFullPaths(!fullPaths)}>Full paths</button>}
        <IconButton icon="Close" label="Close" className="danger" disabled={close.busy} onClick={() => void close.run(() => client.command({ type: "terminal.close", terminalId: terminal.id }))} />
      </div>
      <p className="hint">Plain output only. Full-screen programs such as editors need the terminal on your computer.</p>
      {(input.error ?? close.error ?? readError) && <p className="error" role="alert">{input.error ?? close.error ?? readError}</p>}
    </section>
  );
}
