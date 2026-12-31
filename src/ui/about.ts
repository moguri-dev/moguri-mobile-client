import { formatBuild, PROTOCOL_VERSION, SDK_BUILD, type ClientState, type PhoneHostVersions } from "@moguri-dev/sdk";
import { CLIENT_VERSION } from "../build.ts";
import type { LinkState } from "../gateway/client.ts";
import type { AndroidApp } from "../gateway/computer.ts";

export interface AboutInput {
  computer: string; address: string;
  /** The Android shell, or null in a plain browser. */
  android: AndroidApp | null;
  status: ClientState["status"]; error: string | null; link: LinkState; userAgent: string;
  /** The versions in the last snapshot. Null before any snapshot, undefined from a gateway that sends none. */
  hostVersions: PhoneHostVersions | null | undefined;
}

/** A day and a time, for data that may be from another day. */
export const dayTime = (at: number): string => new Date(at).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const clockTime = (at: number): string => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Says which side is behind when the phone app and the computer speak different protocol versions, and what to update. */
export function protocolAdvice(computerProtocol: number | null, appProtocol: number = PROTOCOL_VERSION): string | null {
  if (computerProtocol === null || computerProtocol === appProtocol) return null;
  const versions = `This app speaks protocol ${appProtocol} and Moguri on your computer speaks ${computerProtocol}`;
  return computerProtocol > appProtocol
    ? `${versions}, so this app is the older one. Reload it to get the copy your computer serves. If it stays behind, update the Moguri desktop app, which ships this app (or the copy in MOGURI_PHONE_CLIENT_DIR if you set one).`
    : `${versions}, so your computer is the older one. Update Moguri on your computer and restart it.`;
}

const UNKNOWN = "unknown";

/** The shell's version alone when that is all it says; a shell with `appInfo()` gets a line for each thing it describes. */
function androidFacts({ version, details }: AndroidApp): [name: string, value: string][] {
  if (!details) return [["Android app", version]];
  const build = [details.versionCode !== null && `build ${details.versionCode}`, details.buildType].filter(Boolean).join(", ");
  return [
    ["Android app", build ? `${version} (${build})` : version],
    ["Android package", details.packageName ?? UNKNOWN],
    ["Android", details.androidRelease ? `${details.androidRelease}${details.sdkInt === null ? "" : ` (API ${details.sdkInt})`}` : UNKNOWN],
    ["WebView", details.webView ?? UNKNOWN],
    ["Notification checks", details.backgroundCheckMinutes === null ? UNKNOWN : `at once while the app is open, about every ${details.backgroundCheckMinutes} minutes otherwise`],
    ["File picker", details.fileChooser ? "yes" : "not in this version of the app, so the photo and file buttons open nothing"],
  ];
}

/** Which Moguri the computer runs. The desktop app has a version of its own; a service started on its own has only the SDK's. */
export function computerMoguri(hostVersions: PhoneHostVersions | null | undefined): [name: string, value: string][] {
  if (hostVersions === null) return [["Computer's Moguri", "unknown (nothing was read from your computer yet)"]];
  if (hostVersions === undefined) return [["Computer's Moguri", "unknown (this Moguri is too old to report it)"]];
  return [["Computer's Moguri app", hostVersions.app ?? "not the desktop app (the service runs on its own)"], ["Computer's Moguri SDK", hostVersions.sdk]];
}

/** Every line of About, in order. The screen and its copied text both come from here, so a bug report says what the screen said. */
export function aboutFacts({ computer, address, android, status, error, link, userAgent, hostVersions }: AboutInput): [name: string, value: string][] {
  const connection = status === "connected" ? "Connected" : link.attempting || status === "connecting" ? "Connecting" : `Offline${error ? `: ${error}` : ""}`;
  return [
    ["Phone app", CLIENT_VERSION],
    ["Moguri SDK", formatBuild(SDK_BUILD)],
    ["Protocol", String(PROTOCOL_VERSION)],
    ...(android ? androidFacts(android) : []),
    ["Computer", computer],
    ["Address", address],
    ["Computer's protocol", link.computerProtocol === null ? UNKNOWN : String(link.computerProtocol)],
    ...computerMoguri(hostVersions),
    ["Connection", connection],
    ["Last update", link.snapshotAt === null ? "none yet" : new Date(link.snapshotAt).toLocaleString()],
    ["Browser", userAgent],
  ];
}

export const aboutText = (facts: readonly (readonly [string, string])[]): string => facts.map(([name, value]) => `${name}: ${value}`).join("\n");
