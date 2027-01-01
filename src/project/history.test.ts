import { describe, expect, it } from "vitest";
import { cloneData, emptyProject, type BinderNode, type ProjectFile } from "./model";
import { shouldMerge, topAffected, treeInfo, trashRootFor, type HistoryEntry } from "./history";

function projectWith(children: BinderNode[], base?: ProjectFile): ProjectFile {
  const data = base ? cloneData(base) : emptyProject("Test", "book", "", true);
  data.binder.find((n) => n.role === "manuscript")!.children = children;
  return data;
}

const doc = (id: string, title: string, file: string): BinderNode => ({ id, kind: "doc", title, file });
const folder = (id: string, title: string, file: string, children: BinderNode[]): BinderNode => ({ id, kind: "folder", title, file, children });

describe("binder paths", () => {
  it("lists each item with the path it occupies on disk", () => {
    const data = projectWith([folder("a", "Act One", "01-act-one", [doc("s1", "Scene 1", "01-scene-1.md")]), doc("s2", "Scene 2", "02-scene-2.md")]);
    expect(treeInfo(data).filter((n) => n.rel === "manuscript" || n.rel.startsWith("manuscript/")).map((n) => [n.rel, n.depth])).toEqual([
      ["manuscript", 0],
      ["manuscript/01-act-one", 1],
      ["manuscript/01-act-one/01-scene-1.md", 2],
      ["manuscript/02-scene-2.md", 1],
    ]);
  });
});

describe("which files an undo has to move", () => {
  it("treats a moved folder as one item, not every file inside it", () => {
    const before = projectWith([folder("a", "Act One", "01-act-one", [doc("s1", "Scene 1", "01-scene-1.md")])]);
    const after = projectWith([folder("a", "Act One", "02-act-one", [doc("s1", "Scene 1", "01-scene-1.md")])], before);
    const plan = topAffected(treeInfo(before), treeInfo(after));
    expect(plan.moved).toEqual(["a"]);
    expect(plan.removed).toEqual([]);
    expect(plan.added).toEqual([]);
  });

  it("finds deleted and added branches at their top", () => {
    const before = projectWith([folder("ch", "Chapter One", "01-chapter-one", [doc("s1", "Section 1", "01-section-1.md")])]);
    const after = projectWith([doc("s2", "Scene", "01-scene.md")], before);
    const plan = topAffected(treeInfo(before), treeInfo(after));
    expect(plan.removed).toEqual(["ch"]);
    expect(plan.added).toEqual(["s2"]);
  });

  it("notices a renamed file without touching its neighbours", () => {
    const before = projectWith([doc("a", "One", "01-one.md"), doc("b", "Two", "02-two.md")]);
    const after = projectWith([doc("a", "One", "03-one.md"), doc("b", "Two", "02-two.md")], before);
    expect(topAffected(treeInfo(before), treeInfo(after)).moved).toEqual(["a"]);
  });

  it("keeps the binder order when several siblings are renumbered", () => {
    const before = projectWith([doc("a", "One", "01-one.md"), doc("b", "Two", "02-two.md"), doc("c", "Three", "03-three.md")]);
    const after = projectWith([doc("b", "Two", "01-two.md"), doc("c", "Three", "02-three.md")], before);
    const plan = topAffected(treeInfo(before), treeInfo(after));
    expect(plan.removed).toEqual(["a"]);
    expect(plan.moved).toEqual(["b", "c"]);
  });
});

describe("trash lookups", () => {
  it("uses the closest folder that was trashed", () => {
    const trash = new Map([
      ["manuscript/02-chapter.md", "/p/.trash/1-02-chapter.md"],
      ["manuscript/03-act", "/p/.trash/2-03-act"],
    ]);
    expect(trashRootFor("manuscript/03-act/01-scene.md", trash)?.abs).toBe("/p/.trash/2-03-act");
    expect(trashRootFor("manuscript/02-chapter.md", trash)?.abs).toBe("/p/.trash/1-02-chapter.md");
    expect(trashRootFor("manuscript/04-other.md", trash)).toBeNull();
  });
});

describe("typing bursts", () => {
  const entry = (docId: string, field: "doc" | "notes", time: number): HistoryEntry => ({
    kind: "content",
    field,
    docId,
    label: "Type",
    before: {},
    after: {},
    time,
  });

  it("merges only the same part of the same document, soon enough", () => {
    expect(shouldMerge(entry("a", "doc", 1000), "a", "doc", 1500, 800)).toBe(true);
    expect(shouldMerge(entry("a", "doc", 1000), "b", "doc", 1500, 800)).toBe(false);
    expect(shouldMerge(entry("a", "doc", 1000), "a", "notes", 1500, 800)).toBe(false);
    expect(shouldMerge(entry("a", "doc", 1000), "a", "doc", 1900, 800)).toBe(false);
    expect(shouldMerge(null, "a", "doc", 1000, 800)).toBe(false);
  });
});
