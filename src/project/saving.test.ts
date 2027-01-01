// Saving against an in-memory disk: what happens to words typed while the app
// is in the middle of reading or writing a file.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseDoc } from "../formats/markdown";
import { createFromImport } from "./importers";
import { createProject, ProjectStore } from "./store";
import { files, fsApi, resetFs } from "./fakeBackend";

vi.mock("../lib/backend", async () => await import("./fakeBackend"));

const blocks = (text: string) => parseDoc(text, "script").blocks;

async function openStore() {
  const root = await createProject("/projects", "Saving", "stage-play", "");
  const store = await ProjectStore.open(root);
  return { store, root, scene: store.selectedId! };
}

/** Run `fn` once, just before the next call of a disk function finishes. */
function during(name: "write" | "read" | "hashes", match: (path: string) => boolean, fn: () => void) {
  const real = fsApi[name] as (...a: unknown[]) => Promise<unknown>;
  let done = false;
  vi.spyOn(fsApi, name).mockImplementation((async (...a: unknown[]) => {
    const result = await real(...a);
    if (!done && match(String(a[0]))) {
      done = true;
      fn();
    }
    return result;
  }) as never);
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

describe("typing while a save or a check is under way", () => {
  it("keeps notes typed while the notes file is being written", async () => {
    const { store, scene } = await openStore();
    store.updateNotes(scene, "one");
    during("write", (p) => p.includes("/notes/"), () => store.updateNotes(scene, "one two"));
    await store.flushNotes(scene);
    expect(store.notes.get(scene)!.text).toBe("one two");
    await store.flushNotes(scene);
    expect(files.get(store.notesPath(scene)!)).toBe("one two");
  });

  it("keeps notes typed while an outside change to them is being read", async () => {
    const { store, scene } = await openStore();
    store.updateNotes(scene, "one");
    await store.flushNotes(scene);
    files.set(store.notesPath(scene)!, "outside");
    during("read", (p) => p.includes("/notes/"), () => store.updateNotes(scene, "one two"));
    await store.poll();
    expect(store.notes.get(scene)!.text).toBe("one two");
    await store.flushNotes(scene);
    expect(files.get(store.notesPath(scene)!)).toBe("one two");
    expect([...files].some(([p, t]) => p.includes("/.trash/") && t === "outside")).toBe(true);
  });

  it("saves words typed while an outside edit is being settled", async () => {
    const { store, scene } = await openStore();
    const path = store.pathOf(scene)!;
    store.updateDoc(scene, blocks("Mine."));
    files.set(path, "Theirs.\n");
    await store.flushDoc(scene);
    expect(store.conflict).not.toBeNull();
    during("write", (p) => p === path, () => store.updateDoc(scene, blocks("Mine and more.")));
    await store.resolveConflict("mine");
    await store.flushDoc(scene);
    expect(files.get(path)).toBe("Mine and more.\n");
  });

  it("keeps unsaved typing when project.json changes on disk", async () => {
    const { store, root, scene } = await openStore();
    store.updateDoc(scene, blocks("Not saved yet."));
    files.set(`${root}/project.json`, files.get(`${root}/project.json`)!.replace('"author": ""', '"author": "Sam"'));
    await store.poll();
    expect(store.data.author).toBe("Sam");
    await store.flushAll();
    expect(files.get(store.pathOf(scene)!)).toBe("Not saved yet.\n");
  });

  it("puts unsaved typing in .trash when its item is gone from project.json", async () => {
    const { store, root, scene } = await openStore();
    store.updateDoc(scene, blocks("Not saved yet."));
    const data = JSON.parse(files.get(`${root}/project.json`)!);
    data.binder.find((n: { role: string }) => n.role === "manuscript").children = [];
    files.set(`${root}/project.json`, JSON.stringify(data));
    await store.poll();
    expect([...files].some(([p, t]) => p.includes("/.trash/") && t === "Not saved yet.\n")).toBe(true);
  });
});

it("says so when notes cannot be saved, and still counts them as unsaved", async () => {
  const { store, scene } = await openStore();
  store.updateNotes(scene, "one");
  await store.setGoals({}); // let project.json settle
  vi.spyOn(fsApi, "write").mockRejectedValue(new Error("disk full"));
  await store.flushNotes(scene).catch(() => {});
  expect(store.toasts.some((t) => t.text.includes("disk full"))).toBe(true);
  expect(store.isDirty()).toBe(true);
});

it("keeps a copy of a goals or production file it cannot read", async () => {
  const { store, root } = await openStore();
  await store.close();
  files.set(`${root}/goals.json`, '{"daily": 500, <<<<');
  files.set(`${root}/production.json`, "{ broken");
  await ProjectStore.open(root);
  const kept = [...files].filter(([p]) => p.includes("/.trash/")).map(([, t]) => t);
  expect(kept).toContain('{"daily": 500, <<<<');
  expect(kept).toContain("{ broken");
});

it("saves the day's word count when the project closes", async () => {
  const { store, root, scene } = await openStore();
  store.updateDoc(scene, blocks("Four words right here."));
  await store.close();
  const days = Object.values(JSON.parse(files.get(`${root}/goals.json`) ?? '{"days":{}}').days) as { last: number }[];
  expect(days[0]?.last).toBe(4);
});

it("never imports over files that are already in a folder", async () => {
  files.set("/projects/My Novel/README.md", "my own readme");
  const plan = { title: "My Novel", template: "book" as const, manuscript: [{ kind: "doc" as const, title: "One", blocks: [] }], research: [], summary: "" };
  await expect(createFromImport("/projects", plan, "book", "")).rejects.toThrow(/already/);
  expect(files.get("/projects/My Novel/README.md")).toBe("my own readme");
});

it("keeps a project called “..” inside the projects folder", async () => {
  expect(await createProject("/projects/Many Write", "..", "stage-play", "")).toBe("/projects/Many Write/Untitled");
});

describe("typing while the project closes", () => {
  it("saves words typed during the last save", async () => {
    const { store, scene } = await openStore();
    const path = store.pathOf(scene)!;
    store.updateDoc(scene, blocks("One."));
    during("write", (p) => p === path, () => store.updateDoc(scene, blocks("One. Two.")));
    await store.close();
    expect(files.get(path)).toBe("One. Two.\n");
  });

  it("saves notes typed during the last save", async () => {
    const { store, scene } = await openStore();
    store.updateNotes(scene, "one");
    during("write", (p) => p.includes("/notes/"), () => store.updateNotes(scene, "one two"));
    await store.close();
    expect(files.get(store.notesPath(scene)!)).toBe("one two");
  });

  it("still closes when nothing can be saved", async () => {
    const { store, scene } = await openStore();
    store.updateDoc(scene, blocks("One."));
    store.updateNotes(scene, "one");
    vi.spyOn(fsApi, "write").mockRejectedValue(new Error("disk full"));
    await store.close();
    expect(store.isDirty()).toBe(true);
  });
});
