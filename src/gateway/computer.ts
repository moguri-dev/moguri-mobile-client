import { PROTOCOL_VERSION } from "@moguri-dev/sdk";
import { androidShell } from "./push.ts";

/**
 * The computer this page belongs to. Every Moguri has its own origin, so its address names it; the Android shell can hold several
 * computers and passes the name the user gave this one. The page never learns about the others.
 */
export function computerName(): { name: string; switchable: boolean } {
  const shell = androidShell(), given = shell?.computerName?.();
  return { name: given || hostLabel(location.hostname), switchable: typeof shell?.openComputers === "function" };
}
/** "laptop" for "laptop.tailnet.ts.net"; an IP address stays whole. */
export const hostLabel = (hostname: string): string => /^[\d.]+$|^\[/.test(hostname) ? hostname : hostname.split(".")[0] ?? hostname;
/** Opens the shell's own list of paired computers. */
export const openComputers = (): void => androidShell()?.openComputers?.();

/** What a shell with `appInfo()` says about itself. A field it leaves out or sends in another type is null. */
export interface AndroidDetails {
  versionCode: number | null; buildType: string | null; packageName: string | null; androidRelease: string | null; sdkInt: number | null;
  /** The WebView's package and version. */
  webView: string | null;
  /** How often the shell looks for notifications while the app is off screen. */
  backgroundCheckMinutes: number | null;
  /** True in a shell that opens the phone's file picker for `<input type="file">`. A shell without it ignores the tap. */
  fileChooser: boolean;
}
/** The Android shell this page runs in. `details` is null in a shell without `appInfo()`. */
export interface AndroidApp { version: string; details: AndroidDetails | null }

const text = (value: unknown): string | null => typeof value === "string" && value.trim() ? value : null;
const count = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;

function readAppInfo(): Record<string, unknown> | null {
  const shell = androidShell();
  if (typeof shell?.appInfo !== "function") return null;
  try {
    const info: unknown = JSON.parse(shell.appInfo());
    if (typeof info === "object" && info !== null && !Array.isArray(info)) return info as Record<string, unknown>;
    console.error("The Android app described itself with something other than a JSON object; its user agent is used instead.", info);
  } catch (failure) {
    console.error("Reading the Android app's description failed; its user agent is used instead.", failure);
  }
  return null;
}

/**
 * The Android shell's own description when it has one, else the version it adds to the user agent as `MoguriAndroid/<versionName>`.
 * Null in a plain browser, and version "unknown" in a shell that says neither.
 */
export function androidApp(userAgent: string = navigator.userAgent): AndroidApp | null {
  const info = readAppInfo(), token = /(?:^|\s)MoguriAndroid\/([^\s;)]+)/.exec(userAgent)?.[1];
  if (!info && !token && !androidShell()) return null;
  return {
    version: text(info?.versionName) ?? token ?? "unknown",
    details: info && {
      versionCode: count(info.versionCode), buildType: text(info.buildType), packageName: text(info.packageName), androidRelease: text(info.androidRelease),
      sdkInt: count(info.sdkInt), webView: text(info.webView), backgroundCheckMinutes: count(info.backgroundCheckMinutes), fileChooser: info.fileChooser === true,
    },
  };
}

/** Tells a shell that asks for it which protocol version this page speaks, for the shell's own About screen. */
export function reportProtocolVersion(): void {
  const shell = androidShell();
  if (typeof shell?.reportProtocolVersion !== "function") return;
  try { shell.reportProtocolVersion(PROTOCOL_VERSION); } catch (failure) { console.error("Telling the Android app this page's protocol version failed.", failure); }
}

/** Opens the shell's own About screen, or null in a shell without one. */
export function androidAbout(): (() => void) | null {
  const shell = androidShell();
  return typeof shell?.openAbout === "function" ? () => shell.openAbout?.() : null;
}
