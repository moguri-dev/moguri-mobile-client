import { useState, type ReactNode } from "react";
import type { DiffRow } from "./diff.ts";

const FIRST_ROWS = 300;

/** A file path that keeps its name readable: the folder may be cut, the file name never is. */
export function FilePath({ path }: { path: string }) {
  const slash = path.lastIndexOf("/") + 1;
  return <span className="file-path" title={path}>{slash > 0 && <span className="folder">{path.slice(0, slash)}</span>}<strong>{path.slice(slash)}</strong></span>;
}

/** One changed file, folded until opened. `comment` makes every line number a button that starts a review comment. */
export function DiffFile({ path, rows, additions, deletions, note, open = false, comment, children }: {
  path: string; rows: readonly DiffRow[]; additions: number; deletions: number; note?: string | null; open?: boolean; comment?: (row: DiffRow) => void; children?: ReactNode;
}) {
  const [all, setAll] = useState(false), [shown, setShown] = useState(open);
  const visible = all ? rows : rows.slice(0, FIRST_ROWS);
  return (
    <details className="diff-file" open={open} onToggle={(event) => setShown(event.currentTarget.open)}>
      <summary><FilePath path={path} /><span className="counts"><span className="added">+{additions}</span> <span className="removed">-{deletions}</span></span></summary>
      {shown && <>
        {children}
        {note && <p className="hint">{note}</p>}
        {rows.length > 0 && <div className="diff" role="region" aria-label={`Changes in ${path}`}>{visible.map((row, index) => <DiffLine key={index} row={row} comment={comment} />)}</div>}
        {rows.length > visible.length && <button type="button" className="link" onClick={() => setAll(true)}>Show all {rows.length} lines</button>}
      </>}
    </details>
  );
}

const MARKS = { add: "+", remove: "-", context: " ", hunk: "" } as const;
export function DiffLine({ row, comment }: { row: DiffRow; comment?: ((row: DiffRow) => void) | undefined }) {
  if (row.kind === "hunk") return <div className="diff-line hunk">{row.text || "…"}</div>;
  const line = row.newLine ?? row.oldLine, side = row.kind === "remove" ? "old line" : "line";
  return (
    <div className={`diff-line ${row.kind}`}>
      {comment ? <button type="button" className="line-number" aria-label={`Comment on ${side} ${line}`} onClick={() => comment(row)}>{line}</button> : <span className="line-number">{line}</span>}
      <span className="mark">{MARKS[row.kind]}</span><span className="code">{row.text}</span>
    </div>
  );
}
