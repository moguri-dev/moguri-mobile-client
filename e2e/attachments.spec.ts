import { expect, test, type Page } from "@playwright/test";
import type { Session } from "@moguri-dev/sdk";
import { longText, pngBytes } from "../scripts/fake-gateway/samples.ts";
import type { FakeGateway } from "../scripts/fake-gateway/server.ts";
import { expectTouchTargets, openSession, pairedPhone, shot } from "./support.ts";

let gateway: FakeGateway;
test.beforeEach(async ({ page }) => { gateway = await pairedPhone(page); });
test.afterEach(async () => { await gateway.close(); });

const MIB = 1024 * 1024;
const session = (id: string): Session => gateway.snapshot().sessions.find((entry) => entry.id === id)!;
const file = (name: string, content: string | Uint8Array, mimeType = "application/octet-stream") => ({ name, mimeType, buffer: Buffer.from(content) });
const photo = (name = "photo.png", width = 640, height = 480) => file(name, pngBytes(width, height), "image/png");
const types = () => gateway.commands.map((entry) => entry.command.type);
const composer = (page: Page) => page.getByRole("region", { name: "Composer" });
const paste = (page: Page, text: string) => page.getByRole("textbox", { name: "Prompt" }).evaluate((element, pasted) => {
  const data = new DataTransfer();
  data.setData("text/plain", pasted);
  element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}, text);

test("attaches a photo, a file and long pasted text, removes one and sends the rest with the prompt", async ({ page }) => {
  await openSession(page, /Tidy the demo README/);
  const box = composer(page), list = box.getByRole("list", { name: "Attachments" });
  await expect(box.getByLabel("Attach photos")).toHaveAttribute("accept", "image/png,image/jpeg,image/webp");
  await expect(box.getByLabel("Attach photos")).not.toHaveAttribute("capture");
  await box.getByLabel("Attach photos").setInputFiles(photo());
  await box.getByLabel("Attach files").setInputFiles(file("notes.txt", "generated notes\n", "text/plain"));
  await paste(page, longText());
  await expect(list.getByRole("listitem")).toHaveText([/^photo\.png\s*24 B/, /^notes\.txt\s*16 B/, /^Pasted text, 60 lines/]);
  await expect(page.getByRole("textbox", { name: "Prompt" })).toHaveValue("");
  await expect(box.getByRole("button", { name: "Send", exact: true })).toBeEnabled();
  await expectTouchTargets(box.locator("button, .file-button"));
  await shot(page, "composer-attachments");
  await list.getByRole("button", { name: "Remove notes.txt" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await paste(page, "two short\nlines");
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await page.getByRole("textbox", { name: "Prompt" }).fill("See what I attached.");
  await box.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByLabel("Conversation").getByText("See what I attached.")).toBeVisible();
  await expect(page.getByLabel("Conversation").getByText("Attached: photo.png, Pasted text, 60 lines")).toBeVisible();
  await expect(list).toHaveCount(0);
  expect(gateway.deliveries).toEqual([{ sessionId: "session-done", text: "See what I attached.", attachments: ["photo.png", expect.stringMatching(/^moguri-attachment\//)] }]);
  await shot(page, "sent-attachments");
});

test("refuses what cannot be sent on the phone, before anything leaves it", async ({ page }) => {
  await openSession(page, /Tidy the demo README/);
  const box = composer(page), refused = box.getByRole("list", { name: "Not attached" });
  await box.getByLabel("Attach files").setInputFiles([
    file("clip.mp4", "generated", "video/mp4"), file("drawing.gif", "generated", "image/gif"), file("huge.png", new Uint8Array(8 * MIB + 1), "image/png"),
    file("log.txt", "x".repeat(128 * 1024 + 1), "text/plain"), file("data.bin", new Uint8Array([1, 0, 2])),
  ]);
  await expect(refused.getByRole("listitem")).toHaveText([
    /^Videos cannot be attached from a phone: clip\.mp4/, /^Only PNG, JPEG and WebP pictures can be attached: drawing\.gif/, /^huge\.png is larger than 8 MiB/,
    /^log\.txt is larger than 128 KiB/, /^data\.bin is not text/,
  ]);
  await expect(box.getByRole("list", { name: "Attachments" })).toHaveCount(0);
  await shot(page, "attachments-refused");
  // Seventeen at once: sixteen go, and the reason for the rest is said once.
  await box.getByLabel("Attach files").setInputFiles(Array.from({ length: 17 }, (_, index) => file(`note-${index + 1}.txt`, `generated ${index}\n`, "text/plain")));
  await expect(box.getByRole("list", { name: "Attachments" }).getByRole("listitem")).toHaveCount(16);
  await expect(refused.getByRole("listitem")).toHaveText(["A message holds at most 16 attachments and 12 MiB. Remove one first."]);
  expect(types().filter((type) => type === "attachment.upload.add")).toHaveLength(16);
  // The list shows each one as soon as it is staged; the draft that holds them is saved right after.
  await expect.poll(() => session("session-done").draft.attachments.length).toBe(16);
});

test("says what the computer refused, with the file's name", async ({ page }) => {
  await openSession(page, /Tidy the demo README/);
  const box = composer(page);
  await box.getByLabel("Attach photos").setInputFiles(file("broken.png", "not a picture", "image/png"));
  await expect(box.getByRole("list", { name: "Not attached" }).getByRole("listitem")).toHaveText(["broken.png: Moguri could not read that picture. Use a PNG, JPEG or WebP picture of at most 16 million pixels."]);
  await expect(box.getByRole("list", { name: "Attachments" })).toHaveCount(0);
  expect(session("session-done").draft.attachments).toEqual([]);
});

test("makes a large photo smaller on the phone and says so", async ({ page }) => {
  await openSession(page, /Tidy the demo README/);
  // A generated 2400 x 1800 JPEG, as a camera would hand over.
  const encoded = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(2400, 1800), context = canvas.getContext("2d")!;
    for (let index = 0; index < 60; index++) { context.fillStyle = `hsl(${index * 6} 70% 50%)`; context.fillRect(index * 40, 0, 40, 1800); }
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.95 })).arrayBuffer());
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  });
  const original = Buffer.from(encoded, "base64"), box = composer(page);
  await box.getByLabel("Attach photos").setInputFiles({ name: "camera.jpeg", mimeType: "image/jpeg", buffer: original });
  await expect(box.getByText("camera.jpeg was made smaller before sending (2400 × 1800 to 1632 × 1224 pixels), because Moguri keeps pictures up to 8 MiB.")).toBeVisible();
  await expect(box.getByRole("list", { name: "Attachments" }).getByRole("listitem")).toHaveText([/^camera\.jpg/]);
  await expect.poll(() => session("session-done").draft.attachments).toMatchObject([{ kind: "image", path: "camera.jpg" }]);
  expect(session("session-done").draft.attachments[0]!.bytes).toBeLessThan(original.length);
  // A photo that already fits is sent as picked.
  await box.getByLabel("Attach photos").setInputFiles(photo("small.png"));
  await expect(box.getByRole("list", { name: "Attachments" }).getByRole("listitem")).toHaveCount(2);
  await expect(box.getByText(/was made smaller/)).toHaveCount(0);
});

