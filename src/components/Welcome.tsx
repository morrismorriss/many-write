import { useEffect, useState } from "react";
import { fsApi, join, normalize, permit, pickFolder } from "../lib/backend";
import { ESSAY_STYLES, TEMPLATE_ORDER, TEMPLATES, type EssayStyle, type TemplateId } from "../formats/templates";
import { ZINE_LAYOUT_ORDER, ZINE_LAYOUTS, type ZineLayout } from "../formats/zine";
import { createProject, defaultProjectsFolder, forgetRecent, isInside, readRecent, relocateRecent, type RecentProject } from "../project/store";
import { Close, FolderMove } from "./icons";

interface Props {
  onOpen: (root: string) => void;
  error: string | null;
  /** Open straight onto the new-project form (File > New project). */
  startNew?: boolean;
  onOpenDocument: () => void;
  onImport: () => void;
  onImportTemplate: () => void;
  /** The folder chosen for new projects (unset: Documents/Many Write). */
  projectsFolder?: string;
  onProjectsFolder: (folder: string) => void;
}

const baseName = (p: string) => normalize(p).split("/").pop() || p;

export function Welcome({ onOpen, error, startNew, onOpenDocument, onImport, onImportTemplate, projectsFolder, onProjectsFolder }: Props) {
  const [recent, setRecent] = useState<RecentProject[]>([]);
  const [creating, setCreating] = useState(!!startNew);
  const [template, setTemplate] = useState<TemplateId>("stage-play");
  const [essayStyle, setEssayStyle] = useState<EssayStyle>("mla");
  const [zineLayoutId, setZineLayoutId] = useState<ZineLayout>("quarter");
  /** A stage play project holding several plays (a trilogy…), each with its own title page and front matter. */
  const [collection, setCollection] = useState(false);
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [location, setLocation] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** The projects folder in use, and a new one waiting for "move or just switch?". */
  const [folder, setFolder] = useState("");
  const [pending, setPending] = useState<{ to: string; count: number } | null>(null);

  useEffect(() => {
    void readRecent().then(setRecent);
  }, []);
  useEffect(() => {
    void defaultProjectsFolder(projectsFolder).then((f) => {
      setFolder(f);
      setLocation(f);
    });
  }, [projectsFolder]);

  /** A dialog's choice, or null if it was cancelled or could not be used. */
  const chosen = (choice: Promise<string | null>) =>
    choice.catch((e) => {
      setErr((e as Error).message);
      return null;
    });

  /** Choose a new projects folder; if the current one has projects in it, ask whether to move them. */
  const changeFolder = async () => {
    setErr(null);
    setNotice(null);
    const to = await chosen(pickFolder("projectsFolder", "Choose the folder for your projects", folder));
    if (!to || normalize(to) === normalize(folder)) return;
    if (isInside(to, folder)) {
      setErr(`${to} is inside ${folder}. Choose a folder outside it.`);
      return;
    }
    const entries = (await fsApi.walk(folder).catch(() => [])).filter((e) => !e.path.includes("/"));
    if (entries.length === 0) {
      onProjectsFolder(to);
      setNotice(`New projects will be saved in ${to}.`);
      return;
    }
    setPending({ to, count: entries.length });
  };

  /** Move the whole projects folder (everything in it) to the new place, and keep Recent pointing at it. */
  const moveFolder = async () => {
    if (!pending) return;
    setBusy(true);
    setErr(null);
    try {
      const moved = await fsApi.move(folder, pending.to);
      await relocateRecent(folder, pending.to);
      setRecent(await readRecent());
      onProjectsFolder(pending.to);
      setNotice(`Moved ${moved} ${moved === 1 ? "item" : "items"} from ${folder} to ${pending.to}. New projects will be saved there too.`);
      setPending(null);
    } catch (e) {
      // A move that stopped partway: keep Recent pointing at whatever did move.
      await relocateRecent(folder, pending.to).catch(() => {});
      setRecent(await readRecent());
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /** Move one project's folder (or a single document) somewhere else. */
  const moveProject = async (r: RecentProject) => {
    setErr(null);
    setNotice(null);
    const parent = normalize(r.root).replace(/\/[^/]*$/, "");
    const dest = await chosen(pickFolder("moveTo", `Move “${r.title}” to…`, parent));
    if (!dest) return;
    const to = join(dest, baseName(r.root));
    if (normalize(to) === normalize(r.root)) return;
    setBusy(true);
    try {
      if (await fsApi.exists(to)) throw new Error(`${to} already exists. Nothing was moved.`);
      await fsApi.move(r.root, to);
      await relocateRecent(r.root, to);
      setRecent(await readRecent());
      setNotice(`Moved “${r.title}” to ${dest}.`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    setBusy(true);
    setErr(null);
    try {
      const root = await createProject(location, title.trim() || "Untitled", template, author.trim(), { essayStyle, collection: template === "stage-play" && collection, zineLayout: zineLayoutId });
      onOpen(root);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const chooseLocation = async () => {
    const p = await chosen(pickFolder("saveIn", "Choose where to save", location));
    if (p) setLocation(p);
  };

  /** Use the "Save in" folder for every new project. A typed folder needs the writer's approval first. */
  const makeDefault = async () => {
    setErr(null);
    try {
      const to = normalize(location);
      await permit("projectsFolder", to);
      onProjectsFolder(to);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const open = async () => {
    const p = await chosen(pickFolder("project", "Open a project folder", location));
    if (p) onOpen(p);
  };

  return (
    <div className="welcome">
      <div className="welcome-inner">
        <h1 className="wordmark">Many Write</h1>
        <p className="tagline">Plays, screenplays, essays, books, articles, poems and zines. Plain files on your computer.</p>
        {(error || err) && <div className="banner error">{error || err}</div>}
        {notice && !err && <div className="banner info" data-testid="welcome-notice">{notice}</div>}
        {!creating ? (
          <>
            <div className="welcome-actions">
              <button className="btn primary" onClick={() => setCreating(true)} data-testid="new-project">
                New project
              </button>
              <button className="btn" onClick={() => void open()} data-testid="open-project">
                Open project…
              </button>
              <button className="btn" onClick={onOpenDocument} data-testid="open-document">
                Open document…
              </button>
              <button className="btn" onClick={onImport} data-testid="import">
                Import…
              </button>
              <button className="btn" onClick={onImportTemplate} data-testid="import-template">
                New from template…
              </button>
            </div>
            <div className="projects-folder" data-testid="projects-folder">
              <span className="recent-title">Projects folder</span>
              <div className="projects-folder-row">
                <code className="projects-folder-path" title={folder}>{folder}</code>
                <button className="btn" disabled={busy} onClick={() => void changeFolder()} data-testid="change-projects-folder">
                  Change…
                </button>
              </div>
              {pending && (
                <div className="folder-choice" data-testid="folder-choice">
                  <p>
                    <strong>{folder}</strong> has {pending.count} {pending.count === 1 ? "item" : "items"} in it. Move everything to <strong>{pending.to}</strong>?
                  </p>
                  <p className="muted small-text">Nothing is overwritten: if something with the same name is already there, nothing moves. Close any of these projects open in other windows first.</p>
                  <div className="welcome-actions">
                    <button className="btn primary" disabled={busy} onClick={() => void moveFolder()} data-testid="move-folder">
                      {busy ? "Moving…" : "Move folder"}
                    </button>
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() => {
                        onProjectsFolder(pending.to);
                        setNotice(`New projects will be saved in ${pending.to}. Existing projects stay where they are.`);
                        setPending(null);
                      }}
                      data-testid="switch-folder-only"
                    >
                      Only use it for new projects
                    </button>
                    <button className="btn ghost" disabled={busy} onClick={() => setPending(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
            {recent.length > 0 && (
              <div className="recent">
                <div className="recent-title">Recent</div>
                {recent.map((r) => (
                  <div key={r.root} className="recent-row">
                    <button className="recent-open" onClick={() => onOpen(r.root)}>
                      <span className="recent-name">{r.title}</span>
                      <span className="recent-meta">
                        {r.single ? "Document" : (TEMPLATES[r.template]?.name ?? "")} · {r.root}
                      </span>
                    </button>
                    <button className="row-action" title="Move to another folder…" disabled={busy} onClick={() => void moveProject(r)} data-testid="move-project">
                      <FolderMove />
                    </button>
                    <button
                      className="row-action"
                      title="Remove from list"
                      onClick={() => void forgetRecent(r.root).then(() => readRecent().then(setRecent))}
                    >
                      <Close />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="new-project">
            <div className="template-grid">
              {TEMPLATE_ORDER.flatMap((id) => {
                const card = (
                  <button
                    key={id}
                    className={template === id && !(id === "stage-play" && collection) ? "template-card on" : "template-card"}
                    onClick={() => {
                      setTemplate(id);
                      setCollection(false);
                    }}
                    data-testid={`tmpl-${id}`}
                  >
                    <span className="template-name">{TEMPLATES[id].name}</span>
                    <span className="template-desc">{TEMPLATES[id].description}</span>
                  </button>
                );
                if (id !== "stage-play") return [card];
                // A collection of plays is a stage play project with a folder per play.
                return [
                  card,
                  <button
                    key="play-collection"
                    className={template === "stage-play" && collection ? "template-card on" : "template-card"}
                    onClick={() => {
                      setTemplate("stage-play");
                      setCollection(true);
                    }}
                    data-testid="tmpl-play-collection"
                  >
                    <span className="template-name">Play collection</span>
                    <span className="template-desc">Several plays in one book, like a trilogy: each with its own title page, front matter and acts. Import a Final Draft file into each.</span>
                  </button>,
                ];
              })}
            </div>
            {template === "essay" && (
              <div className="field" data-testid="essay-style">
                <span>Style</span>
                <div className="style-cards">
                  {ESSAY_STYLES.map((s) => (
                    <button key={s.id} className={essayStyle === s.id ? "style-card on" : "style-card"} onClick={() => setEssayStyle(s.id)} data-testid={`style-${s.id}`} aria-pressed={essayStyle === s.id}>
                      <span className="template-name">{s.name}</span>
                      <span className="template-desc">{s.description}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {template === "zine" && (
              <div className="field" data-testid="zine-layout">
                <span>Printing and folding</span>
                <div className="style-cards">
                  {ZINE_LAYOUT_ORDER.map((id) => (
                    <button key={id} className={zineLayoutId === id ? "style-card on" : "style-card"} onClick={() => setZineLayoutId(id)} data-testid={`new-zine-${id}`} aria-pressed={zineLayoutId === id}>
                      <span className="template-name">{ZINE_LAYOUTS[id].name}</span>
                      <span className="template-desc">{ZINE_LAYOUTS[id].description}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <label className="field">
              <span>Title</span>
              <input autoFocus value={title} placeholder={template === "essay" ? "My Essay" : template === "zine" ? "My Zine" : "My Play"} onChange={(e) => setTitle(e.target.value)} data-testid="new-title" />
            </label>
            <label className="field">
              <span>Author</span>
              <input value={author} onChange={(e) => setAuthor(e.target.value)} />
            </label>
            <label className="field">
              <span>Save in</span>
              <div className="path-row">
                <input value={location} onChange={(e) => setLocation(e.target.value)} data-testid="new-location" />
                <button className="btn" onClick={() => void chooseLocation()}>
                  Choose…
                </button>
              </div>
            </label>
            {location && normalize(location) !== normalize(folder) && (
              <button className="link-button small-text" onClick={() => void makeDefault()} data-testid="make-default-folder">
                Always save new projects here
              </button>
            )}
            <p className="muted small-text">
              Creates <code>{join(location, (title.trim() || "Untitled").replace(/[\\/:*?"<>|]+/g, "-"))}</code> with one markdown file per{" "}
              {TEMPLATES[template].docNoun.toLowerCase()}
              {template === "stage-play" && collection && <>, and three plays to start with (add more with the masks button above the manuscript)</>}
              {template === "essay" && <>, and a {ESSAY_STYLES.find((s) => s.id === essayStyle)!.sources} page in the back matter</>}
              {template === "zine" && <>: {ZINE_LAYOUTS[zineLayoutId].multiple} pages to start, from front cover to back cover</>}.
            </p>
            <div className="welcome-actions">
              <button className="btn ghost" onClick={() => setCreating(false)}>
                Back
              </button>
              <button className="btn primary" disabled={busy || !location} onClick={() => void create()} data-testid="create-project">
                Create project
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
