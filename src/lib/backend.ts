// The single bridge to the Rust core. In the desktop app this goes through a
// Tauri command; in a browser (development, tests) it goes to the dev server.
// Both run the same `manywrite_core::Core::call`.

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export class BackendError extends Error {
  get isConflict() {
    return this.message.startsWith("CONFLICT");
  }
}

async function invokeHost<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw new BackendError(String(e));
  }
}

export async function call<T = unknown>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  if (isTauri) return invokeHost<T>("mw_call", { cmd, args });
  // The header proves the request comes from this page (the dev server refuses others).
  const res = await fetch(`/api/${cmd}`, { method: "POST", headers: { "X-Many-Write": "1" }, body: JSON.stringify(args) });
  const json = await res.json();
  if (!json.ok) throw new BackendError(json.error);
  return json.value as T;
}

export interface ReadResult {
  exists: boolean;
  content: string;
  hash: string | null;
}

export const fsApi = {
  read: (path: string) => call<ReadResult>("fs.read", { path }),
  write: (path: string, content: string, expectedHash: string | null, force = false) =>
    call<{ hash: string }>("fs.write", { path, content, expectedHash, force }),
  hashes: (paths: string[]) => call<(string | null)[]>("fs.hashes", { paths }),
  exists: (path: string) => call<boolean>("fs.exists", { path }),
  /** What already has this name, even if only the capitals differ, or null if it is free. */
  taken: (path: string) => call<string | null>("fs.taken", { path }),
  walk: (path: string) => call<{ path: string; isDir: boolean }[]>("fs.walk", { path }),
  mkdir: (path: string) => call<null>("fs.mkdir", { path }),
  rename: (from: string, to: string) => call<null>("fs.rename", { from, to }),
  /** Move a file or whole folder, even to another drive. Into an existing folder, its contents are moved (never overwriting). */
  move: (from: string, to: string) => call<number>("fs.move", { from, to }),
  trash: (path: string, root: string) => call<string>("fs.trash", { path, root }),
  /** Copy a project folder to a new one (without .trash and exports), with `project` as its project.json. Gives how many links were left out. */
  copyProject: (from: string, to: string, project: string) => call<number>("fs.copyProject", { from, to, project }),
  createProject: (root: string, directories: string[], files: { path: string; content: string }[]) =>
    call<null>("template.createProject", { root, directories, files }),
};

export const configApi = {
  read: (name: string) => call<ReadResult>("config.read", { name }),
  write: (name: string, content: string) => call<null>("config.write", { name, content }),
  list: (dir: string) => call<string[]>("config.list", { dir }),
  remove: (name: string) => call<null>("config.delete", { name }),
};

export interface AppPaths {
  home: string;
  documents: string;
  config: string;
  sep: string;
}

let pathsCache: AppPaths | null = null;
export async function appPaths(): Promise<AppPaths> {
  if (!pathsCache) {
    pathsCache = await call<AppPaths>("app.paths");
    pathsCache.documents = normalize(pathsCache.documents);
    pathsCache.config = normalize(pathsCache.config);
  }
  return pathsCache;
}

/** Paths use "/" everywhere in the UI; Windows accepts them too. */
export function normalize(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+$/, "");
}

export function join(...parts: string[]): string {
  return normalize(parts.filter(Boolean).join("/").replace(/\/{2,}/g, "/"));
}

// Many Write only uses files and folders the writer chose. The Rust side opens the
// dialogs, remembers what was chosen and checks every path; this side can only ask.

/** What a folder is picked for. Rust decides from this what is approved, and for how long. */
export type FolderUse = "project" | "projectsFolder" | "saveIn" | "moveTo" | "exportFolder";

async function pick(use: string, title: string, hint: string, defaultPath = "", extensions: string[] = []): Promise<string | null> {
  if (isTauri) {
    const r = await invokeHost<string | null>("mw_pick", { pick: use, title, defaultPath, extensions });
    return r ? normalize(r) : null;
  }
  const typed = window.prompt(`${title}\n(${hint})`, defaultPath);
  return typed ? normalize(await call<string>("host.pick", { pick: use, path: typed })) : null;
}

