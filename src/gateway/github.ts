import { githubItemIdentity, type GithubAction, type GithubBrowse, type GithubItem, type GithubOperation, type GithubPreview, type GithubScope, type GithubSourceBinding, type GithubWorkSource, type PlatformResponse, type Session, type Snapshot } from "@moguri-dev/sdk";
import type { PhoneClient } from "./client.ts";

export type GithubProject = Extract<PlatformResponse, { type: "github.project" }>;
export type GithubRead = Extract<PlatformResponse, { type: "github.read" }>;
/** One issue or pull request as read through the project's account. `digest` is what a link or a new session is reviewed against. */
export interface GithubSelection { context: GithubProject; source: GithubWorkSource; binding: GithubSourceBinding; item: GithubItem; digest: string }
export interface GithubPages { items: GithubItem[]; more: boolean }
type WithoutPage<T> = T extends unknown ? Omit<T, "page" | "perPage" | "repository" | "account"> : never;

const MAX_PAGES = 10, PER_PAGE = 100;
const WAIT_MS = 60_000, POLL_MS = 700;

/** The Local project a session's GitHub reads and changes use, or null when it has none. */
export function githubScope(session: Session): GithubScope | null {
  return session.projectId && session.controls.env === "Local"
    ? { env: "Local", projectId: session.projectId, sessionId: session.id, ...(session.workspaceId ? { workspaceId: session.workspaceId } : {}) } : null;
}
/** The desktop's rule: reviewed GitHub changes start only from a Local agent session that is not read-only or archived. */
export function githubWritable(session: Session, snapshot: Snapshot): boolean {
  return Boolean(githubScope(session) && snapshot.policy.allowedEnvs.includes("Local") && session.kind === "agent" && session.mode === "agent" &&
    session.pendingMode !== "read-only" && session.status !== "archived");
}

/** GitHub reads and reviewed changes for one session, always in its project's own repository and account. */
export class SessionGithub {
  constructor(readonly client: PhoneClient, readonly scope: GithubScope) {}

  project(signal?: AbortSignal): Promise<GithubProject> { return this.client.query({ type: "github.project", scope: this.scope }, signal); }
  async item(context: GithubProject, kind: "issue" | "pull", number: number, signal?: AbortSignal): Promise<GithubSelection> {
    const source: GithubWorkSource = { kind, repository: context.repository, account: context.account, accountId: context.accountId, number };
    const value = await this.client.query({ type: "github.source", scope: this.scope, source }, signal);
    if (value.accountId !== context.accountId) throw new Error("The GitHub account changed while reading this. Reload it.");
    return { context, source, binding: value.binding, item: value.item, digest: value.digest };
  }
  /** A linked item by its GitHub address. An item of another repository is refused before anything is read. */
  async linked(url: string, signal?: AbortSignal): Promise<GithubSelection> {
    const identity = githubItemIdentity(url), context = await this.project(signal);
    if (identity.repository.toLowerCase() !== context.repository.toLowerCase()) throw new Error("This item belongs to another repository, so this project's account did not read it.");
    return this.item(context, identity.kind, identity.number, signal);
  }
  async page(context: GithubProject, input: WithoutPage<GithubBrowse>, page: number, perPage: number, signal?: AbortSignal): Promise<{ items: GithubItem[]; nextPage: number | null }> {
    const value = await this.client.query({ type: "github.browse", scope: this.scope, input: { ...input, repository: context.repository, account: context.account, page, perPage } as GithubBrowse }, signal);
    if (value.accountId !== context.accountId) throw new Error("The GitHub account changed while reading this. Reload it.");
    return value;
  }
  /** Every page up to a bound. `more` says that GitHub has further items. */
  async all(context: GithubProject, input: WithoutPage<GithubBrowse>, signal?: AbortSignal): Promise<GithubPages> {
    const items: GithubItem[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const value = await this.page(context, input, page, PER_PAGE, signal);
      items.push(...value.items);
      if (!value.nextPage) return { items, more: false };
    }
    return { items, more: true };
  }
  async preview(action: GithubAction): Promise<GithubPreview> { return (await this.client.query({ type: "github.preview", scope: this.scope, action })).preview; }
  /** Sends a reviewed change once and returns its operation ID. The caller shows every confirmation first. */
  async execute(review: GithubPreview): Promise<string> {
    const { scope, action, confirmations } = review.document;
    const { id } = await this.client.commandReply({ type: "github.execute", scope, action, expectedDigest: review.digest, confirmations, confirm: true });
    if (!id) throw new Error("Moguri did not confirm the change. Check it on GitHub before trying again.");
    return id;
  }
  read(operationId: string, signal?: AbortSignal): Promise<GithubRead> { return this.client.query({ type: "github.read", operationId }, signal); }
  /** Follows a sent change to its recorded result. It never sends the change again. */
  async settle(operationId: string): Promise<GithubRead> {
    const deadline = Date.now() + WAIT_MS;
    for (;;) {
      const value = await this.read(operationId);
      if (value.operation.status !== "running") {
        if (value.operation.status === "completed") return value;
        throw new Error(value.operation.diagnostic ?? `The change is ${value.operation.status}. It was not sent again.`);
      }
      if (Date.now() >= deadline) throw new Error("The change is still running. It was not sent again; check it on GitHub.");
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }
  async cancel(operation: Pick<GithubOperation, "jobId">): Promise<void> { await this.client.commandReply({ type: "job.cancel", jobId: operation.jobId }); }
}
