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

describe("push notifications", () => {
  it("names the session and quotes the response when the computer sent them", async () => {
    expect(await shown({ id: "n1", kind: "finished", sessionId: "s", at: "", title: "Tidy the demo", body: "The README is shorter." })).toEqual([{ title: "Tidy the demo (laptop)", body: "The README is shorter.", tag: "n1" }]);
  });
  it("shows a fixed sentence without them, and nothing for a kind it does not know", async () => {
    expect(await shown({ id: "stopped:s", kind: "stopped", sessionId: "s", at: "" })).toEqual([{ title: "Moguri (laptop)", body: "A session stopped.", tag: "stopped:s" }]);
    expect(await shown({ id: "n2", kind: "constructor", sessionId: "s", at: "" })).toEqual([]);
  });
});
