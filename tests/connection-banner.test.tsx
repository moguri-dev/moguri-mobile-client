import { PROTOCOL_VERSION } from "@moguri-dev/sdk";
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LinkState } from "../src/gateway/client.ts";
import { ConnectionBanner } from "../src/ui/ConnectionBanner.tsx";
import { useResume } from "../src/ui/hooks.ts";

const link: LinkState = { attempting: false, retrying: true, retryAt: null, snapshotAt: null, computerProtocol: null };
type Props = Parameters<typeof ConnectionBanner>[0];
const show = (change: Partial<Props> = {}) => {
  const onRetry = vi.fn();
  const view = render(<ConnectionBanner status="disconnected" error="Your computer took too long to answer." link={link} seenAt={null} onRetry={onRetry} {...change} />);
  return { onRetry, ...view };
};
const said = () => screen.getByRole("status").textContent;

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); delete window.MoguriAndroid; });

describe("connection banner", () => {
  it("shows nothing while connected and well", () => {
    expect(show({ status: "connected", error: null }).container.innerHTML).toBe("");
  });
  it("keeps a failure of a connected session visible without offering to reconnect", () => {
    show({ status: "connected", error: "The last update could not be read." });
    expect(said()).toBe("The last update could not be read.");
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("says why it is offline, that it keeps trying, and lets you try at once", async () => {
    const { onRetry } = show();
    expect(said()).toBe("Offline. Your computer took too long to answer. Your phone reaches Moguri only while your computer is awake, on your tailnet and has the phone gateway on. Trying again automatically.");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });
  it("keeps Try again usable during an attempt, so a hung one can be replaced", async () => {
    const { onRetry } = show({ link: { ...link, attempting: true } });
    expect(said()).toMatch(/Trying again now\.$/);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
  it("says how old the screen is when it still shows data from before", () => {
    const snapshotAt = new Date(2026, 0, 2, 9, 5).getTime();
    show({ seenAt: snapshotAt });
    const time = new Date(snapshotAt).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    expect(said()).toContain(` What you see is from ${time} and may be out of date.`);
  });
  it("counts down to the next attempt outside the text a screen reader announces", () => {
    vi.useFakeTimers();
    show({ link: { ...link, retryAt: Date.now() + 8000 } });
    const before = said();
    expect(screen.getByText("Next try in 8 s")).toBeTruthy();
    act(() => { vi.advanceTimersByTime(3000); });
    expect(screen.getByText("Next try in 5 s")).toBeTruthy();
    expect(said()).toBe(before);
    act(() => { vi.advanceTimersByTime(6000); });
    expect(screen.getByText("Trying again now")).toBeTruthy();
  });
  it("says how old saved data is while it connects", () => {
    show({ status: "connecting", error: null, seenAt: new Date(2026, 0, 2, 9, 5).getTime(), link: { ...link, attempting: true } });
    expect(said()).toMatch(/^Connecting to Moguri… What you see is from .+ and may be out of date\.$/);
  });
  it("does not promise a retry that is not scheduled", () => {
    show({ link: { ...link, retrying: false } });
    expect(said()).not.toMatch(/Trying again/);
  });
  it("explains a protocol mismatch instead of the transport error, and offers a reload", () => {
    show({ error: "protocol_mismatch", link: { ...link, retrying: false, computerProtocol: PROTOCOL_VERSION + 1 } });
    expect(said()).toMatch(/^Offline\. This app speaks protocol \d+ and Moguri on your computer speaks \d+, so this app is the older one\./);
    expect(said()).not.toMatch(/protocol_mismatch|Trying again/);
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Try again", "Reload app"]);
  });
  it("first says it is connecting, then that this is slow", () => {
    vi.useFakeTimers();
    show({ status: "connecting", error: null, link: { ...link, attempting: true } });
    expect(said()).toBe("Connecting to Moguri…");
    act(() => { vi.advanceTimersByTime(8000); });
    expect(said()).toBe("Connecting to Moguri… This is taking a while: your computer may be asleep or off your tailnet.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
  it("lets the Android shell switch computers", async () => {
    const openComputers = vi.fn();
    window.MoguriAndroid = { notificationsEnabled: () => false, enableNotifications: () => {}, disableNotifications: () => {}, openComputers };
    show();
    await userEvent.click(screen.getByRole("button", { name: "Switch computer" }));
    expect(openComputers).toHaveBeenCalledOnce();
  });
});

describe("coming back to the app", () => {
  const visibility = (state: DocumentVisibilityState) => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
    document.dispatchEvent(new Event("visibilitychange"));
  };
  it("reports every return, and whether the connection may have died meanwhile", () => {
    vi.useFakeTimers();
    const resumed = vi.fn();
    const { unmount } = renderHook(() => useResume(resumed));
    visibility("hidden"); vi.advanceTimersByTime(1000); visibility("visible");
    expect(resumed.mock.calls).toEqual([[false]]);
    visibility("hidden"); vi.advanceTimersByTime(15_000); visibility("visible");
    window.dispatchEvent(new Event("online"));
    expect(resumed.mock.calls).toEqual([[false], [true], [true]]);
    unmount();
    window.dispatchEvent(new Event("online"));
    expect(resumed).toHaveBeenCalledTimes(3);
  });
});
