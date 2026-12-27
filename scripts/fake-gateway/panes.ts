import { randomUUID } from "node:crypto";
import type { GithubAction, GithubBrowse, GithubItem, GithubOperation, GithubPreview, GithubScope, GithubSourceBinding, PlatformQuery, Session } from "@moguri-dev/sdk";
import { FIXTURE_PROFILE } from "./fixtures.ts";
import { GatewayError } from "./errors.ts";

/** A generated repository behind the session panes: one pull request, two issues and a small folder. Nothing here reaches GitHub or Git. */
export const REPOSITORY = "sample-owner/sample-project";
const ACCOUNT = "sample-user", ACCOUNT_ID = `${ACCOUNT}:42`, HEAD = "a".repeat(40), DIGEST = "d".repeat(64);
export const FIXTURE_PR_URL = `https://github.com/${REPOSITORY}/pull/12`;
const at = "2026-01-02T09:10:00.000Z", url = (path: string) => `https://github.com/${REPOSITORY}/${path}`;
const item = (kind: GithubItem["kind"], id: number, title: string, change: Partial<GithubItem> = {}): GithubItem =>
  ({ kind, id, title, body: "", state: "open", url: null, updatedAt: at, author: ACCOUNT, headSha: null, conclusion: null, ...change });
const PATCH = ["@@ -1,4 +1,5 @@ export function widget()", " export function widget() {", "-  return \"sample\";", "+  const name = \"demo\";", "+  return name;", " }", " // end"].join("\n");
export const WORKING_DIFF = ["diff --git a/src/widgets/demo-widget.ts b/src/widgets/demo-widget.ts", "index 1111111..2222222 100644", "--- a/src/widgets/demo-widget.ts", "+++ b/src/widgets/demo-widget.ts", PATCH, ""].join("\n");
const FOLDER: Record<string, string[]> = { ".": ["docs/", "src/", "README.md"], src: ["src/widgets/"], "src/widgets": ["src/widgets/demo-widget.ts"], docs: [] };
const TEXT: Record<string, string> = { "README.md": "# Sample project\n\nGenerated for tests.\n", "src/widgets/demo-widget.ts": "export function widget() {\n  const name = \"demo\";\n  return name;\n}\n" };


