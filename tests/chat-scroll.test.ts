import type { Snapshot } from "@moguri-dev/sdk";
import { describe, expect, it } from "vitest";
import { fixtureSnapshot, longChat } from "../scripts/fake-gateway/fixtures.ts";
import { atEnd, chatTurns, END_SLACK, hasUnseen, keepsFollowing, placeToKeep, turnAtTop, turnPreview, turnTime, turnToRestore } from "../src/ui/chat-scroll.ts";

/** The fixture profile with a generated chat in one of its sessions. */
function withChat(messages = longChat(3)) {
  const base = fixtureSnapshot(), session = { ...base.sessions.find((entry) => entry.id === "session-done")!, messages };
  return { snapshot: { ...base, sessions: base.sessions.map((entry) => entry.id === session.id ? session : entry) } as Snapshot, session };
}
const page = (top: number, height = 5000, view = 800) => ({ top, height, view });

describe("the turns of a chat", () => {
  it("lists the prompts in order, with the ID the SDK gives each", () => {
    const { snapshot, session } = withChat(), turns = chatTurns(snapshot, session);
    expect(turns.map((turn) => [turn.kind, turn.messageId, turn.messageIndex, turn.text])).toEqual([
      ["prompt", "long-prompt-1", 0, "Generated prompt 1: what grows in sample bed 1?"], ["prompt", "long-prompt-2", 2, "Generated prompt 2: what grows in sample bed 2?"],
      ["prompt", "long-prompt-3", 4, "Generated prompt 3: what grows in sample bed 3?"],
    ]);
    expect(new Set(turns.map((turn) => turn.id)).size).toBe(3);
  });
  it("leaves out answered questions and prompts the chat does not show", () => {
    const [prompt, reply] = longChat(1), { snapshot, session } = withChat([{ ...prompt!, id: "generated-empty", text: "  " }, prompt!, reply!]);
    const answered = { ...fixtureSnapshot().questions[0]!, sessionId: session.id, turnId: reply!.turnId, stepId: reply!.id, status: "answered", answer: { actor: "user", text: "Generated answer", answeredAt: reply!.timestamp } };
    const turns = chatTurns({ ...snapshot, questions: [answered] } as unknown as Snapshot, session);
    expect(turns.map((turn) => turn.messageId)).toEqual(["long-prompt-1"]);
  });
  it("has none in a chat without prompts", () => {
    const { snapshot, session } = withChat(fixtureSnapshot().sessions.find((entry) => entry.id === "session-done")!.messages);
    expect(chatTurns(snapshot, session)).toEqual([]);
  });
});

describe("following the end of a chat", () => {
  it(`counts ${END_SLACK} px before the end as the end`, () => {
    expect(atEnd(page(4200))).toBe(true);
    expect(atEnd(page(4101))).toBe(true);
    expect(atEnd(page(4100))).toBe(false);
    expect(atEnd(page(0, 600, 800))).toBe(true);
  });
  it("stops once the reader scrolls up and away from the end", () => {
    expect(keepsFollowing(true, page(4200), page(4150))).toBe(true);
    expect(keepsFollowing(true, page(4200), page(3900))).toBe(false);
  });
  it("goes on while a reply grows under the reader", () => {
    expect(keepsFollowing(true, page(4200), page(4200, 5600))).toBe(true);
  });
  it("is not stopped by a shorter page or a screen that changed size", () => {
    expect(keepsFollowing(true, page(4200), page(3000, 4200))).toBe(true);
    expect(keepsFollowing(true, page(4200), page(4000, 5000, 500))).toBe(true);
  });
  it("stays off while the reader moves around further up, and resumes at the end", () => {
    expect(keepsFollowing(false, page(1000), page(2000))).toBe(false);
    expect(keepsFollowing(false, page(1000), page(400))).toBe(false);
    expect(keepsFollowing(false, page(1000), page(4150))).toBe(true);
  });
});

describe("the turn at the top of the screen", () => {
  const anchors = [{ id: "one", top: -900 }, { id: "two", top: -40 }, { id: "three", top: 300 }];
  it("is the last prompt at or above the line under the top bar", () => {
    expect(turnAtTop(anchors, 100)?.id).toBe("two");
    expect(turnAtTop(anchors, 300)?.id).toBe("three");
    expect(turnAtTop(anchors, -500)?.id).toBe("one");
  });
  it("is the first prompt while the reader is above them all, and nothing in a chat without prompts", () => {
    expect(turnAtTop([{ id: "one", top: 400 }, { id: "two", top: 900 }], 100)?.id).toBe("one");
    expect(turnAtTop([], 100)).toBeNull();
  });
});

describe("what is remembered when the reader leaves", () => {
  it("is the turn at the top and how far its prompt is from the top bar", () => {
    expect(placeToKeep(false, { id: "two", top: -40 }, 100)).toEqual({ entryId: "two", offset: -140 });
  });
  it("is nothing at the end of the chat or without a prompt", () => {
    expect(placeToKeep(true, { id: "two", top: -40 }, 100)).toBeNull();
    expect(placeToKeep(false, null, 100)).toBeNull();
  });
});

describe("where a chat reopens", () => {
  const { snapshot, session } = withChat(), turns = chatTurns(snapshot, session);
  it("is the turn that was kept", () => {
    expect(turnToRestore({ entryId: turns[1]!.id, offset: -30, lastMessageId: "long-reply-3" }, turns)).toBe(turns[1]);
  });
  it("is the end when nothing was kept or the turn is gone", () => {
    expect(turnToRestore(null, turns)).toBeNull();
    expect(turnToRestore({ entryId: "generated-missing", offset: 0, lastMessageId: null }, turns)).toBeNull();
  });
});

describe("new messages since the reader left the end", () => {
  const messages = [{ id: "a" }, { id: "b" }, { id: "c" }];
  it("are the ones after the last message they saw", () => {
    expect(hasUnseen(messages, "c")).toBe(false);
    expect(hasUnseen(messages, "b")).toBe(true);
    expect(hasUnseen(messages, null)).toBe(true);
    expect(hasUnseen([], null)).toBe(false);
  });
  it("are not claimed when the message they saw is gone", () => {
    expect(hasUnseen(messages, "generated-missing")).toBe(false);
  });
});

describe("a turn in the list", () => {
  it("shows its prompt on one line, cut when it is long", () => {
    expect(turnPreview("  Generated\n\nprompt\twith   gaps ")).toBe("Generated prompt with gaps");
    const long = turnPreview("generated ".repeat(40));
    expect(Array.from(long)).toHaveLength(120);
    expect(long.endsWith("...")).toBe(true);
  });
  it("shows the time today and the date as well before that", () => {
    const now = new Date(2026, 0, 2, 18, 0), time = new Date(2026, 0, 2, 9, 5).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    expect(turnTime(new Date(2026, 0, 2, 9, 5).toISOString(), now)).toBe(time);
    expect(turnTime(new Date(2026, 0, 1, 9, 5).toISOString(), now)).toBe(`${new Date(2026, 0, 1).toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`);
  });
});
