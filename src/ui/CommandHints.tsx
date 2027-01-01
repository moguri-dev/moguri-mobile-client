/** The one chat's slash commands while one is being typed, or why the typed one cannot be sent. */
export function CommandHints({ text, commands, problem, onPick }: { text: string; commands: readonly { name: string; description: string }[]; problem: string | null; onPick: (text: string) => void }) {
  if (!text.startsWith("/")) return null;
  const typed = text.slice(1), matches = /\s/.test(typed) ? [] : commands.filter((command) => command.name.startsWith(typed) && command.name !== typed);
  if (matches.length) return (
    <ul className="commands" aria-label="Commands">{matches.map((command) => (
      <li key={command.name}><button type="button" onClick={() => onPick(`/${command.name}${command.name === "stop" || command.name === "continue" ? "" : " "}`)}><strong>/{command.name}</strong> <span className="hint">{command.description}</span></button></li>
    ))}</ul>
  );
  return problem ? <p className="hint" role="status">{problem}</p> : null;
}
