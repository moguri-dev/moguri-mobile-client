import { ClientError, MoguriClient, PHONE_ACTIVITY_TOOL, PROTOCOL_VERSION, type ActivityContent, type ActivityEntry, type Command, type CommandResult, type Connection, type SessionActivity, type Snapshot, type TerminalInput, type TerminalState } from "@moguri-dev/sdk";
import type { DeviceCredential } from "./credential.ts";
import { GATEWAY_PREFIX } from "./pairing.ts";
import { assertPhoneCommand, assertPhoneQuery } from "./scope.ts";

/** Gateway error codes that refuse this device credential. Only `device_revoked` is final: the others also come from another Moguri behind the address or another Tailscale user on the phone. */
export const REVOKED_CODES = new Set(["device_revoked", "device_unknown", "device_profile", "device_identity"]);
/** Refusals that trying again cannot fix: the phone app or Moguri on the computer has to be updated first. */
const UPDATE_CODES = new Set(["protocol_incompatible", "protocol_mismatch"]);

const REPLY_ONLY: ReadonlySet<string> = new Set(["draft.save", "attachment.image.add", "attachment.upload.add", "attachment.paste.add"]);
const SNAPSHOT_TIMEOUT_MS = 45_000;
const MIN_READ_GAP_MS = 250;
const MAX_READ_GAP_MS = 10_000;
const RECEIPT_WAIT_MS = 30_000;
const RECEIPT_POLL_MS = 500;
const RETRY_MIN_MS = 1000;
const RETRY_MAX_MS = 30_000;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export interface TerminalChunk { terminal: TerminalState; data: string; baseOffset: number; nextOffset: number }
export interface PushSubscriptionKeys { endpoint: string; keys: { p256dh: string; auth: string } }
/** What the phone knows about its link to the computer on top of the SDK's connection state. */
export interface LinkState {
  /** A connection attempt is under way and no event stream exists yet. */
  attempting: boolean;
  /** The client tries again on its own. False once only an update can help, and after disconnect(). */
  retrying: boolean;
  /** When the next attempt starts, or null while one is under way or none is planned. */
  retryAt: number | null;
  /** When the snapshot on screen arrived, or null before the first one. */
  snapshotAt: number | null;
  /** The protocol version of the last snapshot the computer sent, including one this app could not accept. */
  computerProtocol: number | null;
}

export function gatewayConnection(origin: string, credential: DeviceCredential): Connection {
  const url = new URL(origin);
  const ws = `${url.protocol === "https:" ? "wss:" : "ws:"}//${url.host}${GATEWAY_PREFIX}/v1/events`;
  // pid 0: the phone never owns or inspects a local service process.
  return { protocolVersion: PROTOCOL_VERSION, baseUrl: `${url.origin}${GATEWAY_PREFIX}`, wsUrl: ws, token: credential.token, pid: 0 };
}

