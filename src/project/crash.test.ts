// What happens to the writing when part of the app stops working.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseDoc, type Block } from "../formats/markdown";
import { createProject, ProjectStore } from "./store";
import { files, fsApi, resetFs } from "./fakeBackend";

vi.mock("../lib/backend", async () => await import("./fakeBackend"));

const blocks = (text: string) => parseDoc(text, "script").blocks;

async function openStore() {
  const root = await createProject("/projects", "Crash", "stage-play", "Sam Poe");
  const store = await ProjectStore.open(root);
  const scene = store.selectedId!;
  store.updateDoc(scene, blocks("The good text.\n"));
  await store.flushAll();
  return { store, scene, path: store.pathOf(scene)! };
}

beforeEach(() => {
  vi.restoreAllMocks();
  resetFs();
  vi.stubGlobal("window", {
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (id: unknown) => clearTimeout(id as number),
    setInterval: () => 0,
    clearInterval: () => {},
  });
});

describe("saving after a crash", () => {
  it("saves words typed just before it, and notes", async () => {
    const { store, scene, path } = await openStore();
    store.updateDoc(scene, blocks("The good text.\n\nAnd more.\n"));
    store.updateNotes(scene, "A note");
    expect(await store.saveAfterCrash()).toBe(true);
    expect(files.get(path)).toContain("And more.");
    expect(files.get(store.notesPath(scene)!)).toBe("A note");
  });

  it("never replaces a good file with an empty one", async () => {
    const { store, scene, path } = await openStore();
    const good = files.get(path);
    store.updateDoc(scene, []);
    expect(await store.saveAfterCrash()).toBe(true);
    await store.flushAll();
    expect(files.get(path)).toBe(good);
    expect(store.docState(scene)!.blocks.length).toBeGreaterThan(0);
  });

  it("never replaces a good file with a broken one, and keeps the words it can read", async () => {
    const { store, scene, path } = await openStore();
    const good = files.get(path);
    store.updateDoc(scene, blocks("The good text.\n\nTyped just now.\n"));
    store.docState(scene)!.blocks.push({ type: "direction" } as unknown as Block); // a line with no text in it at all
    expect(await store.saveAfterCrash()).toBe(false);
    await store.flushAll();
    expect(files.get(path)).toBe(good);
    const kept = [...files].find(([p]) => p.includes("/.trash/"));
    expect(kept?.[1]).toContain("Typed just now.");
  });

  it("does not say everything is saved when it is not", async () => {
    const { store, scene, path } = await openStore();
    store.updateDoc(scene, blocks("The good text.\n\nAnd more.\n"));
    vi.spyOn(fsApi, "write").mockRejectedValue(new Error("The disk is full"));
    expect(await store.saveAfterCrash()).toBe(false);
    vi.restoreAllMocks();
    // Nothing typed is given up: the next save has it.
    await store.flushAll();
    expect(files.get(path)).toContain("And more.");
    // Saved, but the file is gone from the disk since.
    files.delete(path);
    expect(await store.saveAfterCrash()).toBe(false);
  });
});
