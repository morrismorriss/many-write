// The undo engine against an in-memory filesystem: the same ProjectStore code
// that runs in the app, without needing the Rust dev server.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseDoc, serializeDoc } from "../formats/markdown";
import type { TemplateId } from "../formats/templates";
import { createProject, ProjectStore, readRecent } from "./store";
import { files, resetFs } from "./fakeBackend";

vi.mock("../lib/backend", async () => await import("./fakeBackend"));

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

async function openStore(template: TemplateId = "stage-play") {
  const root = await createProject("/projects", `Undo ${template}`, template, "");
  const store = await ProjectStore.open(root);
  return { store, root };
}

function docId(store: ProjectStore, title: string) {
  let found: string | null = null;
  const walk = (nodes: { id: string; title?: string; kind?: string; children?: unknown[] }[]) => {
    for (const n of nodes) {
      if (n.title === title && n.kind === "doc") found = n.id;
      if (n.children) walk(n.children as typeof nodes);
    }
  };
  walk(store.data.binder as never);
  return found!;
}

const blocksOf = (text: string, mode: "script" | "prose" = "script") => parseDoc(text, mode).blocks;
const textOf = (store: ProjectStore, id: string) => serializeDoc({ blocks: store.docState(id)!.blocks, frontMatter: null }, store.templateFor(id).mode);

beforeEach(() => {
  resetFs();
  vi.stubGlobal("window", {
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (id: unknown) => clearTimeout(id as number),
    setInterval: () => 0,
    clearInterval: () => {},
  });
});

it("undoing the first footnote in a document removes its text too", async () => {
  const { store } = await openStore("essay");
  const id = store.selectedId!;
  store.addNote(id, "n1", [{ text: "See p. 4." }]);
  await store.undo();
  expect(store.docState(id)!.notes).toBeUndefined();
  await store.redo();
  expect(store.docState(id)!.notes).toEqual([{ id: "n1", runs: [{ text: "See p. 4." }] }]);
});

describe("typing", () => {
  it("undoes and redoes the open typing burst", async () => {
    const { store, root } = await openStore();
    const scene = docId(store, "Scene 1");
    const path = store.pathOf(scene)!;
    const before = files.get(path);
    store.updateDoc(scene, blocksOf("Hello there."));
    await store.flushAll();
    expect(files.get(path)).toContain("Hello there.");
    await store.undo();
    expect(textOf(store, scene)).not.toContain("Hello there.");
    await store.flushAll();
    expect(files.get(path)).toBe(before);
    await store.redo();
    expect(textOf(store, scene)).toContain("Hello there.");
    await store.flushAll();
    expect(files.get(path)).toContain("Hello there.");
    expect(root).toContain("Undo stage-play");
    await store.close();
  });

  it("returns to the earlier state when a later action is undone first", async () => {
    const { store } = await openStore();
    const scene = docId(store, "Scene 1");
    store.updateDoc(scene, blocksOf("First."));
    await store.rename(scene, "Opening scene");
    await store.undo();
    expect(store.node(scene)!.title).toBe("Scene 1");
    expect(textOf(store, scene)).toContain("First.");
    await store.undo();
    expect(textOf(store, scene)).not.toContain("First.");
    await store.close();
  });
});

