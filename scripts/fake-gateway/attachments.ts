import { createHash, randomUUID } from "node:crypto";
import { ATTACHMENT_LIMITS, attachmentBytes, type Attachment, type Command, type Session } from "@moguri-dev/sdk";
import { GatewayError } from "./errors.ts";

type AddCommand = Extract<Command, { type: "attachment.image.add" | "attachment.upload.add" | "attachment.paste.add" }>;
interface Capture { sessionId: string; queueItemId: string | undefined; attachments: Attachment[] }
interface Parsing { sessionId: string; queueItemId: string | undefined; cancel: () => void }

const IMAGE_BYTES = 8 * 1024 * 1024, DOCUMENT_BYTES = 8 * 1024 * 1024, TEXT_BYTES = 128 * 1024, IMAGE_PIXELS = 16_000_000;
const IMAGE = /\.(png|jpe?g|webp)$/i, DOCUMENT = /\.(pdf|docx|xlsx)$/i, VIDEO = /\.(mp4|mov|m4v|webm|mkv|avi)$/i;
const digest = (content: Buffer | string) => createHash("sha256").update(content).digest("hex");

function bytesOf(data: string, limit: number, kind: "attachment_upload" | "attachment_image", tooLarge: () => GatewayError): Buffer {
  const bytes = Buffer.from(data, "base64");
  if (bytes.toString("base64") !== data) throw new GatewayError(400, kind, kind === "attachment_image" ? "Image data must be canonical base64." : "File data must be canonical base64.");
  if (bytes.length > limit) throw tooLarge();
  return bytes;
}

/** Reads only what the limits need: the kind from the first bytes and, for a PNG, its size. Nothing is decoded. */
function image(bytes: Buffer, name: string, source: Attachment extends infer A ? A extends { source: infer S } ? S : never : never): Attachment {
  const png = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  const webp = bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP";
  const width = png ? bytes.readUInt32BE(16) : 640, height = png ? bytes.readUInt32BE(20) : 480;
  if (!png && !jpeg && !webp || width < 1 || height < 1 || width * height > IMAGE_PIXELS) throw new GatewayError(400, "attachment_image", "Choose a valid single-frame PNG, JPEG or WebP within 16 million pixels. No remote conversion occurred.");
  return { id: randomUUID(), kind: "image", path: name, digest: digest(bytes), bytes: bytes.length, mimeType: "image/png", width, height, source };
}

/**
 * Attachments as the service keeps them for a phone: content only, staged in memory until a `draft.save` or `queue.edit` lists them.
 * A PDF, DOCX or XLSX is "parsed" at once unless `holdDocuments()` was called, which keeps every later one pending like a large file.
 */
