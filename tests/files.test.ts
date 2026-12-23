import type { Attachment } from "@moguri-dev/sdk";
import { describe, expect, it } from "vitest";
import { attachmentName, checkFile, checkRoom, encodeFile, formatBytes, longPaste, screenFiles } from "../src/gateway/files.ts";
import { fitted } from "../src/gateway/pictures.ts";
import { base64, longText, pngBytes } from "../scripts/fake-gateway/samples.ts";

const MIB = 1024 * 1024;
/** A file of a given size whose bytes are never allocated: the checks read the size, not the content. */
const sized = (name: string, type: string, size: number): File => Object.defineProperty(new File([], name, { type }), "size", { value: size });
const held = (count: number, bytes: number): Attachment[] => Array.from({ length: count }, (_, index) => ({ id: `a${index}`, kind: "local_file", path: `note-${index}.txt`, digest: "d".repeat(64), bytes, source: { kind: "upload", location: "note", revision: "" } }));

describe("checking a file on the phone before it is sent", () => {
  it("accepts pictures, documents and text within their limits", async () => {
    expect(await checkFile(sized("photo.JPG", "image/jpeg", 8 * MIB))).toBeNull();
    expect(await checkFile(sized("scan.webp", "image/webp", 100))).toBeNull();
    expect(await checkFile(sized("report.pdf", "application/pdf", 8 * MIB))).toBeNull();
    expect(await checkFile(sized("sheet.xlsx", "", 100))).toBeNull();
    expect(await checkFile(new File(["generated notes\n"], "notes.md", { type: "text/markdown" }))).toBeNull();
    expect(await checkFile(new File(["no extension"], "LICENSE"))).toBeNull();
  });
  it.each([
    [sized("clip.mp4", "video/mp4", 100), /Videos cannot be attached from a phone/], [sized("clip.bin", "video/quicktime", 100), /Videos cannot be attached/],
    [sized("photo.heic", "image/heic", 100), /Only PNG, JPEG and WebP pictures/], [sized("drawing.gif", "image/gif", 100), /Only PNG, JPEG and WebP pictures/],
    [sized("photo.png", "image/png", 8 * MIB + 1), /larger than 8 MiB/], [sized("report.docx", "", 8 * MIB + 1), /larger than 8 MiB/],
    [sized("log.txt", "text/plain", 128 * 1024 + 1), /larger than 128 KiB/], [sized("empty.txt", "text/plain", 0), /is empty/],
    [new File([new Uint8Array([1, 0, 2])], "data.bin"), /not text/], [new File([new Uint8Array([0xff, 0xfe, 0xfd])], "notes.txt"), /not text/],
    [sized(`${"n".repeat(201)}.txt`, "text/plain", 10), /200 characters/],
  ])("refuses %o", async (file, reason) => {
    expect(await checkFile(file)).toMatch(reason);
  });
  it("names the file in the reason, so several refusals can be told apart", async () => {
    expect(await checkFile(sized("clip.mp4", "video/mp4", 100))).toContain("clip.mp4");
  });
  it("refuses what would not fit beside the attachments the message already holds", () => {
    expect(checkRoom(held(15, 10), 0, [sized("a.txt", "", 10)])).toBeNull();
    expect(checkRoom(held(15, 10), 1, [sized("a.txt", "", 10)])).toMatch(/at most 16 attachments/);
    expect(checkRoom(held(16, 10), 0, [sized("a.txt", "", 10)])).toMatch(/at most 16 attachments/);
    expect(checkRoom(held(1, 6 * MIB), 0, [sized("a.png", "image/png", 6 * MIB + 1)])).toMatch(/12 MiB/);
    expect(checkRoom(held(1, 6 * MIB), 0, [sized("a.png", "image/png", 6 * MIB)])).toBeNull();
  });
  it("sorts picked files into what is sent and why the rest is not, saying a shared reason once", async () => {
    const picked = [sized("a.txt", "", 10), sized("clip.mp4", "video/mp4", 10), sized("b.txt", "", 10), sized("c.txt", "", 10)];
    const screened = await screenFiles(picked, held(14, 10), 0);
    expect(screened.accepted.map((file) => file.name)).toEqual(["a.txt", "b.txt"]);
    expect(screened.refused).toEqual([expect.stringContaining("clip.mp4"), expect.stringMatching(/at most 16 attachments/)]);
    expect((await screenFiles([sized("d.txt", "", 10), sized("e.txt", "", 10)], held(16, 10), 0)).refused).toHaveLength(1);
  });
  it("keeps a photo's shape when it has to shrink, and leaves one that fits alone", () => {
    expect(fitted(1600, 1200)).toBeNull();
    expect(fitted(4000, 3000)).toEqual({ width: 1632, height: 1224 });
    expect(fitted(3000, 4000)).toEqual({ width: 1224, height: 1632 });
    const panorama = fitted(20_000, 500)!;
    expect(panorama.width * panorama.height).toBeLessThanOrEqual(2_000_000);
    expect(fitted(0, 0)).toBeNull();
  });
  it("encodes a file of several megabytes as canonical base64", async () => {
    const bytes = pngBytes(4, 4, 3 * MIB);
    expect(await encodeFile(new File([bytes], "photo.png"))).toBe(base64(bytes));
    expect(await encodeFile(new File(["ab"], "two.txt"))).toBe("YWI=");
  });
  it("tells pasted text that becomes a file from text that stays in the message", () => {
    expect(longPaste(longText(50))).toBe(false);
    expect(longPaste(longText(51))).toBe(true);
  });
  it("shows a size and a name people recognize", () => {
    expect([formatBytes(0), formatBytes(900), formatBytes(2048), formatBytes(5 * MIB + 300_000)]).toEqual(["0 B", "900 B", "2 KiB", "5.3 MiB"]);
    expect(attachmentName(held(1, 1)[0]!)).toBe("note-0.txt");
    expect(attachmentName({ id: "p", kind: "paste_file", path: "moguri-attachment/p.txt", digest: "d".repeat(64), bytes: 10, lines: 60, source: { kind: "paste", location: "pasted text", revision: "" } })).toBe("Pasted text, 60 lines");
    expect(attachmentName({ id: "f", kind: "local_file", path: "/Users/sample/workspace/notes/todo.txt", digest: "d".repeat(64), bytes: 10, source: { kind: "file", location: "x", revision: "" } })).toBe("todo.txt");
  });
});
