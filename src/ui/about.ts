import { formatBuild, PROTOCOL_VERSION, SDK_BUILD, type ClientState } from "@moguri-dev/sdk";
import { CLIENT_VERSION } from "../build.ts";
import type { LinkState } from "../gateway/client.ts";
import type { AndroidApp } from "../gateway/computer.ts";

export interface AboutInput {
  computer: string; address: string;
  /** The Android shell, or null in a plain browser. */
  android: AndroidApp | null;
  status: ClientState["status"]; error: string | null; link: LinkState; userAgent: string;
}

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
  ];
}

/** Every line of About, in order. The screen and its copied text both come from here, so a bug report says what the screen said. */
export function aboutFacts({ computer, address, android, status, error, link, userAgent }: AboutInput): [name: string, value: string][] {
  const connection = status === "connected" ? "Connected" : link.attempting || status === "connecting" ? "Connecting" : `Offline${error ? `: ${error}` : ""}`;
  return [
    ["Phone app", CLIENT_VERSION],
    ["Moguri SDK", formatBuild(SDK_BUILD)],
    ["Protocol", String(PROTOCOL_VERSION)],
    ...(android ? androidFacts(android) : []),
    ["Computer", computer],
    ["Address", address],
    ["Computer's protocol", link.computerProtocol === null ? UNKNOWN : String(link.computerProtocol)],
    // The gateway sends no service or app version today, in the snapshot or anywhere else.
    ["Computer's Moguri", "unknown (the phone gateway does not report it)"],
    ["Connection", connection],
    ["Last update", link.snapshotAt === null ? "none yet" : new Date(link.snapshotAt).toLocaleString()],
    ["Browser", userAgent],
  ];
}

export const aboutText = (facts: readonly (readonly [string, string])[]): string => facts.map(([name, value]) => `${name}: ${value}`).join("\n");