export function fakeAttachments(find: (sessionId: string) => Session) {
  const captures = new Map<string, Capture>(), parsing = new Map<string, Parsing>();
  let gate: Promise<void> | null = null;
  const sameTarget = (entry: { sessionId: string; queueItemId: string | undefined }, sessionId: string, queueItemId: string | undefined) => entry.sessionId === sessionId && entry.queueItemId === queueItemId;
  const size = (attachments: readonly Attachment[]) => attachments.reduce((total, attachment) => total + attachmentBytes(attachment), 0);
  const limit = (attachments: readonly Attachment[]) => {
    if (attachments.length > ATTACHMENT_LIMITS.count || size(attachments) > ATTACHMENT_LIMITS.bytes) throw new GatewayError(400, "attachment_limit", "Use at most 16 attachments and 12 MiB of original plus extracted content. Your message was preserved.");
  };
  const held = (session: Session, queueItemId: string | undefined): Attachment[] => queueItemId === undefined ? session.draft.attachments : session.queue.find((item) => item.id === queueItemId)?.attachments ?? [];

  async function capture(command: AddCommand): Promise<Attachment> {
    if (command.type === "attachment.paste.add") {
      const lines = command.text.split(/\r\n|\r|\n/).length, bytes = Buffer.byteLength(command.text);
      if (lines <= 50) throw new GatewayError(400, "attachment_text", "Text of 50 lines or fewer stays inline. Add it to the message instead.");
      if (bytes > TEXT_BYTES) throw new GatewayError(400, "attachment_limit", "Pasted text files are limited to 128 KiB. The complete draft was preserved; no text was truncated or sent.");
      const id = randomUUID();
      return { id, kind: "paste_file", path: `moguri-attachment/${id}.txt`, digest: digest(command.text), bytes, lines, source: { kind: "paste", location: "pasted text", revision: digest(command.text) } };
    }
    const { name, data } = command;
    if (command.type === "attachment.image.add") return image(bytesOf(data, IMAGE_BYTES, "attachment_image", () => new GatewayError(400, "attachment_image_limit", "Image input is limited to 8 MiB.")), name, { kind: "clipboard", location: "explicit clipboard image", revision: "" });
    if (!name.trim() || /[\0-\x1f\\/]/.test(name) || name === "." || name === "..") throw new GatewayError(400, "attachment_upload", "Send the file's own name without a folder. An upload never names a path on this computer.");
    if (VIDEO.test(name)) throw new GatewayError(400, "attachment_upload", "A video can be attached only from its file on the computer. Send an image, a document or a text file.");
    const source = { kind: "upload", location: name, revision: "" };
    if (IMAGE.test(name)) return image(bytesOf(data, IMAGE_BYTES, "attachment_upload", () => new GatewayError(400, "attachment_image_limit", "Image input is limited to 8 MiB.")), name, source);
    if (DOCUMENT.test(name)) {
      const bytes = bytesOf(data, DOCUMENT_BYTES, "attachment_upload", () => new GatewayError(400, "file_limit", "This kind of file is limited to 8192 KiB."));
      const format = name.slice(name.lastIndexOf(".") + 1).toLowerCase() as "pdf" | "docx" | "xlsx", extracted = Math.max(1, Math.round(bytes.length / 4));
      return { id: randomUUID(), kind: "document", path: name, digest: digest(bytes), bytes: bytes.length, format, originalDigest: digest(bytes), extractedBytes: extracted,
        summary: { version: 1, status: "ready", extractor: "fixture", pages: 1, sections: 1, tables: 0, cells: 0, sheets: [] }, source } as unknown as Attachment;
    }
    const bytes = bytesOf(data, TEXT_BYTES, "attachment_upload", () => new GatewayError(400, "file_limit", "This kind of file is limited to 128 KiB."));
    if (bytes.includes(0) || !Buffer.from(bytes.toString("utf8")).equals(bytes)) throw new GatewayError(400, "file_limit", "The file is binary or not valid UTF-8. Send text, a PNG, JPEG or WebP image, or a PDF, DOCX or XLSX document.");
    return { id: randomUUID(), kind: "local_file", path: name, digest: digest(bytes), bytes: bytes.length, source: { ...source, revision: digest(bytes) } };
  }

  return {
    /** Captures content for the composer (`stage: "draft"`) or a queued prompt, and answers with the capture's ID. */
    async add(command: AddCommand): Promise<{ id: string }> {
      const session = find(command.sessionId), queueItemId = command.queueItemId;
      if (queueItemId !== undefined) {
        if (session.queueRevision !== command.expectedRevision) throw new GatewayError(409, "revision_conflict", "Another client changed this first. Nothing was applied; review and try again.");
        if (!session.queue.some((item) => item.id === queueItemId)) throw new GatewayError(409, "queue_claimed", "This message has already been claimed or removed.");
      }
      const id = command.type === "attachment.upload.add" && command.captureId || randomUUID();
      const attachment = await capture(command);
      if (attachment.kind === "document" && gate) {
        const cancelled = Promise.withResolvers<never>();
        parsing.set(id, { sessionId: session.id, queueItemId, cancel: () => cancelled.reject(new GatewayError(409, "document_capture", "This document capture was cancelled. Nothing was attached.")) });
        try { await Promise.race([gate, cancelled.promise]); } finally { parsing.delete(id); }
      }
      limit([...held(find(command.sessionId), queueItemId), attachment]);
      captures.set(id, { sessionId: session.id, queueItemId, attachments: [attachment] });
      return { id };
    },
    cancel(captureId: string): void {
      const running = parsing.get(captureId);
      if (!running) throw new GatewayError(409, "document_capture", "No document capture with that ID is running.");
      running.cancel();
    },
    staged(query: { sessionId?: unknown; captureId?: unknown; queueItemId?: unknown }): { type: "attachment.staged"; attachments: Attachment[] } {
      const entry = typeof query.captureId === "string" ? captures.get(query.captureId) : undefined;
      return { type: "attachment.staged", attachments: entry && sameTarget(entry, String(query.sessionId), typeof query.queueItemId === "string" ? query.queueItemId : undefined) ? entry.attachments : [] };
    },
    /** What a `draft.save` or `queue.edit` may keep: attachments the message already holds or that were captured for it. */
    keep(session: Session, queueItemId: string | undefined, attachments: readonly Attachment[]): Attachment[] {
      if ([...parsing.values()].some((entry) => sameTarget(entry, session.id, queueItemId)) && queueItemId !== undefined) throw new GatewayError(409, "document_pending", "A document for this queued prompt is still being captured. Wait for it or cancel it before saving. The queued prompt was preserved.");
      const known = new Map([...held(session, queueItemId), ...[...captures.values()].filter((entry) => sameTarget(entry, session.id, queueItemId)).flatMap((entry) => entry.attachments)].map((attachment) => [attachment.id, attachment]));
      const kept = attachments.map((attachment) => {
        const original = known.get(attachment.id);
        if (!original || original.digest !== attachment.digest) throw new GatewayError(403, "attachment_denied", "Attachment snapshot is not authorized for this session. Remove it and attach it again.");
        return original;
      });
      limit(kept);
      return kept;
    },
    /** `message.send` waits for nothing: a document still being parsed for the composer refuses it. */
    assertSendable(sessionId: string): void {
      if ([...parsing.values()].some((entry) => sameTarget(entry, sessionId, undefined))) throw new GatewayError(409, "document_pending", "Document extraction is still active for this draft. Wait for completion or cancel that capture before sending/holding the complete message.");
    },
    /** Keeps every later document pending, like a large file being parsed, until the returned function is called. */
    holdDocuments(): () => void { const held = Promise.withResolvers<void>(); gate = held.promise; return () => { gate = null; held.resolve(); }; },
    parsing: () => parsing.size,
  };
}
