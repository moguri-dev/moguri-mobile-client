// @vitest-environment node
import { DraftEditor, PHONE_UPLOAD_BODY_BYTES, type Attachment, type Session } from "@moguri-dev/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PhoneClient } from "../src/gateway/client.ts";
import { sendPrompt } from "../src/gateway/send.ts";
import type { FakeGateway } from "../scripts/fake-gateway/server.ts";
import { base64, longText, pngBytes } from "../scripts/fake-gateway/samples.ts";
import { connectedPhone, waitFor } from "./support.ts";

describe("attachments by content through the gateway", () => {
  let gateway: FakeGateway, client: PhoneClient, close: () => Promise<void>, editor: DraftEditor;
  beforeEach(async () => {
    ({ gateway, client, close } = await connectedPhone());
    editor = new DraftEditor(client, "session-done", session("session-done").draft);
  });
  afterEach(async () => { editor.dispose(); vi.restoreAllMocks(); await close(); });
  const session = (id: string): Session => gateway.snapshot().sessions.find((entry) => entry.id === id)!;
  const upload = (name: string, bytes: Uint8Array | string) => editor.attach({ kind: "upload", data: base64(bytes), name });
  const stage = (name: string, data: string) => client.command({ type: "attachment.upload.add", sessionId: "session-done", expectedRevision: 0, stage: "draft", data, name });

  it("attaches a picture, a text file and pasted text to the draft, and sends them with the prompt", async () => {
    await upload("photo.png", pngBytes(640, 480));
    await upload("notes.txt", "generated notes\n");
    await editor.paste(longText());
    expect(session("session-done").draft.attachments.map((attachment) => attachment.kind)).toEqual(["image", "local_file", "paste_file"]);
    expect(editor.getState()).toMatchObject({ pendingAttachments: [], text: "" });
    editor.edit("See the attachments.");
    await sendPrompt(client, editor, "auto");
    expect(gateway.deliveries).toEqual([{ sessionId: "session-done", text: "See the attachments.", attachments: ["photo.png", "notes.txt", expect.stringMatching(/^moguri-attachment\//)] }]);
    expect(session("session-done").draft.attachments).toEqual([]);
  });

  it("removes an attachment by saving the draft without it", async () => {
    const [photo] = await upload("photo.png", pngBytes());
    await upload("notes.txt", "generated notes\n");
    editor.edit(editor.getState().text, editor.getState().attachments.filter((attachment) => attachment.id !== photo!.id));
    await editor.flush();
    expect(session("session-done").draft.attachments.map((attachment) => attachment.path)).toEqual(["notes.txt"]);
  });

  it.each([
    ["attachment_upload", "clip.mp4", base64("generated")], ["attachment_upload", "folder/notes.txt", base64("generated")], ["attachment_upload", "notes.txt", "not canonical base64"],
    ["attachment_image", "photo.png", base64("not a picture")], ["attachment_image", "huge.png", base64(pngBytes(5000, 4000))], ["attachment_image_limit", "photo.jpg", base64(new Uint8Array(8 * 1024 * 1024 + 1))],
    ["file_limit", "report.pdf", base64(new Uint8Array(8 * 1024 * 1024 + 1))], ["file_limit", "notes.txt", base64("x".repeat(128 * 1024 + 1))], ["file_limit", "data.bin", base64(new Uint8Array([1, 0, 2]))],
  ])("refuses an upload with %s (%s) and stages nothing", async (code, name, data) => {
    await expect(stage(name, data)).rejects.toMatchObject({ code });
    expect(session("session-done").draft.attachments).toEqual([]);
  });

  it("refuses short pasted text, a 17th attachment and an attachment the service did not capture", async () => {
    await expect(client.command({ type: "attachment.paste.add", sessionId: "session-done", expectedRevision: 0, stage: "draft", text: longText(50) })).rejects.toMatchObject({ code: "attachment_text" });
    for (let index = 0; index < 16; index++) await upload(`note-${index}.txt`, `generated ${index}\n`);
    await expect(stage("one-more.txt", base64("generated"))).rejects.toMatchObject({ code: "attachment_limit" });
    const forged = { ...session("session-done").draft.attachments[0]!, id: "forged" } as Attachment;
    await expect(client.command({ type: "draft.save", sessionId: "session-done", expectedRevision: session("session-done").draft.revision, text: "", attachments: [forged] })).rejects.toMatchObject({ code: "attachment_denied" });
  });

  it("lets only the commands that carry a file exceed 1 MiB, up to the upload limit", async () => {
    const large = "x".repeat(1024 * 1024 + 1);
    await expect(client.command({ type: "draft.save", sessionId: "session-done", expectedRevision: 0, text: large, attachments: [] })).rejects.toMatchObject({ code: "body_limit" });
    await expect(stage("photo.png", "A".repeat(PHONE_UPLOAD_BODY_BYTES))).rejects.toMatchObject({ code: "body_limit" });
    await expect(stage("photo.png", base64(pngBytes(100, 100, 2 * 1024 * 1024)))).resolves.toBeDefined();
  });

  it("refuses to send while a document is still parsed, and cancels that document", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const release = gateway.holdDocuments();
    const attaching = upload("report.pdf", "%PDF-1.7 generated");
    await waitFor(() => gateway.parsingDocuments() === 1, "the document to be parsed");
    expect(editor.getState().pendingAttachments).toMatchObject([{ kind: "upload", label: "report.pdf", status: "attaching" }]);
    await expect(client.command({ type: "message.send", sessionId: "session-done", expectedRevision: session("session-done").draft.revision, delivery: "auto" })).rejects.toMatchObject({ code: "document_pending" });
    editor.cancelAttachment(editor.getState().pendingAttachments[0]!.id);
    await expect(attaching).resolves.toEqual([]);
    await waitFor(() => gateway.parsingDocuments() === 0, "the cancelled document");
    expect(editor.getState().pendingAttachments).toEqual([]);
    expect(gateway.commands.map((entry) => entry.command.type)).toContain("attachment.document.cancel");
    release();
    const [document] = await upload("report.pdf", "%PDF-1.7 generated");
    expect(document).toMatchObject({ kind: "document", path: "report.pdf", format: "pdf" });
  });

  it("adds an attachment to a queued prompt and keeps it with queue.edit", async () => {
    const queued = session("session-running").queue[0]!;
    const { id } = await client.command({ type: "attachment.upload.add", sessionId: "session-running", queueItemId: queued.id, expectedRevision: session("session-running").queueRevision, data: base64("generated notes\n"), name: "notes.txt" });
    const { attachments } = await client.query({ type: "attachment.staged", sessionId: "session-running", captureId: id!, queueItemId: queued.id });
    expect((await client.query({ type: "attachment.staged", sessionId: "session-running", captureId: id! })).attachments).toEqual([]);
    await client.command({ type: "queue.edit", sessionId: "session-running", messageId: queued.id, expectedRevision: session("session-running").queueRevision, text: queued.text, attachments });
    expect(session("session-running").queue[0]).toMatchObject({ text: queued.text, attachments: [{ path: "notes.txt", kind: "local_file" }] });
  });
});
