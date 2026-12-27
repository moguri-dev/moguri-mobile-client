import { PROTOCOL_VERSION } from "@moguri-dev/sdk";
import type { DeviceCredential } from "./credential.ts";
import type { PhoneClient, PushSubscriptionKeys } from "./client.ts";

/**
 * The native Android shell: it keeps its own connection to the gateway for notifications, because a WebView has no Web Push. Shells that can
 * hold several computers also name this one and open their list. Newer shells describe themselves, take this page's protocol version for
 * their own About screen and open that screen. Released shells lack the optional members, so each one is checked before it is called.
 */
export interface AndroidBridge {
  notificationsEnabled(): boolean; enableNotifications(origin: string, token: string, profileId: string, protocolVersion: number): void; disableNotifications(): void;
  computerName?(): string; openComputers?(): void;
  /** A JSON object, see `androidApp` in computer.ts. */
  appInfo?(): string; reportProtocolVersion?(protocolVersion: number): void; openAbout?(): void;
}
declare global { interface Window { MoguriAndroid?: AndroidBridge } }

export type PushState = "on" | "off" | "denied" | "unsupported";
export interface PushSupport { state: PushState; via: "android" | "web-push" | null }

export const androidShell = (): AndroidBridge | null => typeof window !== "undefined" && window.MoguriAndroid ? window.MoguriAndroid : null;
const webPush = (): boolean => typeof navigator !== "undefined" && "serviceWorker" in navigator && typeof window !== "undefined" && "PushManager" in window && "Notification" in window;

/** A VAPID public key as the bytes `pushManager.subscribe` wants. */
export function applicationServerKey(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = base64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64url.length / 4) * 4, "=");
  const raw = atob(padded), bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

export function subscriptionKeys(subscription: Pick<PushSubscription, "toJSON">): PushSubscriptionKeys {
  const { endpoint, keys } = subscription.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error("This browser returned an incomplete push subscription.");
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

/** With `current`, an Android shell that has notifications on gets this page's credential and protocol again, so a desktop update never strands it. */
export async function pushSupport(current?: { origin: string; credential: DeviceCredential }): Promise<PushSupport> {
  const bridge = androidShell();
  if (bridge) {
    const on = bridge.notificationsEnabled();
    if (on && current) bridge.enableNotifications(current.origin, current.credential.token, current.credential.profileId, PROTOCOL_VERSION);
    return { state: on ? "on" : "off", via: "android" };
  }
  if (!webPush()) return { state: "unsupported", via: null };
  if (Notification.permission === "denied") return { state: "denied", via: "web-push" };
  const registration = await navigator.serviceWorker.getRegistration();
  return { state: await registration?.pushManager.getSubscription() ? "on" : "off", via: "web-push" };
}

/** Turns notifications on for this phone. Nothing is sent until the gateway's own notifications switch is on. */
export async function enablePush(client: PhoneClient, origin: string, credential: DeviceCredential): Promise<PushSupport> {
  // Asking the gateway first keeps the permission prompt away from a user whose computer has notifications off.
  const { publicKey } = await client.pushKey();
  const bridge = androidShell();
  if (bridge) { bridge.enableNotifications(origin, credential.token, credential.profileId, PROTOCOL_VERSION); return { state: "on", via: "android" }; }
  if (!webPush()) throw new Error("This browser cannot receive notifications. On iPhone, add Moguri to your Home Screen first.");
  if (await Notification.requestPermission() !== "granted") return { state: "denied", via: "web-push" };
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription() ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationServerKey(publicKey) });
  await client.pushSubscribe(subscriptionKeys(subscription));
  return { state: "on", via: "web-push" };
}

export async function disablePush(client: PhoneClient): Promise<PushSupport> {
  const bridge = androidShell();
  if (bridge) { bridge.disableNotifications(); return { state: "off", via: "android" }; }
  const registration = webPush() ? await navigator.serviceWorker.getRegistration() : undefined;
  const subscription = await registration?.pushManager.getSubscription();
  // The gateway forgets the subscription first, so a failed browser unsubscribe cannot leave it sending.
  await client.pushUnsubscribe();
  await subscription?.unsubscribe();
  return { state: "off", via: webPush() ? "web-push" : null };
}

/** `#session=<id>` is how a tapped notification names the session to open. */
export const sessionFromHash = (hash: string): string | null => fromHash(hash, "session");
/** `#external=<id>` names a Claude Code session started outside Moguri, when that is what needs the user. */
export const externalFromHash = (hash: string): string | null => fromHash(hash, "external");
function fromHash(hash: string, name: "session" | "external"): string | null {
  const match = new RegExp(`(?:^#|&)${name}=([^&]+)`).exec(hash);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}
