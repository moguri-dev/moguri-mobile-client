import { compareSessionPriority, compareSessionPrompts, envLabel, inboxAttention, isAskMoguriSession, matchesSessionStatuses, sessionIndicator, sessionTitle, wordMatch, type Attention, type Controls, type PublicMessage, type QueueItem, type Session, type SessionNavigationStatus, type SessionPromptOrder, type Snapshot, type ToolCall, type UserQuestion } from "@moguri-dev/sdk";
import { effortLabel, startupControls } from "./controls.ts";

export interface SessionRow { session: Session; project: string | null; title: string; indicator: ReturnType<typeof sessionIndicator>; needsYou: boolean }

export const needsYou = (session: Session): boolean =>
  Boolean(session.pendingQuestionId || session.pendingApproval || session.status === "waiting_input");

/** The session's project name, or null for a free chat or a project that was removed. */
export const projectName = (snapshot: Snapshot, { projectId }: Pick<Session, "projectId">): string | null =>
  snapshot.projects.find((project) => project.id === projectId)?.name ?? null;

export const ASK_MOGURI = "Ask Moguri";
/** The line above a session's title: its project, or "Ask Moguri" for the chat about Moguri itself, which has no project. */
export const sessionPlace = (snapshot: Snapshot, session: Session): string | null => isAskMoguriSession(session) ? ASK_MOGURI : projectName(snapshot, session);

/** What the session list shows. `project` is a project ID, "" for free chats or null for every session. */
export interface SessionFilters { query: string; statuses: readonly SessionNavigationStatus[]; project: string | null; order: SessionPromptOrder }
export const NO_FILTERS: SessionFilters = { query: "", statuses: [], project: null, order: "default" };

/** Unarchived sessions that pass the filters, by default in the desktop's priority order: anything waiting on you first. Every typed word has to appear in the title or project, whatever its case or accents. */
export function sessionRows(snapshot: Snapshot, filters: SessionFilters = NO_FILTERS): SessionRow[] {
  const { query, statuses, project, order } = filters;
  return snapshot.sessions
    .filter((session) => session.status !== "archived" && session.archivedAt === null && (project === null || (session.projectId ?? "") === project) &&
      matchesSessionStatuses(session, snapshot, statuses) && wordMatch(query, `${sessionTitle(session)} ${sessionPlace(snapshot, session) ?? ""}`))
    .sort((a, b) => order === "default" ? compareSessionPriority(a, b, snapshot) : compareSessionPrompts(a, b, order))
    .map((session) => ({ session, project: sessionPlace(snapshot, session), title: sessionTitle(session), indicator: sessionIndicator(session, snapshot), needsYou: needsYou(session) }));
}

export interface InboxEntry { attention: Attention; session: Session | null; project: string | null; title: string }

export function inboxEntries(snapshot: Snapshot): InboxEntry[] {
  const sessions = new Map(snapshot.sessions.map((session) => [session.id, session]));
  return inboxAttention(snapshot.attention).map((attention) => {
    const session = attention.sessionId ? sessions.get(attention.sessionId) ?? null : null;
    return { attention, session, project: session && sessionPlace(snapshot, session), title: session ? sessionTitle(session) : "Moguri" };
  });
}

/** Open questions for one session; a batch is answered together, so its questions stay grouped in ask order. */
export function openQuestions(snapshot: Snapshot, sessionId: string): UserQuestion[] {
  return snapshot.questions.filter((question) => question.sessionId === sessionId && question.status === "open")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** What a session runs with, in the desktop's words. */
export interface SessionOptions { model: string; effort: string; env: string }

export function sessionOptions(snapshot: Pick<Snapshot, "provider">, controls: Controls): SessionOptions {
  const model = snapshot.provider.models.find((entry) => entry.id === controls.modelId) ?? null, chosen = controls.modelOptions?.thinkingEffort;
  // Kupo picks the effort for each of its roles, and a model without thinking levels leaves it to its provider whatever was saved.
  const effort = !controls.modelId ? "Not selected" : model?.synthetic ? "Chosen by Kupo" : model && !model.thinkingLevels?.length ? "Provider controlled" : chosen ? effortLabel(chosen) : "Model default";
  return { model: model?.name ?? controls.modelId ?? "Not selected", effort, env: envLabel(controls.env) };
}

/** What a new session gets from the defaults set on the computer. */
export const startupOptions = (snapshot: Snapshot, projectId: string | null): SessionOptions => sessionOptions(snapshot, startupControls(snapshot, projectId));

export const isBusy = (session: Session): boolean => session.turnId !== null && (session.status === "running" || session.status === "stopping");

/** The service refuses edits to prompts that a schedule, an automation or Moguri itself queued. */
export const canEditQueued = (item: QueueItem): boolean => !item.scheduledPromptId && !item.automation && !item.lifecycle;

/** Every queued ID in its new order, as `queue.reorder` needs, with one prompt moved a place up or down. */
export function movedQueue(queue: readonly Pick<QueueItem, "id">[], id: string, offset: -1 | 1): string[] {
  const ids = queue.map((item) => item.id), from = ids.indexOf(id), to = from + offset;
  if (from < 0 || to < 0 || to >= ids.length) return ids;
  ids.splice(to, 0, ...ids.splice(from, 1));
  return ids;
}

export type ConversationItem = { kind: "message"; message: PublicMessage } | { kind: "tools"; id: string; steps: PublicMessage[] };

/** Spoken messages, with each run of tool results between them folded into one item. An assistant message's own calls repeat as those results. */
export function conversationItems(messages: readonly PublicMessage[]): ConversationItem[] {
  const items: ConversationItem[] = [];
  for (const message of messages) {
    const last = items.at(-1);
    if (message.role !== "tool") { if (message.text.trim()) items.push({ kind: "message", message }); }
    else if (last?.kind === "tools") last.steps.push(message);
    else items.push({ kind: "tools", id: message.id, steps: [message] });
  }
  return items;
}

/** What a tool did, such as its command or file, rather than the tool's name. */
export function toolSummary(step: PublicMessage): string {
  const call = step.toolCalls?.[0];
  if (!call) return "Tool step";
  const detail = ["description", "command", "file_path", "path", "pattern", "query", "url"].map((key) => call.arguments[key])
    .find((value): value is string => typeof value === "string" && value.trim() !== "");
  const line = detail?.trim().split("\n", 1)[0] ?? call.name;
  return line.length > 120 ? `${line.slice(0, 120)}…` : line;
}

export function describeTool(call: ToolCall): string {
  const args = Object.entries(call.arguments).slice(0, 4)
    .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join("\n");
  return args.length > 600 ? `${args.slice(0, 600)}…` : args;
}
