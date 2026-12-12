/** The project sits on its own line so a long project name never pushes the session title off a narrow screen. */
export function SessionName({ project, title }: { project: string | null; title: string }) {
  return <>{project && <><span className="project">{project}</span>{" "}</>}{title}</>;
}
