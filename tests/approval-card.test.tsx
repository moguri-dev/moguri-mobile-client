import type { Session } from "@moguri-dev/sdk";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../scripts/fake-gateway/fixtures.ts";
import type { PhoneClient } from "../src/gateway/client.ts";
import { ApprovalCard } from "../src/ui/SessionScreen.tsx";

type Approval = NonNullable<Session["pendingApproval"]>;
const session = fixtureSnapshot().sessions.find((entry) => entry.pendingApproval)!;
const show = (call: Partial<Approval["call"]> = {}) => {
  const command = vi.fn(async () => ({})), pending = session.pendingApproval!, approval = { ...pending, call: { ...pending.call, ...call } };
  render(<ApprovalCard client={{ command } as unknown as PhoneClient} session={session} approval={approval} />);
  return { command, approval };
};

afterEach(cleanup);

describe("approval card", () => {
  it("allows an ordinary tool call once", async () => {
    const { command, approval } = show();
    await userEvent.click(screen.getByRole("button", { name: "Allow once" }));
    expect(command).toHaveBeenCalledWith({ type: "approval.respond", sessionId: session.id, approvalId: approval.id, allow: true });
  });
  it.each(["create_repository", "mcp__moguri_session__create_repository"])("only denies %s, which the computer approves", async (name) => {
    const { command, approval } = show({ name, arguments: { owner: "fixture-owner", name: "fixture-repository", visibility: "private" } });
    expect(screen.queryByRole("button", { name: "Allow once" })).toBeNull();
    expect(screen.getByText(/can only be approved on your computer/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(command).toHaveBeenCalledWith({ type: "approval.respond", sessionId: session.id, approvalId: approval.id, allow: false });
  });
});
