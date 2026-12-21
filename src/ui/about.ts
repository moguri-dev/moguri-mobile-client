import { formatBuild, PROTOCOL_VERSION, SDK_BUILD, type ClientState } from "@moguri-dev/sdk";
import { CLIENT_VERSION } from "../build.ts";
import type { LinkState } from "../gateway/client.ts";

export interface AboutInput {
  computer: string; address: string;
  /** The Android shell's version, or null in a plain browser. */
  android: string | null;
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

/** Every line of About, in order. The screen and its copied text both come from here, so a bug report says what the screen said. */
export function aboutFacts({ computer, address, android, status, error, link, userAgent }: AboutInput): [name: string, value: string][] {
  const connection = status === "connected" ? "Connected" : link.attempting || status === "connecting" ? "Connecting" : `Offline${error ? `: ${error}` : ""}`;
  return [
    ["Phone app", CLIENT_VERSION],
    ["Moguri SDK", formatBuild(SDK_BUILD)],
    ["Protocol", String(PROTOCOL_VERSION)],
    ...(android === null ? [] : [["Android app", android] satisfies [string, string]]),
    ["Computer", computer],
    ["Address", address],
    ["Computer's protocol", link.computerProtocol === null ? "unknown" : String(link.computerProtocol)],
    // The gateway sends no service or app version today, in the snapshot or anywhere else.
    ["Computer's Moguri", "unknown (the phone gateway does not report it)"],
    ["Connection", connection],
    ["Last update", link.snapshotAt === null ? "none yet" : new Date(link.snapshotAt).toLocaleString()],
    ["Browser", userAgent],
  ];
}

export const aboutText = (facts: readonly (readonly [string, string])[]): string => facts.map(([name, value]) => `${name}: ${value}`).join("\n");
