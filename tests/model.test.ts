import { describe, expect, it } from "vitest";
import { conversationItems, inboxEntries, movedQueue, openQuestions, projectName, sessionRows, toolSummary } from "../src/ui/model.ts";
import { fixtureSnapshot } from "../scripts/fake-gateway/fixtures.ts";

describe("view model", () => {
  it("lists sessions that need you first", () => {
    const rows = sessionRows(fixtureSnapshot());
    expect(rows.slice(0, 2).every((row) => row.needsYou)).toBe(true);
    expect(rows.map((row) => row.session.id).slice(2)).toEqual(["session-done", "session-running"]);
  });
  it("shows active inbox items newest first with their session titles", () => {
    expect(inboxEntries(fixtureSnapshot()).map((entry) => [entry.attention.reason, entry.title])).toEqual([
      ["approval", "Run the fixture test suite"], ["question", "Rename the sample widget"],
    ]);
  });
  it("names the project of each session and leaves free chats without one", () => {
    const snapshot = fixtureSnapshot();
    expect(sessionRows(snapshot).map((row) => row.project)).toEqual(Array(4).fill("sample-project"));
    expect(inboxEntries(snapshot).map((entry) => entry.project)).toEqual(["sample-project", "sample-project"]);
    expect(projectName(snapshot, { projectId: null })).toBeNull();
    expect(projectName(snapshot, { projectId: "project-removed" })).toBeNull();
  });
  it("folds tool results between messages and names what each step did", () => {
    const items = conversationItems(fixtureSnapshot().sessions.find((session) => session.id === "session-done")!.messages);
    expect(items.map((item) => item.kind === "tools" ? item.steps.map(toolSummary) : item.message.id)).toEqual(["m5a", ["wc -l README.md", "npm run lint"], "m5"]);
  });
  it("moves a queued prompt one place and stops at the ends", () => {
    const queue = ["a", "b", "c"].map((id) => ({ id }));
    expect(movedQueue(queue, "b", -1)).toEqual(["b", "a", "c"]);
    expect(movedQueue(queue, "b", 1)).toEqual(["a", "c", "b"]);
    expect(movedQueue(queue, "a", -1)).toEqual(["a", "b", "c"]);
    expect(movedQueue(queue, "c", 1)).toEqual(["a", "b", "c"]);
  });
  it("finds only open questions of one session", () => {
    expect(openQuestions(fixtureSnapshot(), "session-question").map((question) => question.id)).toEqual(["question-1"]);
    expect(openQuestions(fixtureSnapshot(), "session-done")).toEqual([]);
  });
});