test("does not send while a document is being read, and cancels that document", async ({ page }) => {
  await openSession(page, /Tidy the demo README/);
  const box = composer(page), list = box.getByRole("list", { name: "Attachments" }), send = box.getByRole("button", { name: "Send", exact: true });
  const release = gateway.holdDocuments();
  await page.getByRole("textbox", { name: "Prompt" }).fill("Summarize the report.");
  await box.getByLabel("Attach files").setInputFiles(file("report.pdf", "%PDF-1.7 generated", "application/pdf"));
  await expect(list.getByRole("listitem")).toHaveText([/^report\.pdf\s*Sending and reading the document…/]);
  await expect(send).toBeDisabled();
  await expect(box.getByText("Sending waits until every attachment is ready. Cancel one to send without it.")).toBeVisible();
  await shot(page, "document-pending");
  await list.getByRole("button", { name: "Cancel report.pdf" }).click();
  await expect(list).toHaveCount(0);
  await expect(send).toBeEnabled();
  await expect.poll(() => gateway.parsingDocuments()).toBe(0);
  expect(types()).toContain("attachment.document.cancel");
  release();
  await box.getByLabel("Attach files").setInputFiles(file("report.pdf", "%PDF-1.7 generated", "application/pdf"));
  await expect(list.getByRole("listitem")).toHaveText([/^report\.pdf\s*18 B/]);
  await send.click();
  await expect.poll(() => gateway.deliveries).toEqual([{ sessionId: "session-done", text: "Summarize the report.", attachments: ["report.pdf"] }]);
});

