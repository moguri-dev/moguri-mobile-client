import { PROTOCOL_VERSION } from "@moguri-dev/sdk";
import type { DeviceCredential } from "./credential.ts";

export const GATEWAY_PREFIX = "/phone";
const CODE = /^[A-Z0-9]{4}-?[A-Z0-9]{4}$/;

export class PairingError extends Error {
  constructor(readonly code: string, message: string, readonly status?: number) { super(message); }
}

/** Normalizes a typed or scanned code such as "abcd 1234" to "ABCD-1234"; returns null when it cannot be a code. */
export function normalizePairingCode(input: string): string | null {
  const compact = input.toUpperCase().replace(/[\s-]/g, "");
  if (!CODE.test(compact)) return null;
  return `${compact.slice(0, 4)}-${compact.slice(4)}`;
}

/** The desktop QR encodes `https://<host>/#pair=CODE`; the fragment never reaches a server or proxy log. */
export function pairingCodeFromHash(hash: string): string | null {
  const match = /(?:^#|&)pair=([^&]+)/.exec(hash);
  return match?.[1] ? normalizePairingCode(decodeURIComponent(match[1])) : null;
}

interface PairResponse { deviceId: string; token: string; profileId: string; protocolVersion: number }

function isPairResponse(value: unknown): value is PairResponse {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.deviceId === "string" && typeof record.token === "string" && record.token.length >= 32 &&
    typeof record.profileId === "string" && typeof record.protocolVersion === "number";
}

export async function pairDevice(origin: string, code: string, deviceName: string, fetcher: typeof fetch = fetch): Promise<DeviceCredential> {
  const normalized = normalizePairingCode(code);
  if (!normalized) throw new PairingError("pairing_code", "Enter the 8-character code shown in Moguri on your computer.");
  const name = deviceName.trim().slice(0, 64) || "Phone";
  let response: Response;
  try {
    response = await fetcher(`${origin}${GATEWAY_PREFIX}/v1/pair`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: normalized, deviceName: name, protocolVersion: PROTOCOL_VERSION }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    console.error("Pairing request failed before a response arrived.", error);
    throw new PairingError("gateway_unreachable", "Moguri's phone gateway did not answer. Check that your computer is awake, on your tailnet and has the phone gateway turned on.");
  }
  let body: unknown = null;
  try { body = await response.json(); } catch { /* reported below */ }
  if (!response.ok) {
    const error = typeof body === "object" && body !== null && "error" in body ? (body as { error: { code?: unknown; message?: unknown } }).error : null;
    throw new PairingError(typeof error?.code === "string" ? error.code : "pairing_failed",
      typeof error?.message === "string" ? error.message : `Pairing failed (HTTP ${response.status}).`, response.status);
  }
  if (!isPairResponse(body)) throw new PairingError("pairing_response", "The gateway sent an unexpected pairing reply. No credential was saved.");
  if (body.protocolVersion !== PROTOCOL_VERSION) {
    throw new PairingError("protocol_mismatch", `This phone app speaks protocol ${PROTOCOL_VERSION} but Moguri on your computer speaks ${body.protocolVersion}. Update the older one, then pair again.`);
  }
  return { deviceId: body.deviceId, deviceName: name, token: body.token, profileId: body.profileId, pairedAt: new Date().toISOString() };
}

/** Asks the gateway to revoke this device. Local forgetting happens regardless, so the result is only reported. */
export async function unpairDevice(origin: string, credential: DeviceCredential, fetcher: typeof fetch = fetch): Promise<boolean> {
  try {
    const response = await fetcher(`${origin}${GATEWAY_PREFIX}/v1/device/revoke`, {
      method: "POST", headers: { Authorization: `Bearer ${credential.token}`, "X-Moguri-Profile": credential.profileId },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) console.error(`The gateway did not confirm revoking this device (HTTP ${response.status}).`);
    return response.ok;
  } catch (error) {
    console.error("Could not reach the gateway to revoke this device.", error);
    return false;
  }
}
