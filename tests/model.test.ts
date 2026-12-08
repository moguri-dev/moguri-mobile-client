import { describe, expect, it } from "vitest";
import { inboxEntries, openQuestions, projectName, sessionRows } from "../src/ui/model.ts";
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
  it("finds only open questions of one session", () => {
    expect(openQuestions(fixtureSnapshot(), "session-question").map((question) => question.id)).toEqual(["question-1"]);
    expect(openQuestions(fixtureSnapshot(), "session-done")).toEqual([]);
  });
});
