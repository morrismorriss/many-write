// An in-memory stand-in for the app's Rust backend, used by the store tests.

export const files = new Map<string, string>();
export const dirs = new Set<string>();
export const resetFs = () => {
  files.clear();
  dirs.clear();
};

const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return `${s.length}:${h}`;
};

function parentOf(path: string) {
  return path.slice(0, path.lastIndexOf("/")) || "/";
}

function ensureDir(path: string) {
  let p = path;
  while (p && p !== "/") {
    dirs.add(p);
    p = parentOf(p);
  }
}

function under(path: string) {
  return [...files.keys(), ...dirs].filter((p) => p === path || p.startsWith(path + "/"));
}

function movePath(from: string, to: string) {
  if (!files.has(from) && !dirs.has(from)) throw new BackendError(`${from} does not exist.`);
  if (files.has(to) || dirs.has(to)) throw new BackendError(`${to} already exists.`);
  ensureDir(parentOf(to));
  if (files.has(from)) {
    files.set(to, files.get(from)!);
    files.delete(from);
    return;
  }
  for (const p of under(from).sort()) {
    const next = to + p.slice(from.length);
    if (files.has(p)) {
      files.set(next, files.get(p)!);
      files.delete(p);
    } else {
      dirs.delete(p);
      dirs.add(next);
    }
  }
}

export class BackendError extends Error {
  get isConflict() {
    return this.message.startsWith("CONFLICT");
  }
}

export const fsApi = {
  read: async (path: string) => {
    const content = files.get(path);
    return content === undefined ? { exists: false, content: "", hash: null } : { exists: true, content, hash: hash(content) };
  },
  write: async (path: string, content: string, expectedHash: string | null, force = false) => {
    if (!force) {
      const current = files.has(path) ? hash(files.get(path)!) : null;
      if (current !== expectedHash) throw new BackendError(`CONFLICT: ${path} changed on disk since it was opened.`);
    }
    ensureDir(parentOf(path));
    files.set(path, content);
    return { hash: hash(content) };
  },
  hashes: async (paths: string[]) => paths.map((p) => (files.has(p) ? hash(files.get(p)!) : null)),
  exists: async (path: string) => files.has(path) || dirs.has(path),
  taken: async (path: string) => {
    const found = [...files.keys(), ...dirs].find((p) => p.toLowerCase() === path.toLowerCase());
    return found ? found.split("/").pop()! : null;
  },
  walk: async (root: string) => {
    const out: { path: string; isDir: boolean }[] = [];
    for (const p of [...files.keys(), ...dirs]) {
      if (!p.startsWith(root + "/")) continue;
      const rel = p.slice(root.length + 1);
      if (rel.split("/").some((s) => s.startsWith("."))) continue;
      out.push({ path: rel, isDir: dirs.has(p) });
    }
    return out;
  },
  mkdir: async (path: string) => {
    ensureDir(path);
    return null;
  },
  rename: async (from: string, to: string) => {
    movePath(from, to);
    return null;
  },
  move: async (from: string, to: string) => {
    movePath(from, to);
    return 1;
  },
  trash: async (path: string, root: string) => {
    ensureDir(`${root}/.trash`);
    let dest = `${root}/.trash/${Date.now()}-${path.split("/").pop()}`;
    let n = 2;
    while (files.has(dest) || dirs.has(dest)) dest = `${root}/.trash/${Date.now()}-${n++}-${path.split("/").pop()}`;
    movePath(path, dest);
    return dest;
  },
  copyProject: async (from: string, to: string, project: string) => {
    if (await fsApi.taken(to)) throw new BackendError(`There is already a “${to.split("/").pop()}” here. Choose another name.`);
    for (const p of under(from)) {
      const rel = p.slice(from.length);
      if (/^\/(\.trash|exports)(\/|$)/.test(rel)) continue;
      if (files.has(p)) files.set(to + rel, files.get(p)!);
      else ensureDir(to + rel);
    }
    files.set(`${to}/project.json`, project);
    return 0;
  },
  createProject: async (root: string, folders: string[], list: { path: string; content: string }[]) => {
    for (const d of folders) ensureDir(`${root}/${d}`);
    for (const f of list) {
      ensureDir(parentOf(`${root}/${f.path}`));
      files.set(`${root}/${f.path}`, f.content);
    }
    return null;
  },
};

/** Approvals are the Rust side's job, tested there. */
export const permit = async () => {};

export const configApi = {
  read: async () => ({ exists: false, content: "", hash: null }),
  write: async () => null,
  list: async () => [],
  remove: async () => null,
};

export const call = async () => null;
export const appPaths = async () => ({ home: "/home", documents: "/docs", config: "/config", sep: "/" });
export const join = (...parts: string[]) => parts.filter(Boolean).join("/").replace(/\/{2,}/g, "/");
export const normalize = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
export const isTauri = false;
