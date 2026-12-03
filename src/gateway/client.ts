import { ClientError, MoguriClient, PROTOCOL_VERSION, type Command, type CommandResult, type Connection } from "@moguri-dev/sdk";
import type { DeviceCredential } from "./credential.ts";
import { GATEWAY_PREFIX } from "./pairing.ts";
import { assertPhoneCommand } from "./scope.ts";

/** Gateway error codes that mean this device credential will never work again. */
export const REVOKED_CODES = new Set(["device_revoked", "device_unknown", "device_profile", "device_identity"]);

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
  override command(command: Command, id?: string): Promise<CommandResult> {
    try {
      assertPhoneCommand(command);
    } catch (error) {
      return Promise.reject(error);
    }
    return super.command(command, id);
  }
  protected override async request(path: string, body?: unknown, signal?: AbortSignal, connection?: Connection): Promise<unknown> {
    try {
      return await super.request(path, body, signal, connection);
    } catch (error) {
      if (error instanceof ClientError && REVOKED_CODES.has(error.code)) {
        this.disconnect();
        this.revokedListener?.(error.message);
      }
      throw error;
    }
  }
}