describe("binder actions", () => {
  it("brings a deleted chapter back, with its text and file", async () => {
    const { store } = await openStore("book");
    const ms = store.data.binder.find((n) => n.role === "manuscript")!;
    const chapter = await store.addDoc(ms.id);
    store.updateDoc(chapter, blocksOf("Chapter two text.", "prose"));
    await store.flushAll();
    const path = store.pathOf(chapter)!;
    expect(files.get(path)).toContain("Chapter two text.");
    await store.remove(chapter);
    expect(store.node(chapter)).toBeFalsy();
    expect(files.has(path)).toBe(false);
    await store.undo();
    expect(store.node(chapter)).toBeTruthy();
    expect(store.pathOf(chapter)).toBe(path);
    expect(files.get(path)).toContain("Chapter two text.");
    expect(store.selectedId).toBe(chapter);
    await store.redo();
    expect(store.node(chapter)).toBeFalsy();
    expect(files.has(path)).toBe(false);
    await store.undo();
    expect(files.get(path)).toContain("Chapter two text.");
    await store.close();
  });

  it("undoes adding a chapter and redo puts its file back", async () => {
    const { store } = await openStore("book");
    const ms = store.data.binder.find((n) => n.role === "manuscript")!;
    const chapter = await store.addDoc(ms.id);
    const path = store.pathOf(chapter)!;
    expect(files.has(path)).toBe(true);
    await store.undo();
    expect(store.node(chapter)).toBeFalsy();
    expect(files.has(path)).toBe(false);
    await store.redo();
    expect(store.node(chapter)).toBeTruthy();
    expect(files.has(path)).toBe(true);
    await store.close();
  });

  it("restores a rename and the file name", async () => {
    const { store } = await openStore("book");
    const chapter = docId(store, "Chapter 1");
    const oldPath = store.pathOf(chapter)!;
    await store.rename(chapter, "A new title");
    const newPath = store.pathOf(chapter)!;
    expect(newPath).not.toBe(oldPath);
    expect(files.has(newPath)).toBe(true);
    await store.undo();
    expect(store.node(chapter)!.title).toBe("Chapter 1");
    expect(store.pathOf(chapter)).toBe(oldPath);
    expect(files.has(oldPath)).toBe(true);
    await store.close();
  });

  it("puts a chapter back where it was after a move", async () => {
    const { store } = await openStore("book");
    const ms = store.data.binder.find((n) => n.role === "manuscript")!;
    const chapter = docId(store, "Chapter 1");
    const oldPath = store.pathOf(chapter)!;
    const part = await store.addFolder(ms.id);
    await store.move(chapter, part, "inside");
    const movedPath = store.pathOf(chapter)!;
    expect(movedPath).not.toBe(oldPath);
    expect(files.has(movedPath)).toBe(true);
    await store.undo();
    expect(store.pathOf(chapter)).toBe(oldPath);
    expect(files.has(oldPath)).toBe(true);
    await store.redo();
    expect(store.pathOf(chapter)).toBe(movedPath);
    expect(files.has(movedPath)).toBe(true);
    await store.close();
  });

  it("restores the project details", async () => {
    const { store } = await openStore();
    await store.updateMeta({ title: "Another title", author: "Someone" });
    await store.undo();
    expect(store.data.title).toBe("Undo stage-play");
    expect(store.data.author).toBe("");
    await store.redo();
    expect(store.data.title).toBe("Another title");
    await store.close();
  });

  it("undoes a chapter split into sections, then redoes it", async () => {
    const { store } = await openStore("book");
    const chapter = docId(store, "Chapter 1");
    const path = store.pathOf(chapter)!;
    await store.addSection(chapter);
    const ms = store.data.binder.find((n) => n.role === "manuscript")!;
    expect(ms.children![0].kind).toBe("folder");
    expect(store.node(chapter)!.title).toBe("Section 1");
    await store.undo();
    expect(store.node(chapter)!.title).toBe("Chapter 1");
    expect(store.pathOf(chapter)).toBe(path);
    expect(files.has(path)).toBe(true);
    expect(store.data.binder.find((n) => n.role === "manuscript")!.children![0].kind).toBe("doc");
    await store.redo();
    expect(store.node(chapter)!.title).toBe("Section 1");
    await store.close();
  });

  it("undoes notes typing", async () => {
    const { store } = await openStore();
    const scene = docId(store, "Scene 1");
    store.updateNotes(scene, "A note about this scene.");
    await tick();
    expect(store.notes.get(scene)!.text).toContain("A note");
    await store.undo();
    expect(store.notes.get(scene)!.text).toBe("");
    await store.redo();
    expect(store.notes.get(scene)!.text).toContain("A note");
    await store.close();
  });

  it("treats several replacements as one step", async () => {
    const { store } = await openStore();
    const ms = store.data.binder.find((n) => n.role === "manuscript")!;
    const scene = docId(store, "Scene 1");
    const other = await store.addDoc(ms.id);
    store.updateDoc(scene, blocksOf("one fish"));
    store.updateDoc(other, blocksOf("one fish"));
    await tick();
    await store.groupHistory("Replace all", { docs: [scene, other] }, () => {
      store.replaceBlocks(scene, blocksOf("two fish"));
      store.replaceBlocks(other, blocksOf("two fish"));
    });
    expect(textOf(store, scene)).toContain("two fish");
    await store.undo();
    expect(textOf(store, scene)).toContain("one fish");
    expect(textOf(store, other)).toContain("one fish");
    await store.close();
  });
});

describe("history limits", () => {
  it("stops remembering after 100 actions", async () => {
    const { store } = await openStore();
    for (let i = 0; i < 101; i++) {
      await store.updateMeta({ subtitle: `Subtitle ${i}` });
      await tick();
    }
    let steps = 0;
    while (store.canUndo && steps < 200) {
      await store.undo();
      steps++;
    }
    expect(steps).toBe(100);
    await store.close();
  });
});

describe("opening", () => {
  it("keeps the recent list untouched by the in-memory backend", async () => {
    expect(await readRecent()).toEqual([]);
  });
});
