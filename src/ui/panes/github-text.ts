import type { GithubItem } from "@moguri-dev/sdk";

export type ItemTone = "open" | "closed" | "merged" | "draft";
/** GitHub's own words and colors for an issue or pull request. */
export function itemState(kind: "issue" | "pull", item: Pick<GithubItem, "state" | "draft">): { tone: ItemTone; label: string } {
  if (kind === "issue") return item.state === "closed" ? { tone: "merged", label: "Closed" } : { tone: "open", label: "Open" };
  if (item.state === "merged") return { tone: "merged", label: "Merged" };
  if (item.state === "closed") return { tone: "closed", label: "Closed" };
  return item.draft ? { tone: "draft", label: "Draft" } : { tone: "open", label: "Open" };
}

const FAILED = new Set(["failure", "timed_out", "startup_failure", "action_required", "cancelled", "stale"]);
export type CheckGroup = "failing" | "pending" | "unknown" | "skipped" | "passed";
export const CHECK_GROUPS: readonly { id: CheckGroup; label: string }[] = [
  { id: "failing", label: "Failing" }, { id: "pending", label: "In progress" }, { id: "unknown", label: "Unknown result" }, { id: "skipped", label: "Skipped" }, { id: "passed", label: "Successful" },
];
/** A completed check without a known conclusion is unknown, never successful. */
export function checkGroup(item: Pick<GithubItem, "kind" | "state" | "conclusion">): CheckGroup {
  if (item.kind === "status") return item.state === "success" ? "passed" : item.state === "pending" ? "pending" : item.state === "failure" || item.state === "error" ? "failing" : "unknown";
  if (item.state !== "completed") return "pending";
  if (!item.conclusion) return "unknown";
  if (FAILED.has(item.conclusion)) return "failing";
  if (item.conclusion === "skipped" || item.conclusion === "neutral") return "skipped";
  return item.conclusion === "success" ? "passed" : "unknown";
}
export function checksSummary(checks: readonly GithubItem[]): string {
  const groups = new Set(checks.map(checkGroup));
  return !checks.length ? "No checks reported on this commit. Missing CI is not successful CI." : groups.has("failing") ? "Some checks were not successful." :
    groups.has("pending") ? "Some checks have not finished yet." : groups.has("unknown") ? "Some checks finished without a known result." : "All checks have passed.";
}

/** "just now", "4m ago", "3d ago", then the date. */
export function relativeTime(iso: string | null | undefined, now = Date.now()): string {
  const at = Date.parse(iso ?? "");
  if (!Number.isFinite(at)) return "";
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h ago`;
  if (minutes < 30 * 24 * 60) return `${Math.floor(minutes / (24 * 60))}d ago`;
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

const EVENTS: Record<string, string> = {
  labeled: "added the label", unlabeled: "removed the label", assigned: "assigned", unassigned: "unassigned", review_requested: "requested a review from",
  review_request_removed: "removed the review request for", ready_for_review: "marked this as ready for review", convert_to_draft: "converted this to a draft",
  closed: "closed this", reopened: "reopened this", merged: "merged this", head_ref_force_pushed: "force-pushed the branch", head_ref_deleted: "deleted the branch",
  head_ref_restored: "restored the branch", base_ref_changed: "changed the base branch to", referenced: "referenced this in a commit", cross_referenced: "mentioned this in",
  auto_merge_enabled: "enabled auto-merge", auto_merge_disabled: "disabled auto-merge",
};
const REVIEWS: Record<string, string> = { APPROVED: "approved these changes", CHANGES_REQUESTED: "requested changes", COMMENTED: "reviewed", DISMISSED: "had a review dismissed" };
/** What one timeline entry says after its author's name. */
export function activityText(entry: GithubItem): string {
  if (entry.kind === "commit") return `committed ${entry.headSha?.slice(0, 7) ?? ""}: ${entry.title}`;
  if (entry.kind === "event") return entry.state === "renamed" ? `changed the title from "${entry.body}" to "${entry.title}"` : `${EVENTS[entry.state] ?? entry.state.replaceAll("_", " ")}${entry.title ? ` ${entry.title}` : ""}`;
  if (entry.kind === "review") return REVIEWS[entry.state] ?? `reviewed (${entry.state.toLowerCase()})`;
  const where = entry.path ? ` on ${entry.path}${entry.line ? `:${entry.line}` : ""}` : "";
  return entry.state === "unresolved" || entry.state === "resolved" ? `${entry.state} thread${where}` : `commented${where}`;
}

export type ActivityFilter = "all" | "comments" | "reviews" | "unresolved" | "events";
export const ACTIVITY_FILTERS: readonly { id: ActivityFilter; label: string }[] = [
  { id: "all", label: "All activity" }, { id: "comments", label: "Comments" }, { id: "reviews", label: "Reviews" }, { id: "unresolved", label: "Unresolved threads" }, { id: "events", label: "Events" },
];
export function filterActivity(timeline: readonly GithubItem[], threads: readonly GithubItem[], filter: ActivityFilter, newestFirst: boolean): GithubItem[] {
  const source = filter === "unresolved" ? threads.filter((thread) => thread.state === "unresolved") : timeline.filter((entry) =>
    filter === "all" || filter === "comments" && entry.kind === "comment" || filter === "reviews" && entry.kind === "review" || filter === "events" && (entry.kind === "event" || entry.kind === "commit"));
  const time = (entry: GithubItem) => Date.parse(entry.updatedAt ?? "");
  return source.map((entry, index) => ({ entry, index })).sort((a, b) => {
    const order = Number.isFinite(time(a.entry)) && Number.isFinite(time(b.entry)) ? time(a.entry) - time(b.entry) || a.index - b.index : a.index - b.index;
    return newestFirst ? -order : order;
  }).map(({ entry }) => entry);
}
