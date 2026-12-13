import { ClientError, MoguriClient, PROTOCOL_VERSION, type ActivityContent, type ActivityEntry, type Command, type CommandResult, type Connection, type SessionActivity, type TerminalInput, type TerminalState } from "@moguri-dev/sdk";
import type { DeviceCredential } from "./credential.ts";
import { GATEWAY_PREFIX } from "./pairing.ts";
import { assertPhoneCommand } from "./scope.ts";

/** Gateway error codes that mean this device credential will never work again. */
export const REVOKED_CODES = new Set(["device_revoked", "device_unknown", "device_profile", "device_identity"]);

const SNAPSHOT_TIMEOUT_MS = 45_000;
const MIN_READ_GAP_MS = 250;
const MAX_READ_GAP_MS = 10_000;
const RECEIPT_WAIT_MS = 30_000;
const RECEIPT_POLL_MS = 500;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The agent's own shell commands are the only activity a phone may read. */
const AGENT_COMMAND_TOOL = "run_command";
export interface TerminalChunk { terminal: TerminalState; data: string; baseOffset: number; nextOffset: number }
export interface PushSubscriptionKeys { endpoint: string; keys: { p256dh: string; auth: string } }

export function gatewayConnection(origin: string, credential: DeviceCredential): Connection {
  const url = new URL(origin);
  const ws = `${url.protocol === "https:" ? "wss:" : "ws:"}//${url.host}${GATEWAY_PREFIX}/v1/events`;
  // pid 0: the phone never owns or inspects a local service process.
  return { protocolVersion: PROTOCOL_VERSION, baseUrl: `${url.origin}${GATEWAY_PREFIX}`, wsUrl: ws, token: credential.token, pid: 0 };
}

/** The shared SDK client, limited to the phone's command scope before any request leaves the device. */
export class PhoneClient extends MoguriClient {
  private revokedListener: ((message: string) => void) | null = null;
  private probed = false;
  private urgent = 0;
  private missedReads = 0;
  private nextRead = 0;
  private reading: AbortController | null = null;
  private paced: { promise: Promise<void>; start: () => void } | null = null;
  private readonly replies = new Map<string, (result: CommandResult) => void>();
  constructor(origin: string, credential: DeviceCredential) {
    super(gatewayConnection(origin, credential), undefined, credential.profileId);
    // A refused event socket only says "close 1008"; one snapshot read per drop tells revocation apart from a sleeping host.
    this.subscribe(() => {
      const { status } = this.getState();
      if (status === "connected") this.probed = false;
      else if (status === "disconnected" && !this.probed) { this.probed = true; void this.refresh(); }
    });
  }
  onRevoked(listener: (message: string) => void): void { this.revokedListener = listener; }
  /** Replaces the event stream and reads fresh state. Phones suspend background pages and can leave a dead socket that still looks open. */
  resume(): Promise<void> {
    this.disconnect();
    return this.connect();
  }
  override disconnect(): void {
    super.disconnect();
    // A read stuck on a dead connection would otherwise hold up the next connect until it times out.
    this.reading?.abort();
    this.paced?.start();
  }
  /** Resolves once a snapshot read after the reply, except for draft saves, whose callers need only the new revision. */
  override async command(command: Command, id: string = crypto.randomUUID()): Promise<CommandResult> {
    if (command.type === "draft.save") return this.commandReply(command, id);
    assertPhoneCommand(command);
    this.urgent++;
    return super.command(command, id).finally(() => { this.urgent--; });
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
    return this.send("/v1/query", { type: "terminal.read", terminalId, offset, limit: 65536 }, signal) as Promise<TerminalChunk>;
  }
  /** The commands the agent ran in this session, newest first. */
  async agentCommands(sessionId: string, signal?: AbortSignal): Promise<SessionActivity> {
    const result = await this.send("/v1/query", { type: "activity.list", sessionId, toolName: AGENT_COMMAND_TOOL, limit: 40 }, signal) as { activity: SessionActivity };
    return result.activity;
  }
  /** The end of one agent command's retained output. */
  agentCommandOutput(sessionId: string, activityId: string, signal?: AbortSignal): Promise<{ entry: ActivityEntry; content: ActivityContent | null }> {
    return this.send("/v1/query", { type: "activity.read", sessionId, activityId, part: "output", toolName: AGENT_COMMAND_TOOL, tail: true }, signal) as Promise<{ entry: ActivityEntry; content: ActivityContent | null }>;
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
      return snapshot;
    } catch (error) {
      if (error instanceof ClientError) throw error;
      // One lost read while the event stream is live is not an outage: keep the last snapshot and read again.
      const { status, snapshot } = this.getState();
      if (!reading.signal.aborted && status === "connected" && snapshot && ++this.missedReads < 2) {
        console.warn("A snapshot read failed; keeping the last one and reading again.", error);
        void this.refresh();
        return snapshot;
      }
      throw new Error(error instanceof Error && error.name === "TimeoutError" ? "Moguri took too long to answer." : "Moguri could not be reached.", { cause: error });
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
        this.revokedListener?.(error.message);
      }
      throw error;
    }
  }
}