export function fakePanes(update: (id: string, change: (session: Session) => Partial<Session>) => void) {
  const pulls = new Map<number, GithubItem>([[12, item("pull", 12, "Rename the sample widget", { number: 12, url: FIXTURE_PR_URL, body: "Renames **SampleWidget** to `DemoWidget`.", headSha: HEAD, base: "main", head: "demo-rename",
    draft: false, changedFiles: 2, commits: 1, labels: [{ name: "demo", color: "a58acf" }], assignees: [], reviewers: [] })]]);
  const issues = new Map<number, GithubItem>([[7, item("issue", 7, "The sample widget has an old name", { number: 7, url: url("issues/7"), body: "Please rename it.", labels: [{ name: "demo", color: null }] })],
    [8, item("issue", 8, "Write a demo guide", { number: 8, url: url("issues/8") })]]);
  const comments: GithubItem[] = [item("review", 90, "", { author: "sample-reviewer", state: "CHANGES_REQUESTED", body: "Please keep the old export for one release." }), item("event", 91, "demo", { state: "labeled" })];
  const operations = new Map<string, { operation: GithubOperation; preview: GithubPreview; resource: GithubItem | null }>();
  const actions: GithubAction[] = [];
  let branch = "demo-rename";
  const binding = (scope: GithubScope) => ({ env: "Local", profileId: FIXTURE_PROFILE, projectId: scope.projectId, workspaceId: scope.workspaceId ?? null,
    root: { root: "/Users/sample/workspace/sample-project", device: "1", inode: "2" }, configurationRevision: 1, policyRevision: 1, permissionRevision: 1 }) as GithubSourceBinding;

  const browse = (input: GithubBrowse): GithubItem[] => {
    switch (input.resource) {
      case "pulls": return [...pulls.values()].filter((pull) => input.state === "all" || pull.state === "open");
      case "issues": return [...issues.values()].filter((issue) => input.state === "all" || issue.state === "open");
      case "search": return [...pulls.values(), ...issues.values()].filter((entry) => (input.query.includes("is:pr") ? entry.kind === "pull" : entry.kind === "issue") && entry.title.toLowerCase().includes(input.query.split(" is:")[0]!.toLowerCase()));
      case "files": return [item("file", 1, "src/widgets/demo-widget.ts", { path: "src/widgets/demo-widget.ts", state: "modified", additions: 2, deletions: 1, patch: PATCH }),
        item("file", 2, "docs/logo.png", { path: "docs/logo.png", state: "added", additions: 0, deletions: 0, patch: null })];
      case "contents": return [item("content", 1, input.path, { path: input.path, state: "file", body: TEXT[input.path] ?? "" })];
      case "timeline": return comments;
      case "threads": return comments.filter((entry) => entry.path).map((entry) => ({ ...entry, state: "unresolved" }));
      case "commits": return [item("commit", 1, "Rename the widget", { headSha: HEAD, url: url(`commit/${HEAD}`) })];
      case "checks": return [item("check", 1, "unit", { state: "completed", conclusion: "success", runId: 5 }), item("check", 2, "lint", { state: "completed", conclusion: "failure", runId: 5, url: url("actions/runs/5") })];
      case "runs": return [item("run", 5, "CI", { state: "completed", conclusion: "failure" })];
      case "labels": return ["demo", "docs"].map((name, index) => item("label", index, name));
      case "assignees": return [ACCOUNT, "sample-reviewer"].map((name, index) => item("user", index, name));
      default: throw new GatewayError(403, "phone_scope", "A paired phone cannot read that. Use Moguri on your computer.");
    }
  };
  const perform = (action: GithubAction): GithubItem | null => {
    const pull = "number" in action ? pulls.get(action.number) : undefined, set = (change: Partial<GithubItem>) => { if (pull) pulls.set(pull.number!, { ...pull, ...change }); return pull ? { ...pull, ...change } : null; };
    switch (action.kind) {
      case "github.pr.draft": return set({ draft: action.draft });
      case "github.pr.merge": return set({ state: "merged", headBranch: "exists" });
      case "github.branch.delete": return set({ headBranch: "deleted" });
      case "github.pr.update": return set({ ...(action.title ? { title: action.title } : {}), ...(action.body !== undefined ? { body: action.body } : {}) });
      case "github.issue.labels": return set({ labels: action.labels.map((name) => ({ name, color: null })) });
      case "github.issue.assignees": return set({ assignees: action.assignees });
      case "github.pr.reviewers": return set({ reviewers: action.operation === "request" ? [...pull?.reviewers ?? [], ...action.reviewers] : (pull?.reviewers ?? []).filter((login) => !action.reviewers.includes(login)) });
      case "github.review.comment": { const comment = item("comment", 100 + comments.length, "", { body: action.body, path: action.path, line: action.line }); comments.push(comment); return comment; }
      case "github.pr.create": case "github.pr.revert": {
        const number = 20 + pulls.size, created = item("pull", number, action.kind === "github.pr.create" ? action.title : `Revert "${pull?.title}"`, { number, url: url(`pull/${number}`), headSha: HEAD, base: "main", head: branch, draft: action.draft ?? false });
        pulls.set(number, created); return created;
      }
      case "github.issue.create": { const number = 40 + issues.size, created = item("issue", number, action.title, { number, url: url(`issues/${number}`), body: action.body }); issues.set(number, created); return created; }
      case "git.branch.rename": branch = action.to; return null;
      case "git.branch.create": branch = action.branch; return null;
      default: return null;
    }
  };
  const run = (preview: GithubPreview): string => {
    const id = randomUUID(), { action, scope } = preview.document, watch = action.kind === "github.ci.watch" ? action : null;
    actions.push(action);
    const resource = perform(action);
    operations.set(id, { preview, resource, operation: { id, profileId: FIXTURE_PROFILE, projectId: scope.projectId, workspaceId: scope.workspaceId ?? null, root: binding(scope).root, kind: action.kind, jobId: `job-${id}`,
      status: watch ? "running" : "completed", cancelRequested: false, diagnostic: null, createdAt: at, updatedAt: at,
      ...(watch ? { ci: { version: 1, target: { repository: REPOSITORY, account: ACCOUNT, accountId: ACCOUNT_ID, number: watch.prNumber!, headSha: watch.headSha }, state: "running" } } : {}) } as unknown as GithubOperation });
    return id;
  };

  return {
    /** Every change that was confirmed on the phone, in order. */
    actions,
    operations: () => [...operations.values()].map(({ operation }) => operation),
    execute(command: { scope: GithubScope; action: GithubAction; expectedDigest: string; confirmations?: string[] }): string {
      const preview = previewOf(command.scope, command.action);
      if (command.expectedDigest !== preview.digest || preview.document.confirmations.some((text) => !command.confirmations?.includes(text))) throw new GatewayError(409, "github_review", "The review changed. Nothing was sent.");
      return run(preview);
    },
    cancel(jobId: string) {
      const entry = [...operations.values()].find(({ operation }) => operation.jobId === jobId);
      if (!entry) throw new GatewayError(404, "job_missing", "That job is not running.");
      entry.operation = { ...entry.operation, status: "cancelled" };
    },
    pull: (number: number) => pulls.get(number),
    /** Adds a pull request or changes one, as someone else does on GitHub. */
    setPull(number: number, change: Partial<GithubItem>) {
      pulls.set(number, { ...pulls.get(number) ?? item("pull", number, `Generated pull request ${number}`, { number, url: url(`pull/${number}`), headSha: HEAD, base: "main", head: `demo-${number}`, draft: false }), ...change });
    },
    link(sessionId: string, number: number) { update(sessionId, () => ({ prUrl: pulls.get(number)?.url ?? null })); },
    read(query: PlatformQuery): unknown {
      switch (query.type) {
        case "session.git": return { type: query.type, branch, status: " M src/widgets/demo-widget.ts\n?? notes.txt", diff: WORKING_DIFF };
        case "session.files": return { type: query.type, entries: FOLDER[query.path] ?? [] };
        case "session.file": return { type: query.type, path: query.path, text: TEXT[query.path] ?? "" };
        case "plan.read": return { type: query.type, exists: true, path: "/Users/sample/workspace/sample-project/docs/plan.md", text: "# Plan\n\n- Rename the widget\n", revision: null };
        case "session.pr_status": return { type: query.type, status: { url: query.url, state: "open", headSha: HEAD, headRef: "demo-rename", branch, mergeable: true, mergeableState: "clean", reviewers: ["sample-reviewer"],
          failedChecks: ["lint"], runningChecks: 0, totalChecks: 2, checkedAt: new Date().toISOString(), actions: [{ kind: "address-review", available: true, reason: "sample-reviewer left a review." },
            { kind: "fix-conflicts", available: false, reason: "No conflicts." }, { kind: "fix-ci", available: true, reason: "lint failed." }] } };
        case "github.project": return { type: query.type, boundary: "controller-gh-account-not-ssh", account: ACCOUNT, accountId: ACCOUNT_ID, repository: REPOSITORY, defaultBranch: "main", branch,
          url: `https://github.com/${REPOSITORY}`, binding: binding(query.scope), warning: "", remote: { name: "origin", fetchUrl: url(""), pushUrls: [url("")] } };
        case "github.source": {
          const found = (query.source.kind === "pull" ? pulls : issues).get(query.source.number);
          if (!found) throw new GatewayError(404, "github_missing", "GitHub has no such item.");
          return { type: query.type, source: query.source, accountId: ACCOUNT_ID, binding: binding(query.scope), item: found, digest: DIGEST, warning: "" };
        }
        case "github.browse": return { type: query.type, boundary: "controller-gh-account-not-ssh", account: ACCOUNT, accountId: ACCOUNT_ID, repository: REPOSITORY, resource: query.input.resource, page: query.input.page ?? 1, perPage: 30, nextPage: null, items: browse(query.input), warning: "" };
        case "github.preview": return { type: query.type, preview: previewOf(query.scope, query.action) };
        case "github.read": {
          const entry = operations.get(query.operationId);
          if (!entry) throw new GatewayError(404, "github_operation", "That change is not recorded.");
          return { type: query.type, operation: entry.operation, document: entry.preview.document, result: { resource: entry.resource } };
        }
        default: throw new GatewayError(403, "phone_scope", "A paired phone cannot read that. Use Moguri on your computer.");
      }
    },
  };
}
function previewOf(scope: GithubScope, action: GithubAction): GithubPreview {
  const account = action.kind.startsWith("git.") ? null : ACCOUNT_ID, confirmations = action.kind === "github.pr.merge" ? ["I reviewed this exact commit and want to merge it."] : action.kind === "git.push" ? [`Push ${action.branch} to origin.`] : [];
  return { digest: DIGEST, document: { scope, action, accountId: account, warnings: action.kind === "github.pr.merge" ? ["Some checks failed on this commit."] : [], confirmations } as unknown as GithubPreview["document"] };
}
