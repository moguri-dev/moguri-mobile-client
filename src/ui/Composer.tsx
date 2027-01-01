import { DraftEditor, oneChatCommandProblem, oneChatCommands, type Session } from "@moguri-dev/sdk";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ClipboardEvent, type ReactNode } from "react";
import type { PhoneClient } from "../gateway/client.ts";
import { checkRoom, FILE_LIMITS, longPaste } from "../gateway/files.ts";
import { sendPrompt } from "../gateway/send.ts";
import { AttachButtons, AttachmentList, PickingNotes, usePicking } from "./Attachments.tsx";
import { CommandHints } from "./CommandHints.tsx";
import { useAction } from "./hooks.ts";
import { IconButton } from "./Icon.tsx";
import { isBusy } from "./model.ts";

/** Text to put into the composer from outside it, such as an Ask Moguri starter. A new object fills it again. */
export interface Fill { text: string }

/** `oneChat` makes this the one chat's box: every message is routed on its own, and only its short list of commands can be sent. */
export function Composer({ client, session, options, fill, onSent, oneChat }: { client: PhoneClient; session: Session; options: ReactNode; fill: Fill | null; onSent?: () => void; oneChat?: { suggestions: string[] } }) {
  // One editor per session; the SDK editor guards concurrent desktop edits and never resends an unconfirmed prompt.
  const editor = useMemo(() => new DraftEditor(client, session.id, session.draft), [client, session.id]);
  useEffect(() => () => {
    // Leaving within the autosave delay would otherwise drop the last words typed.
    editor.flush().catch((failure: unknown) => console.error("The draft could not be saved while leaving the session.", failure));
    editor.dispose();
  }, [editor]);
  useEffect(() => { editor.receive(session.draft); }, [editor, session.draft]);
  const state = useSyncExternalStore(editor.subscribe, editor.getState);
  const prompt = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!fill) return;
    editor.edit(fill.text);
    prompt.current?.focus();
  }, [editor, fill]);
  const { busy, error, run } = useAction();
  const picking = usePicking((data, name) => editor.attach({ kind: "upload", data, name }), state.attachments, state.pendingAttachments.length);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const paste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    setPasteError(null);
    const files = [...event.clipboardData.files], text = event.clipboardData.getData("text/plain");
    // Copied text often comes with a picture of itself; the text is what was meant.
    if (files.length && !text) { event.preventDefault(); picking.pick(files); return; }
    if (!longPaste(text)) return;
    // Long text becomes an attached file, as on the computer. It is taken out of the paste so it never lands in the text box as well.
    event.preventDefault();
    const tooLarge = new Blob([text]).size > FILE_LIMITS.textBytes ? "That text is longer than 50 lines and larger than 128 KiB, so it can be neither typed in nor attached. Paste a shorter part." : null;
    const reason = tooLarge ?? checkRoom(state.attachments, state.pendingAttachments.length + 1, []);
    if (reason) { setPasteError(reason); return; }
    const { selectionStart, selectionEnd } = event.currentTarget;
    // A refused paste is back in the text box with the editor's own error, so only the code is logged.
    editor.paste(text, selectionStart, selectionEnd).catch((failure: unknown) => console.error("Pasted text was not attached.", failure instanceof Error && "code" in failure ? failure.code : "no code"));
  };
  const busySession = !oneChat && isBusy(session), problem = oneChat ? oneChatCommandProblem(state.text) : null, pending = state.pendingAttachments.length > 0;
  const send = (delivery: "auto" | "steer" | "queue") => void run(() => sendPrompt(client, editor, delivery)).then((sent) => { if (sent) { picking.clear(); onSent?.(); } });
  const blocked = busy || pending || problem !== null || !state.text.trim() && !state.attachments.length;
  return (
    <section className="composer" aria-label="Composer">
      {options}
      {oneChat && !state.text && !state.attachments.length && oneChat.suggestions.length > 0 && <div className="starters" role="group" aria-label="Suggestions">{oneChat.suggestions.map((text) => <button key={text} type="button" onClick={() => editor.edit(text)}>{text}</button>)}</div>}
      {oneChat && <CommandHints text={state.text} commands={oneChatCommands()} problem={problem} onPick={(text) => { editor.edit(text); prompt.current?.focus(); }} />}
      <AttachmentList attachments={state.attachments} pending={state.pendingAttachments} disabled={busy}
        onRemove={(attachment) => editor.edit(state.text, state.attachments.filter((entry) => entry.id !== attachment.id))} onCancel={(entry) => editor.cancelAttachment(entry.id)} />
      <PickingNotes refused={pasteError ? [...picking.refused, pasteError] : picking.refused} notes={picking.notes} />
      <textarea ref={prompt} value={state.text} onChange={(event) => editor.edit(event.target.value)} onPaste={paste} placeholder={oneChat ? "Ask for anything, in any project" : busySession ? "Steer or queue a prompt" : "Message Moguri"} rows={3} aria-label="Prompt" />
      <div className="actions">
        <AttachButtons disabled={busy} onFiles={picking.pick} />
        {busySession ? (
          <>
            <button className="primary" disabled={blocked} onClick={() => send("steer")}>Steer</button>
            <button disabled={blocked} onClick={() => send("queue")}>Queue</button>
          </>
        ) : <IconButton icon="Send" label="Send" className="primary" disabled={blocked} onClick={() => send("auto")} />}
      </div>
      {pending && <p className="hint" role="status">Sending waits until every attachment is ready. Cancel one to send without it.</p>}
      {busy && <p className="hint" role="status">Sending…</p>}
      {state.conflict && (
        <p className="error" role="alert">{state.error} <button className="link" onClick={() => editor.reload()}>Use theirs</button> <button className="link" onClick={() => void editor.keepMine()}>Keep mine</button></p>
      )}
      {!state.conflict && (error ?? state.error) && <p className="error" role="alert">{error ?? state.error}</p>}
    </section>
  );
}
