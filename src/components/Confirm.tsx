import { useEffect, useId, useRef } from "react";
import { createRoot } from "react-dom/client";

interface Question {
  title: string;
  /** One short line under the title. */
  detail?: string;
  /** What the yes button does, such as "Move to trash". */
  yes: string;
  /** Something is taken away: a red button. */
  danger?: boolean;
}

let open = false;

/**
 * Ask "are you sure?" in a small popup and wait for the answer. Always use this, not
 * `window.confirm`: in the desktop app that does not wait, so it counts as a yes.
 * Esc, a click outside, or another question while one is open all mean no.
 */
export async function confirmFirst(question: Question): Promise<boolean> {
  if (open) return false;
  open = true;
  const focused = document.activeElement;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    return await new Promise<boolean>((resolve) => root.render(<ConfirmDialog {...question} onAnswer={resolve} />));
  } finally {
    open = false;
    root.unmount();
    host.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }
}

function ConfirmDialog({ title, detail, yes, danger, onAnswer }: Question & { onAnswer: (yes: boolean) => void }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancel.current?.focus();
    // Ahead of the app's own shortcuts: keys belong to the question until it is answered.
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Escape") onAnswer(false);
      // By place on the keyboard as well: Linux names Shift+Tab differently.
      if (e.code !== "Tab" && !["Tab", "ArrowUp", "ArrowDown"].includes(e.key)) {
        if (!["Enter", " "].includes(e.key) || !box.current?.contains(document.activeElement)) e.preventDefault();
        return;
      }
      e.preventDefault();
      box.current?.classList.add("keys"); // from here on, show which button is selected
      const buttons = [...(box.current?.querySelectorAll("button") ?? [])];
      buttons[buttons[0] === document.activeElement ? 1 : 0]?.focus();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onAnswer]);
  return (
    <div className="modal-backdrop confirm-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onAnswer(false)}>
      <div ref={box} className="confirm" role="alertdialog" aria-modal="true" aria-labelledby={id} aria-describedby={detail ? `${id}d` : undefined} data-testid="confirm">
        <p className="confirm-title" id={id}>{title}</p>
        {detail && <p className="confirm-detail" id={`${id}d`}>{detail}</p>}
        <button className={`btn ${danger ? "danger" : "primary"}`} onClick={() => onAnswer(true)} data-testid="confirm-yes">{yes}</button>
        <button ref={cancel} className="btn" onClick={() => onAnswer(false)} data-testid="confirm-no">Cancel</button>
      </div>
    </div>
  );
}
