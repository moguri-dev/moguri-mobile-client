export interface DeviceCredential {
  deviceId: string;
  deviceName: string;
  token: string;
  profileId: string;
  pairedAt: string;
}

const KEY = "moguri.phone.credential.v1";

function isCredential(value: unknown): value is DeviceCredential {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return ["deviceId", "deviceName", "token", "profileId", "pairedAt"].every((field) => typeof record[field] === "string" && record[field] !== "");
}

export function loadCredential(storage: Storage = localStorage): DeviceCredential | null {
  const raw = storage.getItem(KEY);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isCredential(parsed)) return parsed;
    console.error("Discarded a stored phone credential with an unexpected shape.");
  } catch (error) {
    console.error("Discarded an unreadable stored phone credential.", error);
  }
  storage.removeItem(KEY);
  return null;
}

export function saveCredential(credential: DeviceCredential, storage: Storage = localStorage): void {
  storage.setItem(KEY, JSON.stringify(credential));
}

export function clearCredential(storage: Storage = localStorage): void {
  storage.removeItem(KEY);
}
