export interface DiffRow { kind: "add" | "remove" | "context" | "hunk"; oldLine?: number; newLine?: number; text: string }
export interface FileDiff { path: string; rows: DiffRow[]; additions: number; deletions: number; note: string | null }

/** The rows of one file's unified diff, with the line numbers of both sides. */
export function patchRows(patch: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let oldLine = 0, newLine = 0, inside = false;
  for (const line of patch.replace(/\n$/, "").split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(line);
    if (hunk) { oldLine = Number(hunk[1]); newLine = Number(hunk[2]); inside = true; rows.push({ kind: "hunk", text: hunk[3] ?? "" }); continue; }
    if (!inside || line.startsWith("\\")) continue;
    if (line.startsWith("+")) rows.push({ kind: "add", newLine: newLine++, text: line.slice(1) });
    else if (line.startsWith("-")) rows.push({ kind: "remove", oldLine: oldLine++, text: line.slice(1) });
    else rows.push({ kind: "context", oldLine: oldLine++, newLine: newLine++, text: line.slice(1) });
  }
  return rows;
}

/** Splits `git diff` output into its files. */
export function splitDiff(diff: string): FileDiff[] {
  return diff.split(/^(?=diff --git )/m).filter((part) => part.startsWith("diff --git ")).map((part) => {
    const head = part.split(/^@@ /m, 1)[0]!, name = (marker: string) => new RegExp(`^${marker} "?(?:[ab]/)?(.+?)"?$`, "m").exec(head)?.[1];
    const named = name("\\+\\+\\+"), removed = named === "/dev/null";
    const path = (removed ? name("---") : named) ?? /^rename to (.+)$/m.exec(head)?.[1] ?? /^diff --git "?a\/(.+?)"? "?b\//.exec(head)?.[1] ?? "Unknown file";
    const rows = patchRows(part), count = (kind: DiffRow["kind"]) => rows.filter((row) => row.kind === kind).length;
    const note = /^(Binary files|GIT binary patch)/m.test(head) ? "Binary file." : removed ? "Deleted." : /^new file/m.test(head) ? "New file." : /^rename to/m.test(head) ? "Renamed." : null;
    return { path, rows, additions: count("add"), deletions: count("remove"), note };
  });
}
