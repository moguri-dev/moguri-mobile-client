import { useEffect, useRef } from "react";
import { turnPreview, turnTime, type ChatScroll, type ChatTurn } from "./chat-scroll.ts";
import { Icon, IconButton } from "./Icon.tsx";
import { Sheet } from "./Sheet.tsx";

/** The buttons that float above the composer: to the first prompt, and back to the end once the reader has left it. */
export function ChatJumps({ chat }: { chat: Pick<ChatScroll, "away" | "atTop" | "unseen" | "toFirst" | "toLatest"> }) {
  if (chat.atTop && !chat.away) return null;
  return (
    <div className="chat-jumps">
      {!chat.atTop && <IconButton icon="ArrowUp" label="Go to first prompt" onClick={chat.toFirst} />}
      {chat.away && (chat.unseen ? <button type="button" className="primary" aria-label="Go to new messages" onClick={chat.toLatest}><Icon name="ArrowDown" /> New messages</button>
        : <IconButton icon="ArrowDown" label="Go to latest message" onClick={chat.toLatest} />)}
    </div>
  );
}

/** Every prompt of the chat with its number and time. The one at the top of the screen is marked and starts in view. */
export function TurnsSheet({ turns, current, onChoose, onClose }: { turns: readonly ChatTurn[]; current: string | null; onChoose: (turn: ChatTurn) => void; onClose: () => void }) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const marked = list.current?.querySelector<HTMLElement>('[aria-current="location"]'), sheet = marked?.closest("dialog");
    if (marked && sheet) sheet.scrollTop += marked.getBoundingClientRect().top - sheet.getBoundingClientRect().top - (sheet.clientHeight - marked.offsetHeight) / 2;
  }, []);
  return (
    <Sheet label="Turns" onClose={onClose}>
      <ol ref={list} className="list turns">
        {turns.map((turn, index) => (
          <li key={turn.id}>
            <button type="button" className="option turn" aria-current={turn.id === current ? "location" : undefined} onClick={() => onChoose(turn)}>
              <span className="turn-number">{index + 1}</span>
              <span className="turn-preview">{turnPreview(turn.text)}</span>
              <time dateTime={turn.timestamp}>{turnTime(turn.timestamp)}</time>
            </button>
          </li>
        ))}
      </ol>
    </Sheet>
  );
}
