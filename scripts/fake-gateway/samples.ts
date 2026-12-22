/** Generated content for tests of attachments. Nothing here comes from a real file. */

/** The smallest valid PNG header for a picture of the given size: enough for a service that only reads the kind and the size. */
export function pngBytes(width = 2, height = 2, padding = 0): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(24 + padding), view = new DataView(bytes.buffer);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  view.setUint32(16, width); view.setUint32(20, height);
  return bytes;
}
export const base64 = (bytes: Uint8Array | string): string => Buffer.from(bytes).toString("base64");
/** More than 50 generated lines, which is where pasted text becomes a file. */
export const longText = (lines = 60): string => Array.from({ length: lines }, (_, index) => `generated line ${index + 1}`).join("\n");