test("the computer's own refusal to send during a document is worded for the phone", async ({ page }) => {
  await openSession(page, /Tidy the demo README/);
  const box = composer(page);
  await page.getByRole("textbox", { name: "Prompt" }).fill("Hello.");
  await expect.poll(() => session("session-done").draft.text).toBe("Hello.");
  // Another device attaches a document to the same chat; this phone does not know.
  gateway.holdDocuments();
  // Its reply only comes once the document is read, which this test never lets happen.
  fetchUpload(page, "report.pdf").catch(() => undefined);
  await expect.poll(() => gateway.parsingDocuments()).toBe(1);
  await box.getByRole("button", { name: "Send", exact: true }).click();
  await expect(box.getByRole("alert")).toHaveText("A document is still being read. Wait for it to finish or remove it, then send.");
  await expect(page.getByRole("textbox", { name: "Prompt" })).toHaveValue("Hello.");
  expect(gateway.deliveries).toEqual([]);
});
/** Stages a document through the gateway with the page's own credential, like a second client of the same profile would. */
function fetchUpload(page: Page, name: string) {
  return page.evaluate(async (uploaded) => {
    const { token, profileId } = JSON.parse(localStorage.getItem("moguri.phone.credential.v1") ?? "{}") as { token: string; profileId: string };
    await fetch("/phone/v1/commands", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-moguri-profile": profileId },
      body: JSON.stringify({ id: crypto.randomUUID(), profileId, command: { type: "attachment.upload.add", sessionId: "session-done", expectedRevision: 0, stage: "draft", data: btoa("%PDF-1.7 generated"), name: uploaded, captureId: crypto.randomUUID() } }) });
  }, name);
}

test("adds and removes attachments on a queued prompt", async ({ page }) => {
  await openSession(page, /Draft release notes/);
  const queue = page.getByRole("region", { name: "Queued prompts" }), queued = () => session("session-running").queue[0]!;
  await queue.getByRole("button", { name: "Edit" }).click();
  await expect(queue.getByRole("button", { name: "Save" })).toBeDisabled();
  await queue.getByLabel("Attach files").setInputFiles(file("notes.txt", "generated notes\n", "text/plain"));
  await expect(queue.getByRole("list", { name: "Attachments" }).getByRole("listitem")).toHaveText([/^notes\.txt\s*16 B/]);
  await queue.getByLabel("Attach files").setInputFiles(file("clip.mov", "generated", "video/quicktime"));
  await expect(queue.getByRole("list", { name: "Not attached" })).toContainText("Videos cannot be attached from a phone: clip.mov");
  await expectTouchTargets(queue.locator("button, .file-button"));
  await shot(page, "queued-attachments");
  await queue.getByRole("button", { name: "Save" }).click();
  await expect(queue.getByText("Attached: notes.txt")).toBeVisible();
  expect(queued()).toMatchObject({ text: "Also mention the new icon.", attachments: [{ kind: "local_file", path: "notes.txt" }] });
  // A text-only edit leaves the attachments to the computer.
  await queue.getByRole("button", { name: "Edit" }).click();
  await page.getByRole("textbox", { name: "Edit queued prompt" }).fill("Also mention the new icon, briefly.");
  await queue.getByRole("button", { name: "Save" }).click();
  await expect(queue.getByText("Also mention the new icon, briefly.")).toBeVisible();
  expect(gateway.commands.at(-1)!.command).not.toHaveProperty("attachments");
  expect(queued().attachments).toHaveLength(1);
  await queue.getByRole("button", { name: "Edit" }).click();
  await queue.getByRole("button", { name: "Remove notes.txt" }).click();
  await queue.getByRole("button", { name: "Save" }).click();
  await expect(queue.getByText("Attached: notes.txt")).toHaveCount(0);
  expect(queued().attachments).toEqual([]);
});

test.describe("in the Android shell", () => {
  const released = "notificationsEnabled: () => false, enableNotifications() {}, disableNotifications() {}";
  test("warns that a shell without a file picker opens nothing, and not in one that has it", async ({ page }) => {
    await page.addInitScript(`window.MoguriAndroid = { ${released} }`);
    await page.reload();
    await openSession(page, /Tidy the demo README/);
    await expect(composer(page).getByText("If the photo or file button opens nothing, this version of the Android app has no file picker yet. Update the app, or open this address in your browser to attach.")).toBeVisible();
    await shot(page, "android-no-file-picker");
    await page.addInitScript(`window.MoguriAndroid = { ${released}, appInfo: () => JSON.stringify({ versionName: "1.6.0", fileChooser: true }) }`);
    await page.reload();
    await openSession(page, /Tidy the demo README/);
    await expect(composer(page).getByLabel("Attach photos")).toBeVisible();
    await expect(composer(page).getByText(/has no file picker yet/)).toHaveCount(0);
  });
});
