// "Save as…" for a project, and "Save a copy…" for one scene or chapter.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createProject, ProjectStore } from "./store";
import { manuscriptOrder, parentOf } from "./model";
import { dirs, files, fsApi, resetFs } from "./fakeBackend";

vi.mock("../lib/backend", async () => await import("./fakeBackend"));

beforeEach(() => {
  resetFs();
  vi.restoreAllMocks();
  vi.stubGlobal("window", { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (id: unknown) => clearTimeout(id as number), setInterval: () => 0, clearInterval: () => {} });
});

const line = (text: string) => [{ type: "paragraph" as const, runs: [{ text }] }];
async function book() {
  const store = await ProjectStore.open(await createProject("/p", "Book", "book", "Sam"));
  const id = manuscriptOrder(store.data)[0].node.id;
  store.updateDoc(id, line("Old words."));
  store.updateNotes(id, "A note.");
  await store.flushAll();
  files.set("/p/Book/assets/cat.png", "PNG");
  files.set("/p/Book/.trash/old.md", "x");
  files.set("/p/Book/exports/Book.pdf", "x");
  return { store, id };
}
const inside = (root: string) => Object.fromEntries([...files].filter(([p]) => p.startsWith(root + "/")).map(([p, t]) => [p.slice(root.length), t]));

describe("save as", () => {
  it("copies everything but the trash and exports, with its own title and ID, words just typed included", async () => {
    const { store, id } = await book();
    store.updateDoc(id, line("Just typed."));
    const { root } = await store.saveAs("/p", "Book 2");
    expect(root).toBe("/p/Book 2");
    const [from, to] = [inside("/p/Book"), inside(root)];
    expect(Object.keys(from).filter((p) => !(p in to)).sort()).toEqual(["/.trash/old.md", "/exports/Book.pdf"]);
    for (const p of Object.keys(to)) if (p !== "/project.json") expect(to[p]).toBe(from[p]);
    expect(Object.values(to).some((t) => t.includes("Just typed."))).toBe(true);
    const [a, b] = [JSON.parse(from["/project.json"]), JSON.parse(to["/project.json"])];
    expect(b.title).toBe("Book 2");
    expect(b.id).not.toBe(a.id);
    expect({ ...b, title: a.title, id: a.id }).toEqual(a);
    expect(store.root).toBe("/p/Book");
  });

  it("keeps the two apart afterwards", async () => {
    const { store } = await book();
    const { root } = await store.saveAs("/p", "Book 2");
    const before = inside("/p/Book");
    const copy = await ProjectStore.open(root);
    copy.updateDoc(manuscriptOrder(copy.data)[0].node.id, line("Only in the copy."));
    await copy.flushAll();
    expect(inside("/p/Book")).toEqual(before);
    expect(Object.values(inside(root)).some((t) => t.includes("Only in the copy."))).toBe(true);
  });

  it("makes nothing when the name is taken or the newest words can't be saved", async () => {
    const { store, id } = await book();
    dirs.add("/p/Other");
    files.set("/p/Other/mine.md", "Mine");
    await expect(store.saveAs("/p", "other")).rejects.toThrow("Choose another name");
    expect(inside("/p/Other")).toEqual({ "/mine.md": "Mine" });
    store.updateDoc(id, line("Can't be saved."));
    vi.spyOn(fsApi, "write").mockRejectedValue(new Error("disk full"));
    await expect(store.saveAs("/p", "Book 3")).rejects.toThrow("could not be saved");
    expect(inside("/p/Book 3")).toEqual({});
  });
});

describe("save a copy of one chapter", () => {
  it("puts it right below, with its notes, and changing one leaves the other", async () => {
    const { store, id } = await book();
    await store.addDoc();
    store.updateDoc(id, line("Just typed."));
    const copy = await store.saveCopy(id, "Chapter 1 b");
    const titles = parentOf(store.data, id)!.children!.map((c) => c.title);
    expect(titles).toEqual(["Chapter 1", "Chapter 1 b", "Chapter 2"]);
    expect(files.get(store.pathOf(copy)!)).toBe("Just typed.\n");
    expect(store.node(copy)!.notes).not.toBe(store.node(id)!.notes);
    expect(files.get(store.notesPath(copy)!)).toBe("A note.");
    expect(store.selectedId).toBe(copy);
    store.updateDoc(copy, line("Different."));
    await store.flushAll();
    expect(files.get(store.pathOf(id)!)).toBe("Just typed.\n");
    expect(JSON.parse(files.get("/p/Book/project.json")!).binder.flatMap((r: { children: { title: string }[] }) => r.children.map((c) => c.title))).toContain("Chapter 1 b");
  });

  it("copies a chapter with all its sections, and can be undone", async () => {
    const { store, id } = await book();
    await store.addSection(id);
    const chapter = parentOf(store.data, id)!;
    const copy = store.node(await store.saveCopy(chapter.id, "Again"))!;
    expect(copy.children!.map((c) => c.title)).toEqual(["Section 1", "Section 2"]);
    expect(copy.children![0].id).not.toBe(id);
    expect(files.get(store.pathOf(copy.children![0].id)!)).toBe("Old words.\n");
    await store.undo();
    expect(store.node(copy.id)).toBeFalsy();
    expect(files.get(store.pathOf(id)!)).toBe("Old words.\n");
  });

  it("asks for another name when it is taken, and leaves nothing behind when it fails", async () => {
    const { store, id } = await book();
    await expect(store.saveCopy(id, " chapter 1 ")).rejects.toThrow("already");
    const before = JSON.stringify(store.data);
    const write = fsApi.write;
    vi.spyOn(fsApi, "write").mockImplementation(async (p, c, h, f) => {
      if (p.includes("/notes/")) throw new Error("disk full");
      return write(p, c, h, f);
    });
    await expect(store.saveCopy(id, "Chapter 1 b")).rejects.toThrow("disk full");
    expect(JSON.stringify(store.data)).toBe(before);
    expect([...files.keys()].filter((p) => p.includes("~new") && !p.includes(".trash"))).toEqual([]);
  });
});
