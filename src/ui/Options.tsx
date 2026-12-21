/** A compact, read-only line of named values, such as the model and effort of a session. */
export function Options({ label, rows }: { label: string; rows: readonly (readonly [name: string, value: string])[] }) {
  return (
    <div className="options" role="group" aria-label={label}>
      <dl>{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    </div>
  );
}
