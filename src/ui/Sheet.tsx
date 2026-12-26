import { useEffect, useId, useRef, type ReactNode } from "react";
import { IconButton } from "./Icon.tsx";

/** A dialog at the bottom of the screen, for the choices the desktop shows in a menu. Escape or a tap outside closes it. */
export function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null), title = useId();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog ref={dialog} className="sheet" aria-labelledby={title} onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="sheet-body">
        <header><h2 id={title}>{label}</h2><IconButton icon="Close" label="Close" className="link" onClick={onClose} /></header>
        {children}
      </div>
    </dialog>
  );
}