/** The shared SDK client, limited to the phone's command scope before any request leaves the device. */
export class PhoneClient extends MoguriClient {
  private revokedListener: ((message: string, code: string) => void) | null = null;
  private urgent = 0;
  private missedReads = 0;
  /** Why the last snapshot read failed, or null when it worked. */
  private readFailure: unknown = null;
  private nextRead = 0;
  private reading: AbortController | null = null;
  private paced: { promise: Promise<void>; start: () => void } | null = null;
  private readonly replies = new Map<string, (result: CommandResult) => void>();
  private link: LinkState = { attempting: false, retrying: false, retryAt: null, snapshotAt: null, computerProtocol: null };
  private readonly linkListeners = new Set<() => void>();
  private wanted = false;
  private attempts = 0;
  private retryDelay = RETRY_MIN_MS;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  constructor(origin: string, credential: DeviceCredential) {
    super(gatewayConnection(origin, credential), undefined, credential.profileId);
    let shown: Snapshot | null = null, before: string | null = null;
    this.subscribe(() => {
      const { status, snapshot } = this.getState();
      if (snapshot && snapshot !== shown) { shown = snapshot; this.setLink({ snapshotAt: Date.now(), computerProtocol: snapshot.protocolVersion }); }
      if (status === before) return;
      before = status;
      if (status === "connected") this.retryDelay = RETRY_MIN_MS;
      if (status !== "disconnected" || this.link.attempting || this.link.retryAt !== null) return;
      // A refused event socket only says "close 1008"; one snapshot read per closed socket tells revocation apart from a sleeping host.
      const attempt = this.attempts;
      void this.refresh().then(() => {
        if (this.wanted && attempt === this.attempts && this.readFailure !== null && this.getState().status !== "connected") this.pause(this.readFailure);
      });
    });
  }
  onRevoked(listener: (message: string, code: string) => void): void { this.revokedListener = listener; }
  subscribeLink = (listener: () => void): (() => void) => { this.linkListeners.add(listener); return () => { this.linkListeners.delete(listener); }; };
  getLink = (): LinkState => this.link;
  private setLink(change: Partial<LinkState>): void {
    const next = { ...this.link, ...change };
    if ((Object.keys(next) as (keyof LinkState)[]).every((key) => next[key] === this.link[key])) return;
    this.link = next;
    for (const listener of this.linkListeners) listener();
  }
  /**
   * Connects now and keeps trying, waiting longer after each failure, until it works or disconnect() is called. connect() alone gives up
   * when the first read is refused or times out, and then no event stream exists to reconnect. Call it again for a fresh attempt at once.
   */
  open(): void {
    this.wanted = true;
    this.retryDelay = RETRY_MIN_MS;
    this.attempt();
  }
  private attempt(): void {
    clearTimeout(this.retryTimer);
    const attempt = ++this.attempts;
    this.setLink({ attempting: true, retrying: true, retryAt: null });
    this.resume().then(() => {
      // connect() also resolves after a failed read once there is a snapshot. The pause before the next attempt is ours, so that it can be shown.
      if (this.readFailure !== null) throw this.readFailure;
      if (attempt === this.attempts) this.setLink({ attempting: false });
    }).catch((failure: unknown) => {
      // Replaced by a newer attempt, or closed: revocation and disconnect() both end here.
      if (!this.wanted || attempt !== this.attempts || (failure instanceof ClientError && failure.code === "connection_cancelled")) return;
      this.pause(failure);
    });
  }
  /** Ends a failed attempt or a lost connection, and plans the next attempt unless only an update can help. */
  private pause(failure: unknown): void {
    const code = failure instanceof ClientError ? failure.code : "unreachable";
    clearTimeout(this.retryTimer);
    if (UPDATE_CODES.has(code)) {
      console.error(`Connecting to Moguri failed (${code}). An update is needed, so no further attempt is made until asked.`, failure);
      this.setLink({ attempting: false, retrying: false, retryAt: null });
      return;
    }
    const delay = this.retryDelay;
    this.retryDelay = Math.min(delay * 2, RETRY_MAX_MS);
    console.error(`Connecting to Moguri failed (${code}); trying again in ${delay / 1000} s.`, failure);
    this.setLink({ attempting: false, retryAt: Date.now() + delay });
    this.halt();
    this.retryTimer = setTimeout(() => this.attempt(), delay);
  }
  /** Replaces the event stream and reads fresh state, once. Phones suspend background pages and can leave a dead socket that still looks open. */
  resume(): Promise<void> {
    this.halt();
    return this.connect();
  }
  override disconnect(): void {
    this.wanted = false;
    this.attempts++;
    clearTimeout(this.retryTimer);
    this.halt();
    this.setLink({ attempting: false, retrying: false, retryAt: null });
  }
  private halt(): void {
    super.disconnect();
    // A read stuck on a dead connection would otherwise hold up the next connect until it times out.
    this.reading?.abort();
    this.paced?.start();
  }
  /**
   * Resolves once a snapshot read after the reply. Draft saves and staged attachments resolve with the reply alone: their callers need
   * only the new revision or the capture's ID, and a phone should not wait for a whole snapshot after every file.
   */
  override async command(command: Command, id: string = crypto.randomUUID()): Promise<CommandResult> {
    if (REPLY_ONLY.has(command.type)) return this.commandReply(command, id);
    assertPhoneCommand(command);
    this.urgent++;
    return super.command(command, id).finally(() => { this.urgent--; });
  }
  /** Reads a fresh snapshot at once, for a user action that was refused because what this phone showed was old. */
  async refreshNow(): Promise<void> {
    this.urgent++;
    try { await this.refresh(); } finally { this.urgent--; }
  }
  /** Resolves with the service's reply or committed receipt, without the snapshots that follow. Those can take far longer on a phone. */
  async commandReply(command: Command, id: string = crypto.randomUUID()): Promise<CommandResult> {
    assertPhoneCommand(command);
    const urgent = command.type !== "draft.save";
    if (urgent) this.urgent++;
    const confirmed = super.command(command, id).finally(() => { if (urgent) this.urgent--; });
    const reply = Promise.withResolvers<CommandResult>();
    this.replies.set(id, reply.resolve);
    const forget = () => { this.replies.delete(id); };
    void confirmed.then(forget, forget);
    return Promise.race([reply.promise, confirmed]);
  }
  /** Keystrokes or a resize for one of this profile's terminals. Needs the gateway's terminals switch. */
  async typeTerminal(input: TerminalInput): Promise<void> { await this.send("/v1/terminal", input); }
  /** Retained terminal output from a byte offset. `baseOffset` moves forward when older output was dropped. */
  readTerminal(terminalId: string, offset: number, signal?: AbortSignal): Promise<TerminalChunk> {
    return this.query({ type: "terminal.read", terminalId, offset, limit: 65536 }, signal);
  }
  /** The commands the agent ran in this session, newest first. */
  async agentCommands(sessionId: string, signal?: AbortSignal): Promise<SessionActivity> {
    return (await this.query({ type: "activity.list", sessionId, toolName: PHONE_ACTIVITY_TOOL, limit: 40 }, signal)).activity;
  }
  /** The end of one agent command's retained output. */
  agentCommandOutput(sessionId: string, activityId: string, signal?: AbortSignal): Promise<{ entry: ActivityEntry; content: ActivityContent | null }> {
    return this.query({ type: "activity.read", sessionId, activityId, part: "output", toolName: PHONE_ACTIVITY_TOOL, tail: true }, signal);
  }
  pushKey(): Promise<{ publicKey: string; subscribed: boolean }> { return this.send("/v1/push/key") as Promise<{ publicKey: string; subscribed: boolean }>; }
  async pushSubscribe(subscription: PushSubscriptionKeys): Promise<void> { await this.send("/v1/push/subscribe", { subscription }); }
  async pushUnsubscribe(): Promise<void> { await this.send("/v1/push/unsubscribe", {}); }
  /** Every event asks for a full snapshot. While connected, reads are spaced by how long the last one took, unless a user action waits for one. */
  override refresh(): Promise<void> {
    const wait = this.urgent || this.getState().status !== "connected" ? 0 : this.nextRead - Date.now();
    if (wait <= 0) {
      if (!this.paced) return super.refresh();
      const { promise, start } = this.paced;
      start();
      return promise;
    }
    if (!this.paced) {
      const { promise, resolve } = Promise.withResolvers<void>();
      const start = () => { clearTimeout(timer); this.paced = null; resolve(super.refresh()); };
      const timer = setTimeout(start, wait);
      this.paced = { promise, start };
    }
    return this.paced.promise;
  }
  protected override async request(path: string, body?: unknown, signal?: AbortSignal, connection?: Connection, timeoutMs?: number): Promise<unknown> {
    if (path === "/v1/snapshot") return this.readSnapshot(connection);
    if (path === "/v1/query") assertPhoneQuery(body as { type: string } & Record<string, unknown>);
    const result = path === "/v1/command-receipt" ? await this.settledReceipt(body, connection) : await this.send(path, body, signal, connection, timeoutMs);
    const id = isRecord(body) && typeof body.id === "string" ? body.id : null;
    if (id && path === "/v1/commands" && isRecord(result)) this.replies.get(id)?.(result);
    if (id && path === "/v1/command-receipt" && isRecord(result) && result.status === "committed" && isRecord(result.result)) this.replies.get(id)?.(result.result);
    return result;
  }
  private async readSnapshot(connection?: Connection): Promise<unknown> {
    const began = Date.now(), reading = new AbortController();
    this.reading = reading;
    try {
      const snapshot = await this.send("/v1/snapshot", undefined, reading.signal, connection, SNAPSHOT_TIMEOUT_MS);
      this.missedReads = 0;
      this.readFailure = null;
      // Kept even when the SDK then refuses the snapshot for its version, so the app can say which side is behind.
      if (isRecord(snapshot) && typeof snapshot.protocolVersion === "number") this.setLink({ computerProtocol: snapshot.protocolVersion });
      return snapshot;
    } catch (error) {
      // The SDK words a passed deadline for a client that retries inside connect(); here open() makes the retry and the banner says so.
      if (error instanceof ClientError) throw this.readFailure = error.code === "request_timeout" ? new ClientError(error.code, "Your computer took too long to answer.") : error;
      // One lost read while the event stream is live is not an outage: keep the last snapshot and read again.
      const { status, snapshot } = this.getState();
      if (!reading.signal.aborted && status === "connected" && snapshot && ++this.missedReads < 2) {
        console.warn("A snapshot read failed; keeping the last one and reading again.", error);
        void this.refresh();
        return snapshot;
      }
      throw this.readFailure = new Error("Moguri could not be reached.", { cause: error });
    } finally {
      const now = Date.now();
      this.nextRead = now + Math.min(Math.max(now - began, MIN_READ_GAP_MS), MAX_READ_GAP_MS);
    }
  }
  /** Re-reads a pending receipt for a while. The command itself is never sent again. */
  private async settledReceipt(body: unknown, connection?: Connection): Promise<unknown> {
    const deadline = Date.now() + RECEIPT_WAIT_MS;
    for (;;) {
      const receipt = await this.send("/v1/command-receipt", body, undefined, connection);
      if (!isRecord(receipt) || receipt.status !== "pending" || Date.now() >= deadline) return receipt;
      await new Promise((resolve) => setTimeout(resolve, RECEIPT_POLL_MS));
    }
  }
  private async send(path: string, body?: unknown, signal?: AbortSignal, connection?: Connection, timeoutMs?: number): Promise<unknown> {
    try {
      return await super.request(path, body, signal, connection, timeoutMs);
    } catch (error) {
      if (error instanceof ClientError && REVOKED_CODES.has(error.code)) {
        this.disconnect();
        this.revokedListener?.(error.message, error.code);
      }
      throw error;
    }
  }
}
