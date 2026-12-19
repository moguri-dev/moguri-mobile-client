// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hostLabel } from "../src/gateway/computer.ts";
import { PhoneClient } from "../src/gateway/client.ts";
import { githubScope, githubWritable, SessionGithub } from "../src/gateway/github.ts";
import { pairDevice } from "../src/gateway/pairing.ts";
import { patchRows, splitDiff } from "../src/ui/panes/diff.ts";
import { checkGroup, checksSummary, filterActivity } from "../src/ui/panes/github-text.ts";
import { NO_FILTERS, sessionRows } from "../src/ui/model.ts";
import { fixtureSnapshot, session } from "../scripts/fake-gateway/fixtures.ts";
import { FIXTURE_PR_URL } from "../scripts/fake-gateway/panes.ts";
import { startFakeGateway, type FakeGateway } from "../scripts/fake-gateway/server.ts";

const check = (state: string, conclusion: string | null) => ({ kind: "check", state, conclusion }) as Parameters<typeof checkGroup>[0];

describe("pane text", () => {
  it("numbers both sides of a patch and ignores the missing-newline marker", () => {
    expect(patchRows("@@ -4,2 +4,2 @@ demo\n same\n-old\n+new\n\\ No newline at end of file")).toEqual([
      { kind: "hunk", text: "demo" }, { kind: "context", oldLine: 4, newLine: 4, text: "same" }, { kind: "remove", oldLine: 5, text: "old" }, { kind: "add", newLine: 5, text: "new" },
    ]);
  });
  it("splits a Git diff into files, with deleted, renamed and binary ones named", () => {
    const files = splitDiff(["diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -1 +1 @@", "-a", "+b", "diff --git a/old.ts b/old.ts", "deleted file mode 100644", "--- a/old.ts", "+++ /dev/null", "@@ -1 +0,0 @@", "-gone",
      "diff --git a/x.ts b/y.ts", "similarity index 100%", "rename from x.ts", "rename to y.ts", "diff --git a/logo.png b/logo.png", "Binary files a/logo.png and b/logo.png differ", ""].join("\n"));
    expect(files.map(({ path, additions, deletions, note }) => [path, additions, deletions, note])).toEqual([["a.ts", 1, 1, null], ["old.ts", 0, 1, "Deleted."], ["y.ts", 0, 0, "Renamed."], ["logo.png", 0, 0, "Binary file."]]);
  });
  it("never calls an unknown or missing check successful", () => {
    expect([check("completed", "success"), check("completed", null), check("in_progress", null), check("completed", "timed_out"), check("completed", "neutral")].map(checkGroup)).toEqual(["passed", "unknown", "pending", "failing", "skipped"]);
    expect(checksSummary([])).toContain("Missing CI is not successful CI");
  });
  it("shows only unresolved threads when asked, newest first", () => {
    const entry = (id: number, state: string) => ({ id, kind: "comment", state, updatedAt: `2026-01-0${id}T00:00:00Z` }) as Parameters<typeof filterActivity>[0][number];
    expect(filterActivity([], [entry(1, "unresolved"), entry(2, "resolved"), entry(3, "unresolved")], "unresolved", true).map(({ id }) => id)).toEqual([3, 1]);
  });
  it("names a computer by the first part of its address", () => {
    expect([hostLabel("laptop.sample-net.ts.net"), hostLabel("127.0.0.1"), hostLabel("localhost")]).toEqual(["laptop", "127.0.0.1", "localhost"]);
  });
});

describe("session filters", () => {
  it("finds drafts, queued and free chats with the shared statuses", () => {
    const base = fixtureSnapshot();
    const snapshot = { ...base, sessions: [...base.sessions, session("session-draft", "Plan a demo", { projectId: null, status: "stopped", draft: { revision: 1, text: "half written", attachments: [] }, messages: base.sessions[0]!.messages })] };
    const ids = (filters: Partial<typeof NO_FILTERS>) => sessionRows(snapshot, { ...NO_FILTERS, ...filters }).map((row) => row.session.id);
    expect(ids({ statuses: ["draft"] })).toEqual(["session-draft"]);
    expect(ids({ statuses: ["stopped"] })).toEqual(["session-draft"]);
    expect(ids({ statuses: ["queued"] })).toEqual(["session-running"]);
    expect(ids({ project: "" })).toEqual(["session-draft"]);
    expect(ids({ query: "notes sample-project" })).toEqual(["session-running"]);
  });
});

describe("reviewed GitHub changes against the fake gateway", () => {
  let gateway: FakeGateway, client: PhoneClient;
  beforeEach(async () => {
    gateway = await startFakeGateway({ pairingCode: "ABCD-1234", terminals: false });
    client = new PhoneClient(gateway.origin, await pairDevice(gateway.origin, "ABCD-1234", "Test phone"));
    await client.connect();
  });
  afterEach(async () => { client.disconnect(); await gateway.close(); });
  const github = () => { const snapshot = client.getState().snapshot!; return new SessionGithub(client, githubScope(snapshot.sessions.find((entry) => entry.id === "session-done")!)!); };

  it("reads a linked pull request with phone terminals off, and no other repository's", async () => {
    expect((await github().linked(FIXTURE_PR_URL)).item.number).toBe(12);
    await expect(github().linked("https://github.com/another-owner/another-project/pull/12")).rejects.toThrow(/another repository/);
  });
  it("sends a change with every confirmation and reads its result", async () => {
    const { source } = await github().linked(FIXTURE_PR_URL), { repository, account, number } = source;
    const result = await github().settle(await github().execute(await github().preview({ kind: "github.pr.merge", repository, account, number, method: "squash" })));
    expect(result.result?.resource?.state).toBe("merged");
    expect(gateway.githubActions()).toEqual(["github.pr.merge"]);
  });
  it("keeps a force push on the phone", async () => {
    await expect(client.command({ type: "github.execute", scope: github().scope, action: { kind: "git.push", remote: "origin", branch: "demo", forceWithLease: true }, expectedDigest: "d".repeat(64), confirmations: [], confirm: true })).rejects.toMatchObject({ code: "phone_scope" });
    expect(gateway.commands).toHaveLength(0);
  });
  it("offers changes only from a writable session on the computer itself", () => {
    const snapshot = fixtureSnapshot(), base = snapshot.sessions[3]!;
    expect(githubWritable(base, snapshot)).toBe(true);
    for (const change of [{ mode: "read-only" as const }, { kind: "side" as const }, { status: "archived" as const }, { projectId: null }]) expect(githubWritable({ ...base, ...change } as typeof base, snapshot)).toBe(false);
  });
});
