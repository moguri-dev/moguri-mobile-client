import { conversationNavigation, sentPromptText, type ConversationNavigationEntry, type PublicMessage, type Session, type Snapshot } from "@moguri-dev/sdk";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { ChatPosition } from "./chat-position.ts";

/** A prompt the reader can jump to. The phone shows no answered questions, so those are not turns here. */
export type ChatTurn = Extract<ConversationNavigationEntry, { kind: "prompt" }>;
export interface ScrollMetrics { top: number; height: number; view: number }
export interface Anchor { id: string; top: number }
/** A turn and how far its prompt is below the top bar. */
export type ChatPlace = Pick<ChatPosition, "entryId" | "offset">;

/** How close to the end still counts as reading the end, and how close to the start as being at the top. */
export const END_SLACK = 100;
/** A prompt this far below the top bar is still the one at the top of the screen. */
const TOP_SLACK = 24;
/** The space left between the top bar and a prompt that was jumped to. */
const JUMP_GAP = 8;

/** The prompts the chat shows, in order, with the text the chat shows for each. A prompt without text is not shown, so it is no turn. */
export function chatTurns(snapshot: Pick<Snapshot, "profileId" | "sessions" | "questions">, session: Pick<Session, "id" | "messages">): ChatTurn[] {
  return conversationNavigation(snapshot, session.id).flatMap((entry) => {
    const message = session.messages[entry.messageIndex];
    if (entry.kind !== "prompt" || !message?.text.trim()) return [];
    return [{ ...entry, text: sentPromptText(message).trim() || entry.text }];
  });
}

export const atEnd = ({ top, height, view }: ScrollMetrics): boolean => height - top - view < END_SLACK;

/**
 * Whether new output still moves the page after a scroll. Reaching the end resumes it and only moving up stops it: content can grow
 * between a scroll to the end and its event, and a shorter page or a resized screen moves the position up without the reader.
 */
export function keepsFollowing(following: boolean, before: ScrollMetrics, now: ScrollMetrics): boolean {
  if (atEnd(now)) return true;
  const resized = now.view !== before.view || now.height < before.height;
  return following && (now.top >= before.top || resized);
}

/** The last prompt at or above `line`, or the first one when the reader is above them all. Anchors are in reading order. */
export function turnAtTop<Entry extends Anchor>(anchors: readonly Entry[], line: number): Entry | null {
  return anchors.findLast((anchor) => anchor.top <= line) ?? anchors[0] ?? null;
}

/** What to remember when the reader leaves: nothing at the end, where the chat opens anyway, or without a prompt to return to. */
export function placeToKeep(following: boolean, anchor: Anchor | null, line: number): ChatPlace | null {
  return following || !anchor ? null : { entryId: anchor.id, offset: anchor.top - line };
}

/** The turn to reopen a chat at, or null to open it at its end: nothing was kept, or the kept turn is gone. */
export function turnToRestore(position: ChatPosition | null, turns: readonly ChatTurn[]): ChatTurn | null {
  return position ? turns.find((turn) => turn.id === position.entryId) ?? null : null;
}

/** Whether messages arrived after the one the reader last saw at the end. */
export function hasUnseen(messages: readonly Pick<PublicMessage, "id">[], seenId: string | null): boolean {
  if (seenId === null) return messages.length > 0;
  const seen = messages.findLastIndex((message) => message.id === seenId);
  return seen >= 0 && seen < messages.length - 1;
}

/** A prompt on one line, cut to what a list row can show. */
export function turnPreview(text: string): string {
  const characters = Array.from(text.replace(/\s+/g, " ").trim());
  return characters.length > 120 ? `${characters.slice(0, 117).join("")}...` : characters.join("");
}

