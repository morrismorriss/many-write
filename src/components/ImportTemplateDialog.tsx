import { useEffect, useState } from "react";
import { pickFolder } from "../lib/backend";
import { TEMPLATES } from "../formats/templates";
import { defaultProjectsFolder } from "../project/store";
import { createFromTemplate, readTemplate, suggestedName, type TemplatePackage } from "../project/templates";
import { Close } from "./icons";
import { NameField, useProjectName } from "./NameField";

export function ImportTemplateDialog({
  path,
  projectsFolder,
  onDone,
  onCancel,
}: {
  path: string;
  projectsFolder?: string;
  onDone: (root: string) => void;
  onCancel: () => void;
}) {
  const [template, setTemplate] = useState<TemplatePackage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [location, setLocation] = useState("");
  const [busy, setBusy] = useState(false);
  const field = useProjectName(location, template ? suggestedName(template) : undefined);

  useEffect(() => {
    void defaultProjectsFolder(projectsFolder).then(setLocation);
    void readTemplate(path).then(setTemplate).catch((e) => setError((e as Error).message));
  }, [path, projectsFolder]);

  const run = async () => {
    if (!template || busy || !location) return;
    setBusy(true);
    setError(null);
    try {
      if (!(await field.check())) return setBusy(false);
      onDone(await createFromTemplate(location, template, field.name));
    } catch (e) {
      // A folder typed by hand could not be looked into before now: a taken name is said at the field.
      if (await field.check()) setError((e as Error).message);
      setBusy(false);
    }
  };

  // Esc cancels wherever the cursor is.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <form
        className="modal small"
        role="dialog"
        aria-label="Import template"
        data-testid="template-import-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <div className="modal-head">
          <h2>New from template</h2>
          <button type="button" className="icon-btn" onClick={onCancel} aria-label="Close">
            <Close />
          </button>
        </div>
        <p className="muted small-text"><code>{path}</code></p>
        {error && <div className="banner error" role="alert">{error}</div>}
        {!template && !error && <p className="muted">Reading the template…</p>}
        {template && (
          <>
            <p className="small-text">
              <strong>{template.name}</strong> · {TEMPLATES[template.type].name} · {template.documents.length} {template.documents.length === 1 ? "document" : "documents"}
            </p>
            <p className="muted small-text">A new project folder will be created. Existing folders are never replaced.</p>
            <NameField field={field} />
            <label className="field">
              <span>Save in</span>
              <div className="path-row">
                <input value={location} onChange={(e) => setLocation(e.target.value)} data-testid="template-location" />
                <button type="button" className="btn" onClick={() => void pickFolder("saveIn", "Choose where to save", location).then((p) => p && setLocation(p), (e) => setError((e as Error).message))}>
                  Choose…
                </button>
              </div>
            </label>
          </>
        )}
        <div className="modal-foot">
          <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
          <button className="btn primary" type="submit" disabled={!template || busy || !location || !!field.problem} data-testid="template-import-go">
            {busy ? "Importing…" : "Import template"}
          </button>
        </div>
      </form>
    </div>
  );
}
