import { generatedBranchName, type GithubAction, type Session, type Snapshot } from "@moguri-dev/sdk";
import { useState, type FormEvent } from "react";
import type { GithubProject, SessionGithub } from "../../gateway/github.ts";
import { ReviewPanel, useReviewedWrite } from "./ReviewedWrite.tsx";

/**
 * Puts the session's work on a remote branch, in the desktop's two reviewed steps: rename the worktree's branch (or create one in the
 * original checkout) when the name differs, then push it. Force push is not offered.
 */
export function NewBranch({ github, session, snapshot, context, onClose }: {
  github: SessionGithub; session: Session; snapshot: Snapshot; context: GithubProject; onClose: (notice: string | null) => void;
}) {
  const initial = context.branch === "(detached)" ? "" : context.branch, shared = !initial || [context.defaultBranch, "main", "master"].includes(initial);
  const configuration = snapshot.projectConfigurations.find((entry) => entry.projectId === session.projectId)?.values;
  const slug = session.title.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "work";
  const [current, setCurrent] = useState(initial);
  const [name, setName] = useState(() => shared ? generatedBranchName(configuration?.repo.branchPattern ?? "moguri/{slug}-{id}", slug, session.id.slice(0, 8), snapshot.settings.values.git?.branchPrefix) : initial);
  const write = useReviewedWrite(github, () => {}), target = name.trim(), local = target !== current;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!local) {
      void write.start(`Push ${target} to ${context.remote.name}`, { kind: "git.push", remote: context.remote.name, branch: target, forceWithLease: false },
        () => onClose(`${target} is on GitHub. This session keeps working on it.`));
      return;
    }
    const action: GithubAction = github.scope.workspaceId ? { kind: "git.branch.rename", from: current, to: target } : { kind: "git.branch.create", branch: target, start: current || "HEAD", checkout: true };
    void write.start(github.scope.workspaceId ? `Rename branch to ${target}` : `Create branch ${target}`, action, () => setCurrent(target));
  };
  const locked = write.busy || write.pending !== null;
  return (
    <form className="card" onSubmit={submit} aria-label="New branch">
      <h2>New branch</h2>
      <label>Branch name<input required maxLength={200} value={name} disabled={locked} onChange={(event) => setName(event.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} /></label>
      <p className="hint">{!current ? "A new branch starts at the current commit." : !local ? `Pushes ${current} to ${context.repository}.` : github.scope.workspaceId ? `Renames ${current}, then pushes it.` : `Starts from ${current}, then pushes it.`}</p>
      {!write.pending && <div className="actions"><button type="submit" className="primary" disabled={locked || !target}>{local ? "Review branch" : "Review push"}</button><button type="button" disabled={write.busy} onClick={() => onClose(null)}>Cancel</button></div>}
      <ReviewPanel write={write} />
    </form>
  );
}
