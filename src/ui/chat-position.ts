/**
 * Where the reader was in a chat they left before its end: the turn at the top of the screen, how far its prompt was from the top bar,
 * and the last message that existed then. Kept on the phone only, until the app is closed.
 */
export interface ChatPosition { entryId: string; offset: number; lastMessageId: string | null }
interface Stored extends ChatPosition { sessionId: string }

export const MAX_CHAT_POSITIONS = 50;
const keyFor = (origin: string, deviceId: string): string => `moguri.phone.chat-position.v1:${origin}:${deviceId}`;

function isStored(value: unknown): value is Stored {
  if (typeof value !== "object" || value === null) return false;
  const { sessionId, entryId, offset, lastMessageId } = value as Record<string, unknown>;
  return typeof sessionId === "string" && sessionId !== "" && typeof entryId === "string" && entryId !== "" && typeof offset === "number" && Number.isFinite(offset) &&
    (lastMessageId === null || typeof lastMessageId === "string" && lastMessageId !== "");
}

/** Every kept position of this computer and pairing, oldest first. Unreadable data is discarded. */
function read(key: string, storage: Storage): Stored[] {
  const raw = storage.getItem(key);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every(isStored)) return parsed.map(({ sessionId, entryId, offset, lastMessageId }) => ({ sessionId, entryId, offset, lastMessageId }));
    console.error("Discarded saved chat positions with an unexpected shape.");
  } catch (error) {
    console.error("Discarded unreadable saved chat positions.", error);
  }
  storage.removeItem(key);
  return [];
}

/** Where the reader left this session, or null when they left it at its end or never opened it. */
export function loadChatPosition(origin: string, deviceId: string, sessionId: string, storage: Storage = sessionStorage): ChatPosition | null {
  const found = read(keyFor(origin, deviceId), storage).find((entry) => entry.sessionId === sessionId);
  if (!found) return null;
  const { sessionId: _session, ...position } = found;
  return position;
}

/** Keeps where the reader left this session, or with null forgets it. The sessions left longest ago go first once there are too many. Throws when the phone cannot store it. */
export function saveChatPosition(origin: string, deviceId: string, sessionId: string, position: ChatPosition | null, storage: Storage = sessionStorage): void {
  const key = keyFor(origin, deviceId), others = read(key, storage).filter((entry) => entry.sessionId !== sessionId);
  const kept = (position ? [...others, { sessionId, ...position }] : others).slice(-MAX_CHAT_POSITIONS);
  if (kept.length) storage.setItem(key, JSON.stringify(kept));
  else storage.removeItem(key);
}
