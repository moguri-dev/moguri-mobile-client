import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";

/** A tab strip that scrolls sideways on a narrow screen and moves with the arrow keys. */
export function Tabs<Id extends string>({ label, tabs, selected, onSelect, className = "tabs" }: {
  label: string; tabs: readonly { id: Id; label: ReactNode; spoken?: string }[]; selected: Id; onSelect: (id: Id) => void; className?: string;
}) {
  const strip = useRef<HTMLElement>(null);
  useEffect(() => { strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest", inline: "center" }); }, [selected]);
  const move = (event: KeyboardEvent) => {
    const index = tabs.findIndex((tab) => tab.id === selected);
    const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const position = (next + tabs.length) % tabs.length;
    onSelect(tabs[position]!.id);
    strip.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[position]?.focus();
  };
  return (
    <nav ref={strip} className={className} role="tablist" aria-label={label} onKeyDown={move}>
      {tabs.map((tab) => (
        <button key={tab.id} type="button" role="tab" aria-selected={tab.id === selected} aria-label={tab.spoken} tabIndex={tab.id === selected ? 0 : -1} onClick={() => onSelect(tab.id)}>{tab.label}</button>
      ))}
    </nav>
  );
}
