import { ATTACHMENT_LIMITS, attachmentBytes, pasteLineCount, type Attachment } from "@moguri-dev/sdk";
import { preparePicture } from "./pictures.ts";

/**
 * The gateway's limits for content a phone attaches (docs/gateway-contract.md, "Attachments"), checked here before a file is read or
 * sent. The service checks again and is the one that decides.
 */
const MIB = 1024 * 1024;
export const FILE_LIMITS = { imageBytes: 8 * MIB, documentBytes: 8 * MIB, textBytes: 128 * 1024, pasteLines: 50, nameLength: 200 } as const;
const IMAGE = /\.(png|jpe?g|webp)$/i, DOCUMENT = /\.(pdf|docx|xlsx)$/i, VIDEO = /\.(mp4|mov|m4v|webm|mkv|avi|3gp|mpe?g|wmv)$/i;
/** What the picture and file pickers ask the phone for. A phone that only has HEIC photos converts them when PNG, JPEG and WebP are all it may hand over. */
export const PICTURE_TYPES = "image/png,image/jpeg,image/webp";

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < MIB) return `${Math.round(bytes / 1024)} KiB`;
  return `${(bytes / MIB).toFixed(1)} MiB`;
}

/** The name to show for an attachment: a file's own name without any folder of the computer, or what pasted text is. */
export function attachmentName(attachment: Attachment): string {
  if (attachment.kind === "paste_file") return `Pasted text, ${attachment.lines} lines`;
  return attachment.path.split(/[\\/]/).filter(Boolean).at(-1) ?? attachment.path;
}

/** Text of more than 50 lines is kept as a file instead of inline text, as on the computer. */
export const longPaste = (text: string): boolean => pasteLineCount(text) > FILE_LIMITS.pasteLines;

/**
 * Why this file cannot be attached, or null. The reason names the file, because several can be picked at once; it is for the screen only
 * and is never logged.
 */
export async function checkFile(file: File): Promise<string | null> {
  const { name, size, type } = file;
  if (name.length > FILE_LIMITS.nameLength) return `"${name.slice(0, 40)}…" has a name longer than 200 characters. Rename it first.`;
  if (!name.trim() || /[\0-\x1f\\/]/.test(name)) return "That file's name has characters Moguri does not accept. Rename it first.";
  if (type.startsWith("video/") || VIDEO.test(name)) return `Videos cannot be attached from a phone: ${name}. Attach a video on your computer.`;
  if (IMAGE.test(name)) return size > FILE_LIMITS.imageBytes ? `${name} is larger than 8 MiB (${formatBytes(size)}). Pictures are limited to 8 MiB.` : null;
  if (type.startsWith("image/")) return `Only PNG, JPEG and WebP pictures can be attached: ${name}.`;
  if (DOCUMENT.test(name)) return size > FILE_LIMITS.documentBytes ? `${name} is larger than 8 MiB (${formatBytes(size)}). PDF, DOCX and XLSX documents are limited to 8 MiB.` : null;
  if (size > FILE_LIMITS.textBytes) return `${name} is larger than 128 KiB (${formatBytes(size)}). Text files are limited to 128 KiB; pictures and PDF, DOCX or XLSX documents may be larger.`;
  if (size === 0) return `${name} is empty.`;
  // At most 128 KiB is read here, so decoding it does not hold up the screen.
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    if (bytes.includes(0)) throw new TypeError("NUL byte");
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return `${name} is not text. Attach text files, PNG, JPEG or WebP pictures, or PDF, DOCX or XLSX documents.`;
  }
  return null;
}

/** Why these files do not fit beside what the message already holds (`held`) and what is still on its way (`pending`), or null. */
export function checkRoom(held: readonly Attachment[], pending: number, files: readonly File[]): string | null {
  const reason = "A message holds at most 16 attachments and 12 MiB. Remove one first.";
  if (held.length + pending + files.length > ATTACHMENT_LIMITS.count) return reason;
  const bytes = held.reduce((total, attachment) => total + attachmentBytes(attachment), 0) + files.reduce((total, file) => total + file.size, 0);
  return bytes > ATTACHMENT_LIMITS.bytes ? reason : null;
}

export interface Screened { accepted: File[]; /** Why each of the others was left out. */ refused: string[]; /** What was changed in an accepted file. */ notes: string[] }
/**
 * What of the picked files may be sent, checked before anything is read in full or leaves the phone. Files that do not fit beside the
 * others are refused together, once.
 */
export async function screenFiles(files: readonly File[], held: readonly Attachment[], pending: number): Promise<Screened> {
  const screened: Screened = { accepted: [], refused: [], notes: [] };
  for (const picked of files) {
    const { file, note } = await preparePicture(picked), reason = await checkFile(file) ?? checkRoom(held, pending, [...screened.accepted, file]);
    if (reason) { if (!screened.refused.includes(reason)) screened.refused.push(reason); continue; }
    screened.accepted.push(file);
    if (note) screened.notes.push(note);
  }
  return screened;
}

/**
 * The file's bytes as canonical base64, which is what `attachment.upload.add` takes. The browser reads and encodes the file off the
 * main thread, so a picture of several megabytes does not freeze the screen the way a loop over its bytes would.
 */
export function encodeFile(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("The phone could not read that file.", { cause: reader.error }));
    reader.onload = () => {
      const url = typeof reader.result === "string" ? reader.result : "";
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });
}
