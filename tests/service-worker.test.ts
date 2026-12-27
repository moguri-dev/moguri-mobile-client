// @vitest-environment node
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

async function shown(payload: unknown) {
  const handlers = new Map<string, (event: unknown) => void>(), notifications: { title: string; body: string; tag: string }[] = [];
  runInNewContext(await readFile(new URL("../public/sw.js", import.meta.url), "utf8"), { console, URL, self: {
    location: { hostname: "laptop.sample-net.ts.net", origin: "https://laptop.sample-net.ts.net" }, addEventListener: (type: string, handler: (event: unknown) => void) => handlers.set(type, handler),
    registration: { showNotification: async (title: string, { body, tag }: { body: string; tag: string }) => { notifications.push({ title, body, tag }); } },
  } });
  handlers.get("push")!({ data: { json: () => payload }, waitUntil: () => {} });
  return notifications;
}

/** Where a tap on the notification of `payload` takes the app when no window of it is open. */
async function tapped(payload: unknown) {
  const handlers = new Map<string, (event: unknown) => void>(), shownData: unknown[] = [], opened: string[] = [];
  let work: Promise<unknown> = Promise.resolve();
  runInNewContext(await readFile(new URL("../public/sw.js", import.meta.url), "utf8"), { console, URL, encodeURIComponent, self: {
    location: { hostname: "laptop.sample-net.ts.net", origin: "https://laptop.sample-net.ts.net" }, addEventListener: (type: string, handler: (event: unknown) => void) => handlers.set(type, handler),
    registration: { showNotification: async (_title: string, { data }: { data: unknown }) => { shownData.push(data); } },
    clients: { matchAll: async () => [], openWindow: async (target: string) => { opened.push(target); } },
  } });
  handlers.get("push")!({ data: { json: () => payload }, waitUntil: () => {} });
  handlers.get("notificationclick")!({ notification: { close: () => {}, data: shownData[0] }, waitUntil: (promise: Promise<unknown>) => { work = promise; } });
  await work;
  return opened;
}

describe("push notifications", () => {
  it("opens the session a notification is about, and an external session by its own address", async () => {
    expect(await tapped({ id: "n1", kind: "finished", sessionId: "session-done", at: "" })).toEqual(["/#session=session-done"]);
    expect(await tapped({ id: "external:r1", kind: "needs-input", sessionId: null, externalSessionId: "external-terminal", at: "" })).toEqual(["/#external=external-terminal"]);
    expect(await tapped({ id: "n3", kind: "stopped", sessionId: null, at: "" })).toEqual(["/"]);
  });
  it("names the session and quotes the response when the computer sent them", async () => {
    expect(await shown({ id: "n1", kind: "finished", sessionId: "s", at: "", title: "Tidy the demo", body: "The README is shorter." })).toEqual([{ title: "Tidy the demo (laptop)", body: "The README is shorter.", tag: "n1" }]);
  });
  it("shows a fixed sentence without them, and nothing for a kind it does not know", async () => {
    expect(await shown({ id: "stopped:s", kind: "stopped", sessionId: "s", at: "" })).toEqual([{ title: "Moguri (laptop)", body: "A session stopped.", tag: "stopped:s" }]);
    expect(await shown({ id: "n2", kind: "constructor", sessionId: "s", at: "" })).toEqual([]);
  });
});
