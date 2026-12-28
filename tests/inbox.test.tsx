import type { Attention } from "@moguri-dev/sdk";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../scripts/fake-gateway/fixtures.ts";
import type { PhoneClient } from "../src/gateway/client.ts";
import { Inbox } from "../src/ui/Inbox.tsx";

const show = (change: (entry: Attention) => Attention) => {
  const snapshot = fixtureSnapshot();
  render(<Inbox client={{ command: vi.fn() } as unknown as PhoneClient} snapshot={{ ...snapshot, attention: snapshot.attention.map(change) }} onOpen={vi.fn()} />);
};

afterEach(cleanup);

describe("Inbox", () => {
  it("names a pull request that is ready to merge", () => {
    show((entry) => entry.reason === "question" ? { ...entry, kind: "bell", reason: "pr-ready",
      pullRequest: { url: "https://github.com/fixture-owner/sample-project/pull/7", repo: "fixture-owner/sample-project", number: 7, headSha: "a".repeat(40) } } : entry);
    expect(screen.getByText("Ready to merge")).toBeTruthy();
  });
  it("names the pull request of a review that ended without a chat", () => {
    show((entry) => entry.reason === "question" ? { ...entry, sessionId: null, kind: "done", reason: "review-run",
      review: { runId: "fixture-run", status: "finished", pullRequest: { repository: "fixture-owner/sample-project", number: 7 }, notes: 2 } } : entry);
    expect(screen.getByText("Code review")).toBeTruthy();
    expect(screen.getByText("fixture-owner/sample-project#7")).toBeTruthy();
  });
  it("hides what was snoozed on the computer until it is due", () => {
    const hour = 3_600_000, at = (offset: number) => new Date(Date.now() + offset).toISOString();
    show((entry) => ({ ...entry, snooze: { until: entry.reason === "question" ? at(hour) : at(-hour) } }));
    expect(screen.queryByText("Question")).toBeNull();
    expect(screen.getByText("Approval")).toBeTruthy();
  });
});
