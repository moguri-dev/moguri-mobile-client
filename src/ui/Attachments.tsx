import type { Attachment, PendingAttachment } from "@moguri-dev/sdk";
import { useCallback, useState, type ChangeEvent } from "react";
import { androidApp } from "../gateway/computer.ts";
import { attachmentName, encodeFile, formatBytes, PICTURE_TYPES, screenFiles } from "../gateway/files.ts";
import { refusalText } from "../gateway/refusals.ts";
import { Icon, IconButton } from "./Icon.tsx";

const PENDING: Record<PendingAttachment["status"], string> = { reading: "Reading on this phone…", review: "Waiting for review…", attaching: "Sending to your computer…" };
const isDocument = (name: string): boolean => /\.(pdf|docx|xlsx)$/i.test(name);

/** What a message carries and what is still on its way, each with its name, its size or progress, and a way to take it off. */
export function AttachmentList({ attachments, pending, disabled, onRemove, onCancel }: {
  attachments: readonly Attachment[]; pending: readonly PendingAttachment[]; disabled?: boolean;
  onRemove?: (attachment: Attachment) => void; onCancel: (pending: PendingAttachment) => void;
}) {
  if (!attachments.length && !pending.length) return null;
  return (
    <ul className="attachments" aria-label="Attachments">
      {attachments.map((attachment) => {
        const name = attachmentName(attachment);
        return (
          <li key={attachment.id}>
            <span className="name">{name}</span>
            <span className="detail">{formatBytes(attachment.bytes)}</span>
            {onRemove && <IconButton icon="Trash" label={`Remove ${name}`} className="link" disabled={disabled} onClick={() => onRemove(attachment)} />}
          </li>
        );
      })}
      {pending.map((entry) => (
        <li key={entry.id} className="pending">
          <span className="name">{entry.label}</span>
          <span className="detail" role="status">{entry.status === "attaching" && isDocument(entry.label) ? "Sending and reading the document…" : PENDING[entry.status]}</span>
          <button type="button" className="link" aria-label={`Cancel ${entry.label}`} onClick={() => onCancel(entry)}>Cancel</button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Picking pictures and files. The picture input names no camera, so the phone offers its camera and its gallery where it has both.
 * A released Android shell has no file picker at all and cannot say so, hence the note there.
 */
export function AttachButtons({ disabled, onFiles }: { disabled: boolean; onFiles: (files: File[]) => void }) {
  const picked = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...event.target.files ?? []];
    // Cleared so that picking the same file again after removing it still reports a change.
    event.target.value = "";
    if (files.length) onFiles(files);
  };
  const shell = androidApp();
  return (
    <>
      <div className="attach" role="group" aria-label="Attach">
        <label className={disabled ? "file-button disabled" : "file-button"} title="Attach photos"><Icon name="Image" /><input type="file" accept={PICTURE_TYPES} multiple disabled={disabled} aria-label="Attach photos" onChange={picked} /></label>
        <label className={disabled ? "file-button disabled" : "file-button"} title="Attach files"><Icon name="File" /><input type="file" multiple disabled={disabled} aria-label="Attach files" onChange={picked} /></label>
      </div>
      {shell && shell.details?.fileChooser !== true && <p className="hint">If the photo or file button opens nothing, this version of the Android app has no file picker yet. Update the app, or open this address in your browser to attach.</p>}
    </>
  );
}

export interface Picking { refused: string[]; notes: string[]; pick: (files: readonly File[]) => void; clear: () => void }
/**
 * Checks picked files on the phone, then hands each accepted one to `attach` as base64 that is still being read. Reasons and notes name
 * files, so they go to the screen only, never to a log.
 */
export function usePicking(attach: (data: Promise<string>, name: string) => Promise<unknown>, held: readonly Attachment[], pending: number): Picking {
  const [refused, setRefused] = useState<string[]>([]), [notes, setNotes] = useState<string[]>([]);
  const pick = (files: readonly File[]) => {
    setRefused([]); setNotes([]);
    void screenFiles(files, held, pending).then((screened) => {
      setRefused(screened.refused); setNotes(screened.notes);
      for (const file of screened.accepted) {
        attach(encodeFile(file), file.name).catch((failure: unknown) => {
          console.error("An attachment was not accepted.", failure instanceof Error && "code" in failure ? failure.code : "no code");
          setRefused((current) => [...current, `${file.name}: ${refusalText(failure)}`]);
        });
      }
    }, (failure: unknown) => {
      console.error("The picked files could not be checked.", failure instanceof Error ? failure.name : typeof failure);
      setRefused(["The phone could not read what you picked. Nothing was sent."]);
    });
  };
  const clear = useCallback(() => { setRefused([]); setNotes([]); }, []);
  return { refused, notes, pick, clear };
}

export function PickingNotes({ refused, notes }: Pick<Picking, "refused" | "notes">) {
  return (
    <>
      {refused.length > 0 && <div role="alert"><ul className="error plain" aria-label="Not attached">{refused.map((reason) => <li key={reason}>{reason}</li>)}</ul></div>}
      {notes.map((note) => <p key={note} className="hint" role="status">{note}</p>)}
    </>
  );
}
