import type { HarnessAccount, HarnessAccountsView, PlanSubscription, Snapshot } from "@moguri-dev/sdk";
import { HARNESS_ACCOUNT_SUPPORT } from "@moguri-dev/sdk";

export const ACCOUNT_WORK = "account-work", ACCOUNT_SPARE = "account-spare", ACCOUNT_SIGNED_OUT = "account-signed-out";
const account = (id: string, label: string, change: Partial<HarnessAccount> = {}): HarnessAccount => ({ id, harness: "claude-agent", label, kind: id === "default" ? "default" : "managed", signedIn: "signed_in",
  identity: "max", createdAt: id === "default" ? null : "2026-01-01T09:00:00.000Z", active: false, checkedAt: "2026-01-02T09:30:00.000Z", diagnostic: null, ...change });
const usage = (accountId: string, accountLabel: string, usedPercent: number, status: "allowed" | "rejected", change: Partial<PlanSubscription> = {}): PlanSubscription => ({
  id: "claude-agent", name: "Claude", plan: "max", source: "Reported by Claude Code during a turn.", refreshable: false, error: null, accountId, accountLabel, checkedAt: "2026-01-02T09:45:00.000Z", readBy: "turn",
  windows: [{ id: "five-hour", model: null, minutes: 300, status, usedPercent, resetsAt: new Date(Date.now() + 2 * 3_600_000).toISOString(), observedAt: "2026-01-02T09:45:00.000Z" }], ...change });

/**
 * Generated harness accounts (protocol 144): four Claude accounts and one Codex account. The default Claude account is selected and has
 * reached its limit, one is free, one has reached its own limit and one is not signed in. Nothing here is a real account.
 */
export function fixtureAccounts(): Pick<Snapshot, "harnessAccounts" | "planUsageAccounts" | "planUsage"> {
  const claude = [account("default", "Personal", { active: true }), account(ACCOUNT_WORK, "Work"), account(ACCOUNT_SPARE, "Spare", { identity: "pro" }),
    account(ACCOUNT_SIGNED_OUT, "Old", { signedIn: "signed_out", identity: null, diagnostic: "Claude Code reports no sign-in in this account's folder." })];
  const harnessAccounts: HarnessAccountsView = { revision: 3, harnesses: [
    { ...HARNESS_ACCOUNT_SUPPORT["claude-agent"], harness: "claude-agent", activeAccountId: "default", accounts: claude },
    { ...HARNESS_ACCOUNT_SUPPORT["codex-agent"], harness: "codex-agent", activeAccountId: "default",
      accounts: [account("default", "Default", { harness: "codex-agent", identity: "plus", active: true })] },
  ] };
  const planUsageAccounts: PlanSubscription[] = [usage("default", "Personal", 100, "rejected"), usage(ACCOUNT_WORK, "Work", 42, "allowed"), usage(ACCOUNT_SPARE, "Spare", 100, "rejected"),
    usage("default", "Default", 12, "allowed", { id: "codex-agent", name: "Codex", plan: "plus", source: "Read from Codex without a model call.", refreshable: true, readBy: "refresh" })];
  return { harnessAccounts, planUsageAccounts, planUsage: [planUsageAccounts[0]!, planUsageAccounts[3]!] };
}

/** The account list after the user picked `accountId` for one harness. */
export function selectAccount(view: HarnessAccountsView, harness: string, accountId: string): HarnessAccountsView {
  return { revision: view.revision + 1, harnesses: view.harnesses.map((group) => group.harness !== harness ? group :
    { ...group, activeAccountId: accountId, accounts: group.accounts.map((entry) => ({ ...entry, active: entry.id === accountId })) }) };
}
