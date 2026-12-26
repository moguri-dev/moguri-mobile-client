import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import { IconButton } from "./Icon.tsx";

/** A dialog at the bottom of the screen, for the choices the desktop shows in a menu. Escape or a tap outside closes it. `focus` names what gets the focus when it opens, instead of its first control. */
export function Sheet({ label, onClose, focus, children }: { label: string; onClose: () => void; focus?: RefObject<HTMLElement | null>; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null), title = useId();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    focus?.current?.focus();
    return () => element?.close();
  }, [focus]);
  return (
    // React passes cancel up its own tree, so a sheet opened from this one would close both without the target check.
    <dialog ref={dialog} className="sheet" aria-labelledby={title} onCancel={(event) => { if (event.target !== event.currentTarget) return; event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="sheet-body">
        <header><h2 id={title}>{label}</h2><IconButton icon="Close" label="Close" className="link" onClick={onClose} /></header>
        {children}
      </div>
    </dialog>
  );
}
