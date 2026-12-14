import { describe, expect, it } from "vitest";
import { isInside, relocate, type RecentProject } from "./store";

const r = (root: string): RecentProject => ({ root, title: root, template: "stage-play", openedAt: 0 });

describe("moving the projects folder", () => {
  it("knows what is inside a folder, without matching a sibling with the same prefix", () => {
    expect(isInside("/home/a/Many Write/Play", "/home/a/Many Write")).toBe(true);
    expect(isInside("/home/a/Many Write", "/home/a/Many Write/")).toBe(true);
    expect(isInside("/home/a/Many Writers/Play", "/home/a/Many Write")).toBe(false);
    expect(isInside("C:/Users/A/Many Write/Play", "c:/users/a/many write")).toBe(true);
  });

  it("points recent projects at their new place and leaves the rest alone", () => {
    const out = relocate(
      [r("/home/a/Many Write/Play"), r("/home/a/Many Write/Book/notes.md"), r("/home/a/Other/Essay"), r("/home/a/Many Writers/X")],
      "/home/a/Many Write",
      "/mnt/drive/Writing",
    );
    expect(out.map((x) => x.root)).toEqual(["/mnt/drive/Writing/Play", "/mnt/drive/Writing/Book/notes.md", "/home/a/Other/Essay", "/home/a/Many Writers/X"]);
  });

  it("moves a single project", () => {
    expect(relocate([r("/a/Play"), r("/a/Play 2")], "/a/Play", "/b/Play").map((x) => x.root)).toEqual(["/b/Play", "/a/Play 2"]);
  });
});
