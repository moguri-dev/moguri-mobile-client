import { addCapture, AttachmentCaptures, type Attachment, type PendingAttachment, type QueueItem, type Session } from "@moguri-dev/sdk";
import { useEffect, useMemo, useState } from "react";
import type { PhoneClient } from "../gateway/client.ts";
import { attachmentName } from "../gateway/files.ts";
import { AttachButtons, AttachmentList, PickingNotes, usePicking } from "./Attachments.tsx";
import { CopyButton } from "./CopyButton.tsx";
import { useAction } from "./hooks.ts";
import { IconButton } from "./Icon.tsx";
import { canEditQueued, movedQueue } from "./model.ts";

interface Edit { id: string; original: string; text: string; attachments: Attachment[] }
const sameAttachments = (a: readonly Attachment[], b: readonly Attachment[]): boolean => a.length === b.length && a.every((attachment, index) => attachment.id === b[index]!.id);

export function Queue({ client, session }: { client: PhoneClient; session: Session }) {
  const { busy, error, run } = useAction();
  const [edit, setEdit] = useState<Edit | null>(null);
  const { id: sessionId, queue, queueRevision: expectedRevision } = session;
  const move = (item: QueueItem, offset: -1 | 1) => void run(() => client.command({ type: "queue.reorder", sessionId, messageIds: movedQueue(queue, item.id, offset), expectedRevision }));
  const remove = (item: QueueItem) => {
    const preview = item.text.length > 80 ? `${item.text.slice(0, 80)}…` : item.text;
    if (!confirm(`Delete this queued prompt? It cannot be restored.\n\n${preview}`)) return;
    void run(() => client.command({ type: "queue.remove", sessionId, messageId: item.id, expectedRevision }));
  };
  const save = ({ id, text, attachments }: Edit, item: QueueItem) => void run(async () => {
    // The attachments are sent only when they changed, so a text edit cannot drop one the computer added meanwhile.
    await client.command({ type: "queue.edit", sessionId, messageId: id, text, expectedRevision, ...(sameAttachments(attachments, item.attachments) ? {} : { attachments }) });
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
            <CopyButton text={edit.text} label="Copy your edited text" />
            <button onClick={() => setEdit(null)}>Discard</button>
          </div>
        </div>
      )}
      <ol className="queue">
        {queue.map((item, index) => (
          <li key={item.id} className="queued">
            {edit?.id === item.id ? (
              <QueuedEdit client={client} sessionId={sessionId} item={item} edit={edit} busy={busy} onEdit={setEdit} onSave={() => save(edit, item)} onCancel={() => setEdit(null)} />
            ) : (
              <>
                <p className="text">{item.held ? "Held · " : ""}{item.text}</p>
                {item.attachments.length > 0 && <p className="sent-attachments">Attached: {item.attachments.map(attachmentName).join(", ")}</p>}
                <div className="actions">
                  <button disabled={busy} onClick={() => void run(() => client.command({ type: "queue.send-now", sessionId, messageId: item.id, expectedRevision }))}>Send now</button>
                  {canEditQueued(item) && <IconButton icon="Edit" label="Edit" disabled={busy || edit !== null} onClick={() => setEdit({ id: item.id, original: item.text, text: item.text, attachments: item.attachments })} />}
                  <CopyButton text={item.text} label="Copy queued prompt" />
                  <IconButton icon="Trash" label="Delete" className="danger" disabled={busy || edit !== null} onClick={() => remove(item)} />
                  {queue.length > 1 && (
                    <>
                      <IconButton icon="Up" label="Move up" disabled={busy || index === 0} onClick={() => move(item, -1)} />
                      <IconButton icon="Down" label="Move down" disabled={busy || index === queue.length - 1} onClick={() => move(item, 1)} />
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

/** A queued prompt being edited: its text, and the attachments it carries. New files are staged for this prompt on the computer and kept by Save. */
function QueuedEdit({ client, sessionId, item, edit, busy, onEdit, onSave, onCancel }: {
  client: PhoneClient; sessionId: string; item: QueueItem; edit: Edit; busy: boolean; onEdit: (change: (edit: Edit | null) => Edit | null) => void; onSave: () => void; onCancel: () => void;
}) {
  const [pending, setPending] = useState<PendingAttachment[]>([]);
  const captures = useMemo(() => {
    const created: AttachmentCaptures = new AttachmentCaptures(client, { sessionId, queueItemId: item.id }, () => setPending(created.pending));
    return created;
  }, [client, sessionId, item.id]);
  // Leaving the edit stops what is still being sent or read; the computer drops staged content that no prompt kept.
  useEffect(() => () => { for (const entry of captures.pending) captures.cancel(entry.id); }, [captures]);
  const picking = usePicking(async (data, name) => {
    const { capture } = captures.start({ kind: "upload", data, name });
    try {
      const added = await capture.captured;
      if (!capture.cancelled) onEdit((current) => current && current.id === item.id ? { ...current, attachments: addCapture(current.attachments, added) } : current);
    } finally { captures.settle(capture); }
  }, edit.attachments, pending.length);
  const unchanged = edit.text === item.text && sameAttachments(edit.attachments, item.attachments);
  return (
    <>
      <textarea aria-label="Edit queued prompt" rows={4} value={edit.text} onChange={(event) => onEdit((current) => current && { ...current, text: event.target.value })} />
      {item.text !== edit.original && item.text !== edit.text && <p className="error" role="alert">This prompt changed elsewhere while you edited it. Saving replaces it: {item.text}</p>}
      <AttachmentList attachments={edit.attachments} pending={pending} disabled={busy} onCancel={(entry) => captures.cancel(entry.id)}
        onRemove={(attachment) => onEdit((current) => current && { ...current, attachments: current.attachments.filter((entry) => entry.id !== attachment.id) })} />
      <PickingNotes refused={picking.refused} notes={picking.notes} />
      <div className="actions">
        <AttachButtons disabled={busy} onFiles={picking.pick} />
        <button className="primary" disabled={busy || pending.length > 0 || !edit.text.trim() && !edit.attachments.length || unchanged} onClick={onSave}>Save</button>
        <button disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
      {pending.length > 0 && <p className="hint" role="status">Saving waits until every attachment is ready. Cancel one to save without it.</p>}
    </>
  );
}
