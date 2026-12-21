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
/**
 * The Android shell's version, which it adds to the user agent as `MoguriAndroid/<versionName>`. Null in a plain browser, and "unknown" in
 * a shell that does not say.
 */
export function androidAppVersion(userAgent: string = navigator.userAgent): string | null {
  return /(?:^|\s)MoguriAndroid\/([^\s;)]+)/.exec(userAgent)?.[1] ?? (androidShell() ? "unknown" : null);
}
