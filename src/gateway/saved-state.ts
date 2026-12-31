import { PROTOCOL_VERSION, type Snapshot } from "@moguri-dev/sdk";
import type { DeviceCredential } from "./credential.ts";

/** The last state the computer sent, kept on this phone so that chats can still be read while the computer is away. */
export interface SavedState { snapshot: Snapshot; savedAt: number }
interface SavedRecord extends SavedState { version: 1; origin: string; deviceId: string }

const DATABASE = "moguri.phone.saved-state.v1", STORE = "states", KEY = "last";
/** A busy computer sends a new snapshot several times a second. Storing each one would cost battery and add nothing. */
const SAVE_GAP_MS = 5000;

const settled = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error("The phone's storage refused the request."));
});

/** One after the other, so that a save which had already begun can never land after the removal that follows it. */
let last: Promise<unknown> = Promise.resolve();
function inOrder<T>(work: (database: IDBDatabase) => Promise<T>): Promise<T> {
  const run = last.then(async () => {
    const opening = indexedDB.open(DATABASE, 1);
    opening.onupgradeneeded = () => { opening.result.createObjectStore(STORE); };
    const database = await settled(opening);
    try { return await work(database); } finally { database.close(); }
  });
  last = run.catch(() => {});
  return run;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
/** Only what this pairing saved and this version of the app can show. */
function readable(value: unknown, origin: string, credential: DeviceCredential): value is SavedRecord {
  if (!isRecord(value) || value.version !== 1 || value.origin !== origin || value.deviceId !== credential.deviceId || typeof value.savedAt !== "number") return false;
  const { snapshot } = value;
  return isRecord(snapshot) && snapshot.protocolVersion === PROTOCOL_VERSION && Array.isArray(snapshot.sessions) && Array.isArray(snapshot.projects);
}

export async function loadSavedState(origin: string, credential: DeviceCredential): Promise<SavedState | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const value: unknown = await inOrder((database) => settled(database.transaction(STORE).objectStore(STORE).get(KEY)));
    return readable(value, origin, credential) ? { snapshot: value.snapshot, savedAt: value.savedAt } : null;
  } catch (error) {
    console.error("The state saved on this phone could not be read; it shows again once the computer answers.", error);
    return null;
  }
}

async function save(origin: string, credential: DeviceCredential, state: SavedState): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const record: SavedRecord = { version: 1, origin, deviceId: credential.deviceId, ...state };
  try { await inOrder((database) => settled(database.transaction(STORE, "readwrite").objectStore(STORE).put(record, KEY))); }
  catch (error) { console.error("The last state could not be saved on this phone; it will not show while the computer is away.", error); }
}

/** Removes everything this file keeps. Runs when the phone is unpaired or revoked, and when a screen failed to draw. */
export async function clearSavedState(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try { await inOrder((database) => settled(database.transaction(STORE, "readwrite").objectStore(STORE).clear())); }
  catch (error) { console.error("The state saved on this phone could not be removed. Clear this app's site data to remove it.", error); }
}

/** Saves the newest state at most every few seconds, and at once when `flush` says the app may be about to close. */
export class StateSaver {
  private waiting: SavedState | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private savedAt = -Infinity;
  constructor(private readonly origin: string, private readonly credential: DeviceCredential) {}
  offer(snapshot: Snapshot, at: number = Date.now()): void {
    this.waiting = { snapshot, savedAt: at };
    this.timer ??= setTimeout(() => this.flush(), Math.max(0, this.savedAt + SAVE_GAP_MS - Date.now()));
  }
  flush(): void {
    clearTimeout(this.timer); this.timer = undefined;
    const state = this.waiting;
    if (!state) return;
    this.waiting = null; this.savedAt = Date.now();
    void save(this.origin, this.credential, state);
  }
  /** Forgets what was not saved yet, for a pairing that ends. */
  stop(): void { clearTimeout(this.timer); this.timer = undefined; this.waiting = null; }
}