export const pickFolder = (use: FolderUse, title: string, defaultPath?: string) =>
  pick(use, title, "Type a folder path on this computer.", defaultPath);

export const pickSavePath = (title: string, defaultPath: string, ext: string) =>
  pick("export", title, "Type where to save the file.", defaultPath, [ext]);

/**
 * Make sure a path that no dialog gave (typed, or from the recent list) may be
 * used. If it is not approved yet, the system asks the writer.
 */
export async function permit(ask: "open" | "create" | "projectsFolder", path: string): Promise<void> {
  const ok = isTauri ? await invokeHost<boolean>("mw_ask", { ask, path }) : await call<boolean>("host.ask", { ask, path });
  if (!ok) throw new BackendError(`Many Write was not allowed to use ${path}. Try again and choose Allow, or pick another folder.`);
}

/** An import or a batch of exports is over: the files picked for it can no longer be used. */
export async function pickDone(): Promise<void> {
  await (isTauri ? invokeHost("mw_done", {}) : call("host.done")).catch(() => {});
}

/** Ask for an image file. Desktop: a native dialog (returns its path). Browser: a file input (returns its data). */
export async function pickImage(): Promise<{ name: string; path?: string; data?: string } | null> {
  if (isTauri) {
    const r = await pick("picture", "Add an image", "", "", ["png", "jpg", "jpeg", "gif", "webp", "svg"]);
    return r ? { name: r.split("/").pop() ?? "image.png", path: r } : null;
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/gif,image/webp,image/svg+xml";
    input.dataset.testid = "image-input";
    input.style.display = "none";
    input.onchange = () => {
      const f = input.files?.[0];
      input.remove();
      if (!f) return resolve(null);
      const reader = new FileReader();
      reader.onload = () => resolve({ name: f.name, data: String(reader.result) });
      reader.readAsDataURL(f);
    };
    document.body.appendChild(input);
    input.click();
  });
}

const imageCache = new Map<string, Promise<string>>();
const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" };

/** A data: URL for an image in a project, for showing it in the editor. */
export function imageUrl(absPath: string): Promise<string> {
  let p = imageCache.get(absPath);
  if (!p) {
    const ext = absPath.split(".").pop()?.toLowerCase() ?? "png";
    p = call<string>("fs.readBase64", { path: absPath }).then((b64) => `data:${MIME[ext] ?? "image/png"};base64,${b64}`);
    p.catch(() => imageCache.delete(absPath));
    imageCache.set(absPath, p);
  }
  return p;
}

/** Ask for a file: a document to open and edit, or a file to import (read only, until `pickDone`). */
export const pickFile = (use: "document" | "import", title: string, extensions: string[], defaultPath?: string) =>
  pick(use, title, "Type the path of a file on this computer.", defaultPath, extensions);

/** Open a web address in the system's browser. Only http(s) addresses are opened. */
export async function openUrl(url: string): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return;
  if (isTauri) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("open_url", { url });
    } catch {
      /* not critical */
    }
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

let windowSeq = 0;

/**
 * Open a project (or a single document) in a new window, so several can be
 * open side by side. With no path, the new window starts on the welcome screen.
 */
export async function openWindow(project?: string): Promise<void> {
  const url = project ? `index.html?project=${encodeURIComponent(project)}` : "index.html?window=1";
  if (isTauri) {
    const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
    const label = `w${Date.now().toString(36)}${++windowSeq}`;
    const w = new WebviewWindow(label, { url, title: "Many Write", width: 1360, height: 780, minWidth: 900, minHeight: 540, dragDropEnabled: false });
    await new Promise<void>((resolve, reject) => {
      void w.once("tauri://created", () => resolve());
      void w.once("tauri://error", (e) => reject(new Error(String(e.payload))));
    });
    return;
  }
  window.open(`${window.location.pathname}${url.replace(/^index\.html/, "")}`, "_blank");
}
