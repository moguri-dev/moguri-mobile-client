import type { QueueItem, Session } from "@moguri-dev/sdk";
import { useState } from "react";
import type { PhoneClient } from "../gateway/client.ts";
import { useAction } from "./hooks.ts";
import { canEditQueued, movedQueue } from "./model.ts";

interface Edit { id: string; original: string; text: string }

export function Queue({ client, session }: { client: PhoneClient; session: Session }) {
  const { busy, error, run } = useAction();
  const [edit, setEdit] = useState<Edit | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const { id: sessionId, queue, queueRevision: expectedRevision } = session;
  const copy = (id: string, text: string) => void run(async () => {
    setCopied(null);
    try { await navigator.clipboard.writeText(text); }
    catch (cause) { throw new Error("This browser did not allow copying. Select the text and copy it instead.", { cause }); }
    setCopied(id);
  });
  const move = (item: QueueItem, offset: -1 | 1) => void run(() => client.command({ type: "queue.reorder", sessionId, messageIds: movedQueue(queue, item.id, offset), expectedRevision }));
  const remove = (item: QueueItem) => {
    const preview = item.text.length > 80 ? `${item.text.slice(0, 80)}…` : item.text;
    if (!confirm(`Delete this queued prompt? It cannot be restored.\n\n${preview}`)) return;
    void run(() => client.command({ type: "queue.remove", sessionId, messageId: item.id, expectedRevision }));
  };
  const save = ({ id, text }: Edit) => void run(async () => {
    await client.command({ type: "queue.edit", sessionId, messageId: id, text, expectedRevision });
    setEdit(null);
  });
  const edited = edit && queue.find((item) => item.id === edit.id);
  if (!queue.length && !edit) return null;
  return (
    <section className="card" aria-label="Queued prompts">
      <h2>Queued</h2>
      {edit && !edited && (
        <div className="queued">
          <p className="error" role="alert">This prompt was sent or removed while you edited it. Your text was not used.</p>
          <p className="text">{edit.text}</p>
          <div className="actions">
            <button disabled={busy} onClick={() => copy(edit.id, edit.text)}>{copied === edit.id ? "Copied" : "Copy"}</button>
            <button onClick={() => setEdit(null)}>Discard</button>
          </div>
        </div>
      )}
      <ol className="queue">
        {queue.map((item, index) => (
          <li key={item.id} className="queued">
            {edit?.id === item.id ? (
              <>
                <textarea aria-label="Edit queued prompt" rows={4} value={edit.text} onChange={(event) => setEdit({ ...edit, text: event.target.value })} />
                {item.text !== edit.original && item.text !== edit.text && <p className="error" role="alert">This prompt changed elsewhere while you edited it. Saving replaces it: {item.text}</p>}
                <div className="actions">
                  <button className="primary" disabled={busy || !edit.text.trim() && !item.attachments.length || edit.text === item.text} onClick={() => save(edit)}>Save</button>
                  <button disabled={busy} onClick={() => setEdit(null)}>Cancel</button>
                </div>
              </>
            ) : (
              <>
                <p className="text">{item.held ? "Held · " : ""}{item.text}</p>
                <div className="actions">
                  <button disabled={busy} onClick={() => void run(() => client.command({ type: "queue.send-now", sessionId, messageId: item.id, expectedRevision }))}>Send now</button>
                  {canEditQueued(item) && <button disabled={busy || edit !== null} onClick={() => { setCopied(null); setEdit({ id: item.id, original: item.text, text: item.text }); }}>Edit</button>}
                  <button disabled={busy} onClick={() => copy(item.id, item.text)}>{copied === item.id ? "Copied" : "Copy"}</button>
                  <button className="danger" disabled={busy || edit !== null} onClick={() => remove(item)}>Delete</button>
                  {queue.length > 1 && (
                    <>
                      <button aria-label="Move up" disabled={busy || index === 0} onClick={() => move(item, -1)}>↑</button>
                      <button aria-label="Move down" disabled={busy || index === queue.length - 1} onClick={() => move(item, 1)}>↓</button>
                    </>
                  )}
                </div>
              </>
            )}
          </li>
        ))}
      </ol>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
