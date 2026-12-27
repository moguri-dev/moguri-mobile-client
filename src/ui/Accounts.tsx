import { accountUsageRows, describePlanWindow, planWindowLabel, type AccountUsageRow, type HarnessSignInState, type Snapshot } from "@moguri-dev/sdk";

const SIGN_IN: Record<HarnessSignInState, string> = { signed_in: "Signed in", signed_out: "Not signed in", checking: "Checking the sign-in", unknown: "Sign-in not known" };
const READ_BY = { turn: "reported during a turn", refresh: "read on a refresh" } as const;

/** "Read 12 min ago, reported during a turn", or that nothing was read yet. A value is never shown without its age. */
export function freshness(checkedAt: string | null, readBy: "turn" | "refresh" | null | undefined, now = Date.now()): string {
  if (!checkedAt) return "Not read yet";
  const minutes = Math.max(0, Math.round((now - Date.parse(checkedAt)) / 60_000));
  const age = minutes < 1 ? "just now" : minutes < 60 ? `${minutes} min ago` : minutes < 48 * 60 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} days ago`;
  return `Read ${age}${readBy ? `, ${READ_BY[readBy]}` : ""}`;
}

/** The accounts of every agent harness, grouped by harness in the computer's order. */
export function accountGroups(snapshot: Pick<Snapshot, "harnessAccounts" | "planUsage" | "planUsageAccounts">, now = Date.now()): { harness: string; name: string; note: string | null; rows: AccountUsageRow[] }[] {
  const rows = accountUsageRows(snapshot, now);
  return (snapshot.harnessAccounts?.harnesses ?? []).map((group) => ({ harness: group.harness, name: group.name, note: group.multiple ? null : group.reason, rows: rows.filter((row) => row.harness === group.harness) }));
}

/**
 * The accounts your computer keeps per agent harness, each with its own usage, where the values come from and how old they are.
 * Read-only: adding, renaming, removing, selecting and refreshing an account are done on the computer.
 */
export function Accounts({ snapshot }: { snapshot: Snapshot | null }) {
  const now = Date.now(), groups = snapshot ? accountGroups(snapshot, now) : [];
  return (
    <section className="accounts" aria-label="Accounts">
      <h2>Accounts</h2>
      {!snapshot ? <p className="hint">This needs your computer. It shows here once your computer answers.</p>
        : !snapshot.harnessAccounts ? <p className="hint">Your computer's Moguri is too old to list accounts.</p>
        : <>
          {groups.map((group) => (
            <section key={group.harness} aria-label={`${group.name} accounts`}>
              <h3>{group.name}</h3>
              <ul className="list">
                {group.rows.map((row) => (
                  <li key={row.account.id} className="card account">
                    <p className="meta"><strong>{row.label}</strong>{row.account.active && <span className="badge" data-tone="open">Selected</span>}
                      {row.account.signedIn !== "signed_in" && <span className="badge" data-tone={row.account.signedIn === "signed_out" ? "closed" : undefined}>{SIGN_IN[row.account.signedIn]}</span>}</p>
                    {row.usage?.windows.length ? <dl className="facts" aria-label={`Usage of ${row.label}`}>
                      {row.usage.windows.map((window) => <div key={window.id}><dt>{planWindowLabel(window)}</dt><dd className={row.warnings.includes(window) ? "warning" : undefined}>{describePlanWindow(window, now)}</dd></div>)}
                    </dl> : <p>{row.summary}</p>}
                    {row.account.diagnostic && <p className="hint">{row.account.diagnostic}</p>}
                    {row.usage?.error && <p className="error">{row.usage.error}</p>}
                    <p className="hint">{row.source ? `${row.source} ` : ""}{freshness(row.checkedAt, row.usage?.readBy, now)}.</p>
                  </li>
                ))}
              </ul>
              {group.note && <p className="hint">{group.note}</p>}
            </section>
          ))}
          <p className="hint">New turns use the selected account. Accounts are added, signed in, selected and refreshed in Moguri on your computer. A chat stopped at a usage limit offers its other accounts in the chat.</p>
        </>}
    </section>
  );
}