/** When a turn was sent: the time today, the date as well before that. */
export function turnTime(timestamp: string, now = new Date()): string {
  const at = new Date(timestamp), time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return at.toDateString() === now.toDateString() ? time : `${at.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

export interface ChatScroll {
  /** The reader left the end, so new output no longer moves the page. */
  away: boolean;
  atTop: boolean;
  /** Messages arrived since the reader left the end. */
  unseen: boolean;
  /** The turn at the top of the screen. */
  current: string | null;
  /** The earliest message the chat has to render, for a jump to a turn outside the recent ones. */
  reveal: string | null;
  toFirst: () => void;
  toLatest: () => void;
  toTurn: (turn: ChatTurn) => void;
}

const scroller = (): Element => document.scrollingElement ?? document.documentElement;
const metricsOf = (view: Element): ScrollMetrics => ({ top: view.scrollTop, height: view.scrollHeight, view: view.clientHeight });
const anchorsIn = (root: HTMLElement | null): Anchor[] => [...root?.querySelectorAll<HTMLElement>("[data-conversation-anchor]") ?? []]
  .map((element) => ({ id: element.dataset.conversationAnchor ?? "", top: element.getBoundingClientRect().top }));

/**
 * Scrolls the page for the chat, which scrolls the document under a sticky top bar. The chat follows new output while the reader is at
 * the end, keeps its place once they scroll up, jumps to turns, and returns to the turn they left: `resume` when the session opens, and
 * the place it had when another tab was shown. A chat whose messages are still being read is not `active` yet. `keep` gets the place to remember whenever the reader leaves.
 */
export function useChatScroll({ active, turns, messages, bar, content, resume, keep }: {
  active: boolean; turns: readonly ChatTurn[]; messages: readonly Pick<PublicMessage, "id">[];
  bar: RefObject<HTMLElement | null>; content: RefObject<HTMLElement | null>;
  resume: ChatPosition | null; keep: (position: ChatPosition | null) => void;
}): ChatScroll {
  const lastId = messages.at(-1)?.id ?? null;
  const restored = () => { const turn = turnToRestore(resume, turns); return turn && resume ? { turn, seen: resume.lastMessageId } : null; };
  const [start] = useState(restored), [opened, setOpened] = useState(active);
  const place = useRef<ChatPlace | null>(resume ? { entryId: resume.entryId, offset: resume.offset } : null), following = useRef(start === null);
  const last = useRef<ScrollMetrics>({ top: 0, height: 0, view: 0 });
  const [state, setState] = useState({ away: start !== null, atTop: true, current: start?.turn.id ?? null });
  const [reveal, setReveal] = useState<ChatTurn | null>(start?.turn ?? null);
  const [jump, setJump] = useState<{ id: string } | null>(null);
  const [seen, setSeen] = useState(start ? start.seen : lastId);
  if (active && !opened) {
    const late = start ? null : restored();
    setOpened(true);
    if (late) { setState({ away: true, atTop: true, current: late.turn.id }); setReveal(late.turn); setSeen(late.seen); }
  }
  const latest = useRef({ turns, messages, keep });
  useEffect(() => { latest.current = { turns, messages, keep }; });
  useEffect(() => { if (!state.away) setSeen(lastId); }, [state.away, lastId]);

  const measure = useCallback(() => {
    const view = scroller(), anchors = anchorsIn(content.current), line = Math.max(0, bar.current?.getBoundingClientRect().bottom ?? 0);
    const top = turnAtTop(anchors, line + TOP_SLACK), first = latest.current.turns[0];
    place.current = placeToKeep(following.current, top, line);
    last.current = metricsOf(view);
    // Earlier messages that are not rendered yet are above the top as well.
    const next = { away: !following.current, atTop: last.current.top < END_SLACK && (!first || anchors.some((anchor) => anchor.id === first.id)), current: top?.id ?? null };
    setState((shown) => shown.away === next.away && shown.atTop === next.atTop && shown.current === next.current ? shown : next);
  }, [bar, content]);
  /** Puts a turn's prompt `offset` below the top bar. False when the chat does not show that prompt. */
  const toAnchor = useCallback((id: string, offset: number): boolean => {
    const target = anchorsIn(content.current).find((anchor) => anchor.id === id);
    if (!target) return false;
    scroller().scrollTop += target.top - (bar.current?.offsetHeight ?? 0) - offset;
    return true;
  }, [bar, content]);
  const show = useCallback((turn: ChatTurn) => setReveal((shown) => shown && shown.messageIndex <= turn.messageIndex ? shown : turn), []);
  const persist = useCallback(() => {
    const kept = place.current;
    try {
      latest.current.keep(kept ? { ...kept, lastMessageId: latest.current.messages.at(-1)?.id ?? null } : null);
    } catch (failure) {
      console.error("The place in this chat could not be kept.", failure);
    }
  }, []);

  // Layout effects: the page is placed before it is painted, and their cleanup runs before another tab resets the scroll.
  useLayoutEffect(() => {
    const root = content.current;
    if (!active || !root) return;
    const view = scroller(), kept = place.current;
    following.current = !(kept && toAnchor(kept.entryId, kept.offset)) || atEnd(metricsOf(view));
    if (following.current) view.scrollTop = view.scrollHeight;
    measure();
    const scrolled = () => { following.current = keepsFollowing(following.current, last.current, metricsOf(view)); measure(); };
    const hidden = () => { if (document.visibilityState === "hidden") persist(); };
    // A new message, a streaming reply or a taller composer all make the page taller.
    const observer = new ResizeObserver(() => { if (following.current) view.scrollTop = view.scrollHeight; measure(); });
    observer.observe(root);
    window.addEventListener("scroll", scrolled, { passive: true });
    window.addEventListener("pagehide", persist);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", scrolled);
      window.removeEventListener("pagehide", persist);
      document.removeEventListener("visibilitychange", hidden);
      persist();
      // Another tab takes the chat off the screen. Its turn has to be there again on the way back, however the reader got to it.
      const left = latest.current.turns.find((turn) => turn.id === place.current?.entryId);
      if (left) show(left);
    };
  }, [active, content, measure, toAnchor, persist, show]);

  useLayoutEffect(() => {
    if (!jump) return;
    const land = () => {
      if (!toAnchor(jump.id, JUMP_GAP)) { console.error("The chat does not show the prompt of the chosen turn."); return; }
      following.current = atEnd(metricsOf(scroller()));
      measure();
    };
    land();
    // Showing earlier messages for the jump can make the browser shift the page once more to hold its old place.
    const frame = requestAnimationFrame(land);
    return () => cancelAnimationFrame(frame);
  }, [jump, toAnchor, measure]);

  const toTurn = useCallback((turn: ChatTurn) => { show(turn); setJump({ id: turn.id }); }, [show]);
  const toFirst = useCallback(() => { const first = latest.current.turns[0]; if (first) toTurn(first); }, [toTurn]);
  const toLatest = useCallback(() => {
    const view = scroller();
    following.current = true;
    view.scrollTop = view.scrollHeight;
    measure();
  }, [measure]);
  return { ...state, unseen: state.away && hasUnseen(messages, seen), reveal: reveal?.messageId ?? null, toFirst, toLatest, toTurn };
}
