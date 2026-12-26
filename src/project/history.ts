// Undo history: snapshots of the project and the documents an action touched.
// Session only: a project starts with an empty history, and it is cleared when
// files change on disk under us (see ProjectStore.clearHistory callers).

import type { Block, Note } from "../formats/markdown";
import type { ProjectFile } from "./model";

/** Keep enough steps for a long writing session without holding on to unbounded memory. */
export const HISTORY_LIMIT = 100;

/** A document as it was at the moment of a snapshot: parsed blocks and on-disk text. */
export interface DocSnapshot {
  blocks: Block[];
  notes?: Note[];
  text: string;
  hash: string | null;
}

export interface ProjectSnapshot {
  /** Binder, metadata, settings and sources. */
  data: ProjectFile;
  /** Only the documents whose content this snapshot needs (an action's own documents). */
  docs: Map<string, DocSnapshot>;
  /** Notes text for every notes file loaded when the snapshot was taken. */
  notes: Map<string, string>;
  selectedId: string | null;
  /** Relative paths whose files this state keeps in the project's .trash folder. */
  trash: Map<string, string>;
}

/** What a content step changes: a document's blocks, its notes definitions, or its notes file. */
export interface ContentState {
  blocks?: Block[];
  notes?: Note[];
  notesText?: string;
}

export type HistoryEntry =
  | {
      kind: "content";
      /** Which part of the document changed; a typing burst and a notes edit never merge. */
      field: "doc" | "notes";
      docId: string;
      label: string;
      before: ContentState;
      after: ContentState;
      time: number;
    }
  | { kind: "project"; label: string; before: ProjectSnapshot; after?: ProjectSnapshot; time: number };

/** A binder item with the path it occupies on disk, for diffing two snapshots. */
export interface TreeNodeInfo {
  id: string;
  parentId: string | null;
  depth: number;
  rel: string;
  kind: "doc" | "folder";
}

/** Every binder item with its relative path, in depth-first order. */
export function treeInfo(data: ProjectFile): TreeNodeInfo[] {
  const out: TreeNodeInfo[] = [];
  const walk = (nodes: ProjectFile["binder"], parentId: string | null, depth: number, prefix: string) => {
    for (const n of nodes) {
      const rel = prefix ? `${prefix}/${n.file}` : n.file;
      out.push({ id: n.id, parentId, depth, rel, kind: n.kind });
      if (n.children?.length) walk(n.children, n.id, depth + 1, rel);
    }
  };
  walk(data.binder, null, 0, "");
  return out;
}

function hasAffectedAncestor(node: TreeNodeInfo, byId: Map<string, TreeNodeInfo>, affected: Set<string>): boolean {
  let parentId = node.parentId;
  while (parentId) {
    if (affected.has(parentId)) return true;
    parentId = byId.get(parentId)?.parentId ?? null;
  }
  return false;
}

/**
 * The top-most binder items whose place on disk differs between two states.
 * Descendants of a moved, removed or added folder need no separate care: they
 * travel with it, and their own file names are checked while rebuilding.
 */
export function topAffected(before: TreeNodeInfo[], after: TreeNodeInfo[]) {
  const beforeById = new Map(before.map((n) => [n.id, n]));
  const afterById = new Map(after.map((n) => [n.id, n]));
  const affected = new Set<string>();
  const moved: string[] = [];
  const removed: string[] = [];
  const added: string[] = [];
  const depthOrder = (a: TreeNodeInfo, b: TreeNodeInfo) => a.depth - b.depth;

  for (const node of [...before].sort(depthOrder)) {
    const now = afterById.get(node.id);
    const top = !hasAffectedAncestor(node, beforeById, affected);
    if (!now) {
      if (top) removed.push(node.id);
      affected.add(node.id);
    } else if (now.rel !== node.rel) {
      if (top) moved.push(node.id);
      affected.add(node.id);
    }
  }

  const addedIds = new Set<string>();
  for (const node of [...after].sort(depthOrder)) {
    if (beforeById.has(node.id)) continue;
    if (!hasAffectedAncestor(node, afterById, addedIds)) added.push(node.id);
    addedIds.add(node.id);
  }

  return { moved, removed, added };
}

/** The longest .trash entry that covers `rel` (the item itself or a folder it was inside). */
export function trashRootFor(rel: string, trash: Map<string, string>): { rel: string; abs: string } | null {
  let best: { rel: string; abs: string } | null = null;
  for (const [trashRel, abs] of trash) {
    if (rel !== trashRel && !rel.startsWith(trashRel + "/")) continue;
    if (!best || trashRel.length > best.rel.length) best = { rel: trashRel, abs };
  }
  return best;
}

/** Two typing bursts merge only while the same part of the same document keeps changing. */
export function shouldMerge(entry: HistoryEntry | null, docId: string, field: "doc" | "notes", time: number, gapMs: number): boolean {
  return !!entry && entry.kind === "content" && entry.docId === docId && entry.field === field && time - entry.time <= gapMs;
}
