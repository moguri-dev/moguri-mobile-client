import { afterEach, describe, expect, it, vi } from "vitest";
import { loadChatPosition, MAX_CHAT_POSITIONS, saveChatPosition, type ChatPosition } from "../src/ui/chat-position.ts";

const ORIGIN = "https://generated-laptop.example.ts.net", DEVICE = "device-generated", KEY = `moguri.phone.chat-position.v1:${ORIGIN}:${DEVICE}`;
const position: ChatPosition = { entryId: "generated-turn-3", offset: -120.5, lastMessageId: "generated-message-9" };

afterEach(() => { sessionStorage.clear(); localStorage.clear(); vi.restoreAllMocks(); });

describe("the place kept for a chat the reader left", () => {
  it("is kept for one computer, one pairing and one session, until the app is closed", () => {
    saveChatPosition(ORIGIN, DEVICE, "session-a", position);
    expect(loadChatPosition(ORIGIN, DEVICE, "session-a")).toEqual(position);
    expect(loadChatPosition(ORIGIN, DEVICE, "session-b")).toBeNull();
    expect(loadChatPosition(ORIGIN, "device-other", "session-a")).toBeNull();
    expect(loadChatPosition("https://generated-desktop.example.ts.net", DEVICE, "session-a")).toBeNull();
    expect(localStorage.length).toBe(0);
  });
  it("keeps a chat that had no message yet, and replaces an older place of the same session", () => {
    saveChatPosition(ORIGIN, DEVICE, "session-a", position);
    saveChatPosition(ORIGIN, DEVICE, "session-a", { entryId: "generated-turn-1", offset: 8, lastMessageId: null });
    expect(loadChatPosition(ORIGIN, DEVICE, "session-a")).toEqual({ entryId: "generated-turn-1", offset: 8, lastMessageId: null });
    expect(JSON.parse(sessionStorage.getItem(KEY)!)).toHaveLength(1);
  });
  it("forgets a session that was left at its end", () => {
    saveChatPosition(ORIGIN, DEVICE, "session-a", position);
    saveChatPosition(ORIGIN, DEVICE, "session-b", position);
    saveChatPosition(ORIGIN, DEVICE, "session-a", null);
    expect(loadChatPosition(ORIGIN, DEVICE, "session-a")).toBeNull();
    expect(loadChatPosition(ORIGIN, DEVICE, "session-b")).toEqual(position);
    saveChatPosition(ORIGIN, DEVICE, "session-b", null);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });
  it(`keeps at most ${MAX_CHAT_POSITIONS} sessions and drops the ones left longest ago`, () => {
    for (let index = 0; index < MAX_CHAT_POSITIONS; index++) saveChatPosition(ORIGIN, DEVICE, `session-${index}`, position);
    // Leaving the oldest one again makes it the newest.
    saveChatPosition(ORIGIN, DEVICE, "session-0", position);
    saveChatPosition(ORIGIN, DEVICE, "session-new", position);
    expect(JSON.parse(sessionStorage.getItem(KEY)!)).toHaveLength(MAX_CHAT_POSITIONS);
    expect(loadChatPosition(ORIGIN, DEVICE, "session-1")).toBeNull();
    expect(loadChatPosition(ORIGIN, DEVICE, "session-0")).toEqual(position);
    expect(loadChatPosition(ORIGIN, DEVICE, "session-2")).toEqual(position);
    expect(loadChatPosition(ORIGIN, DEVICE, "session-new")).toEqual(position);
  });
  it("keeps only the fields it knows", () => {
    sessionStorage.setItem(KEY, JSON.stringify([{ sessionId: "session-a", ...position, extra: "generated" }]));
    expect(loadChatPosition(ORIGIN, DEVICE, "session-a")).toEqual(position);
  });
  it.each([
    ["text that is not JSON", "{not json"], ["an object", JSON.stringify({ sessionId: "session-a", ...position })], ["no session", JSON.stringify([position])],
    ["an empty turn", JSON.stringify([{ sessionId: "session-a", ...position, entryId: "" }])], ["an offset that is not a number", JSON.stringify([{ sessionId: "session-a", ...position, offset: "12" }])],
    ["an offset without a value", JSON.stringify([{ sessionId: "session-a", ...position, offset: null }])], ["a last message that is not text", JSON.stringify([{ sessionId: "session-a", ...position, lastMessageId: 4 }])],
    ["one broken entry among good ones", JSON.stringify([{ sessionId: "session-a", ...position }, "generated"])],
  ])("discards %s and says so in the log", (_name, stored) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    sessionStorage.setItem(KEY, stored);
    expect(loadChatPosition(ORIGIN, DEVICE, "session-a")).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(logged).toHaveBeenCalledOnce();
  });
});
