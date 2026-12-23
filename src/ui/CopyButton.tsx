import { useEffect, useState } from "react";

/**
 * Copies with the clipboard API, or with a hidden text field where that API is missing (a page served over plain HTTP
 * from another device). Throws when neither works, so the caller can ask the user to select the text instead.
 */
export async function copyText(text: string): Promise<void> {
  if (window.isSecureContext && navigator.clipboard) {
    try { await navigator.clipboard.writeText(text); return; }
    catch (error) { console.warn("The clipboard API refused to copy; trying the text field fallback.", error); }
  }
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.append(field);
  try {
    field.select();
    field.setSelectionRange(0, text.length);
    if (!document.execCommand("copy")) throw new Error("The browser refused to copy.");
  } finally {
    field.remove();
  }
}

type Status = "idle" | "copied" | "failed";

export function CopyButton({ text, label = "Copy", idle = "Copy", className }: { text: string; label?: string; idle?: string; className?: string }) {
  const [status, setStatus] = useState<Status>("idle");
  useEffect(() => {
    if (status === "idle") return;
    const timer = setTimeout(() => setStatus("idle"), status === "copied" ? 2000 : 6000);
    return () => clearTimeout(timer);
  }, [status]);
  const copy = async () => {
    try { await copyText(text); setStatus("copied"); }
    catch (error) { console.error("Copying failed.", error); setStatus("failed"); }
  };
  return (
    <>
      <button className={className} aria-label={status === "copied" ? `${label}: copied` : label} onClick={() => void copy()}>
        {status === "copied" ? "Copied" : idle}
      </button>
      {status === "failed" && <span className="error" role="alert">Copying is not available here. Select the text and copy it instead.</span>}
    </>
  );
}
