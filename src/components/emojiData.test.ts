import { describe, expect, it } from "vitest";
import { EMOJI, EMOJI_GROUPS, searchEmoji } from "./emojiData";
import { recentEmoji } from "./EmojiPicker";

describe("emoji for the slash menu", () => {
  it("finds emoji by the words a writer would use", () => {
    expect(searchEmoji("heart").map((e) => e.c)).toContain("❤");
    expect(searchEmoji("coffee").map((e) => e.c)).toContain("☕");
    expect(searchEmoji("star").some((e) => e.c === "⭐")).toBe(true);
    expect(searchEmoji("pizza").map((e) => e.c)).toContain("🍕");
  });

  it("matches every word of a longer search", () => {
    expect(searchEmoji("yellow heart").map((e) => e.c)).toEqual(["💛"]);
  });

  it("shows every emoji when nothing is typed", () => {
    expect(searchEmoji("")).toHaveLength(EMOJI.length);
    expect(EMOJI.length).toBeGreaterThan(500);
  });

  it("has a searchable word and a listed group for each one", () => {
    for (const e of EMOJI) {
      expect(e.k.trim()).not.toBe("");
      expect(EMOJI_GROUPS).toContain(e.g);
      expect(e.c).not.toMatch(/\uFE0F/);
    }
  });

  it("starts with no recents when the browser has no storage", () => {
    expect(recentEmoji()).toEqual([]);
  });
});
