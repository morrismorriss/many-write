import { useEffect, useState } from "react";
import { pickFolder } from "../lib/backend";
import { cleanName } from "../project/names";
import { projectFolderName, type BinderNode } from "../project/model";
import type { ProjectStore } from "../project/store";
import { Close } from "./icons";
import { NameField, useProjectName } from "./NameField";

/** Today where the writer is, as 2027-01-31. */
function today(): string {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
}

/** A small form in a window: Enter goes ahead, Esc cancels. */
function FormDialog({ title, go, busy, blocked, error, onRun, onCancel, children }: { title: string; go: string; busy: boolean; blocked: boolean; error: string | null; onRun: () => void; onCancel: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onCancel()}>
      <form
        className="modal small"
        role="dialog"
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && !blocked) onRun();
        }}
      >
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onCancel} disabled={busy} aria-label="Close">
            <Close />
          </button>
        </div>
        {error && <div className="banner error" role="alert">{error}</div>}
        {children}
        <div className="modal-foot">
          <button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="btn primary" type="submit" disabled={busy || blocked} data-testid="save-copy-go">
            {busy ? "Copying…" : go}
          </button>
        </div>
      </form>
    </div>
  );
}

/** "Save as…": a copy of the whole project under a new name, which is then the one open. */
export function SaveAsDialog({ store, onDone, onCancel }: { store: ProjectStore; onDone: (root: string, left: number) => void; onCancel: () => void }) {
  const [location, setLocation] = useState(() => store.root.replace(/\/[^/]*$/, "") || "/");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useProjectName(location, cleanName(`${projectFolderName(store.data.title, "Untitled")} ${today()}`, `Copy ${today()}`));
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!(await field.check())) return setBusy(false);
      const copy = await store.saveAs(location, field.name);
      onDone(copy.root, copy.left);
    } catch (e) {
      // A folder typed by hand could not be looked into before now: a taken name is said at the field.
      if (await field.check()) setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <FormDialog title="Save as" go="Save as" busy={busy} blocked={!location || !!field.problem} error={error} onRun={() => void run()} onCancel={onCancel}>
      <p className="muted small-text">Copies the whole project: writing, notes, characters, research and pictures. You go on in the copy, and “{store.data.title}” stays as it is.</p>
      <NameField field={field} />
      <label className="field">
        <span>Save in</span>
        <div className="path-row">
          <input value={location} onChange={(e) => setLocation(e.target.value)} data-testid="save-as-location" />
          <button type="button" className="btn" onClick={() => void pickFolder("saveIn", "Choose where to save", location).then((p) => p && setLocation(p), (e) => setError((e as Error).message))}>
            Choose…
          </button>
        </div>
      </label>
    </FormDialog>
  );
}

/** "Save a copy…" of one scene or chapter, put right below it. */
export function SaveCopyDialog({ store, node, onClose }: { store: ProjectStore; node: BinderNode; onClose: () => void }) {
  const [name, setName] = useState(`${node.title} ${today()}`);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const problem = store.copyNameProblem(node.id, name);
  const run = async () => {
    setBusy(true);
    try {
      await store.saveCopy(node.id, name);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <FormDialog title="Save a copy" go="Save a copy" busy={busy} blocked={!!problem} error={error} onRun={() => void run()} onCancel={onClose}>
      <p className="muted small-text">The copy goes right below “{node.title}”.</p>
      <NameField label="Name of the copy" field={{ value: name, problem, set: setName }} />
    </FormDialog>
  );
}
