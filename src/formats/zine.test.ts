import { describe, expect, it } from "vitest";
import { parseDoc, serializeDoc, type Block } from "./markdown";
import { generateZineTypst, impose, newImageBlock, newTextBlock, paddedCount, readingOrder, zineCoverStarter, ZINE_LAYOUTS } from "./zine";

const roundTrip = (blocks: Block[]) => parseDoc(serializeDoc({ blocks, frontMatter: null }, "zine"), "zine").blocks;

describe("zine pages as markdown", () => {
  it("keeps every box, its place and its style", () => {
    const blocks: Block[] = [
      { type: "paragraph", runs: [{ text: "THE KITCHEN ISSUE\nno. 1", bold: true }], box: { x: 8, y: 14.5, w: 84, h: 34, size: 30, font: "serif", align: "center", rot: -4, color: "#e0245e", bg: "#ffd400" } },
      { type: "image", runs: [{ text: "a pot" }], src: "assets/my pot-1a2b3c.jpg", box: { x: 0, y: 50, w: 100, h: 50, fit: "contain" } },
      { type: "paragraph", runs: [{ text: "  indented\n\nafter a blank line" }], box: { x: 10, y: 10, w: 50, h: 20, size: 9, font: "typewriter", align: "right" } },
      { type: "paragraph", runs: [{ text: "big" }], box: { x: 1, y: 2, w: 3, h: 4, size: 60, font: "poster", align: "left" } },
    ];
    expect(roundTrip(blocks)).toEqual(blocks);
  });

  it("marks single words bold, italic or underlined", () => {
    const runs = [
      { text: "Soup is " },
      { text: "hot", bold: true },
      { text: " and " },
      { text: "very", italic: true, underline: true },
      { text: " good\nsecond " },
      { text: "line\nruns on", bold: true },
      { text: " (2 * 3)" },
    ];
    const md = serializeDoc({ blocks: [{ type: "paragraph", runs, box: { x: 0, y: 0, w: 50, h: 50, size: 12, font: "sans", align: "left" } }], frontMatter: null }, "zine");
    // Marks close at each line break, so each line reads on its own in a markdown viewer.
    expect(md.split("\n").slice(1, 4)).toEqual(["Soup is **hot** and *_very_* good", "second **line**", "**runs on** (2 \\* 3)"]);
    expect(roundTrip([{ type: "paragraph", runs, box: { x: 0, y: 0, w: 50, h: 50, size: 12, font: "sans", align: "left" } }])[0].runs).toEqual(runs);
  });

  it("reads an older page's whole-box bold and italic as marks on every word", () => {
    const [b] = parseDoc("<!-- zine text x=1 y=2 w=3 h=4 size=12 font=serif align=left bold italic -->\nOld *one*\n", "zine").blocks;
    expect(b.runs).toEqual([{ text: "Old one", bold: true, italic: true }]);
    expect(b.box).toEqual({ x: 1, y: 2, w: 3, h: 4, size: 12, font: "serif", align: "left" });
  });

  it("reads like a markdown page: comments, then the words and pictures", () => {
    const md = serializeDoc({ blocks: [newTextBlock("Hello"), { ...newImageBlock("assets/a.png", 0.77), box: { x: 0, y: 0, w: 10, h: 10, fit: "cover" } }], frontMatter: null }, "zine");
    expect(md).toContain("<!-- zine text x=15 y=29 w=70 h=22 size=12 font=serif align=left -->\nHello\n\n");
    expect(md).toContain("<!-- zine image x=0 y=0 w=10 h=10 fit=cover -->\n![](assets/a.png)\n");
  });

  it("keeps text that looks like a box header as text", () => {
    const blocks: Block[] = [{ type: "paragraph", runs: [{ text: "<!-- zine text x=1 -->\nstill text" }], box: { x: 1, y: 2, w: 3, h: 4, size: 12, font: "serif", align: "left" } }];
    expect(roundTrip(blocks)).toEqual(blocks);
  });

  it("turns text written outside the app into a text box", () => {
    const blocks = parseDoc("Just some words\nby hand.\n", "zine").blocks;
    expect(blocks).toHaveLength(1);
    expect(blocks[0].runs[0].text).toBe("Just some words\nby hand.");
    expect(blocks[0].box).toMatchObject({ x: 10, y: 10, w: 80, h: 80 });
  });

  it("ignores attributes it does not understand and bad colours", () => {
    const [b] = parseDoc("<!-- zine text x=5 y=6 w=7 h=8 color=red shimmer=yes font=comic -->\nHi\n", "zine").blocks;
    expect(b.box).toEqual({ x: 5, y: 6, w: 7, h: 8, size: 12, font: "serif", align: "left" });
  });

  it("starts a cover with the title and author", () => {
    const blocks = parseDoc(zineCoverStarter("Hot Soup", "Ana"), "zine").blocks;
    expect(blocks.map((b) => b.runs[0].text)).toEqual(["Hot Soup", "Ana"]);
    expect(blocks[0].runs[0].bold).toBe(true);
  });
});

/** Every printed position, as reading-order page numbers counted from 1 (0 = blank). */
function layoutOf(id: keyof typeof ZINE_LAYOUTS, pages: number) {
  return impose(ZINE_LAYOUTS[id], pages).map((s) => s.slots.map((x) => x.page + 1));
}

describe("imposition", () => {
  it("pads with blank pages before the back cover", () => {
    expect(paddedCount(ZINE_LAYOUTS.quarter, 5)).toBe(8);
    expect(paddedCount(ZINE_LAYOUTS.quarter, 9)).toBe(16);
    expect(paddedCount(ZINE_LAYOUTS.half, 6)).toBe(8);
    expect(readingOrder(ZINE_LAYOUTS.half, 6)).toEqual([0, 1, 2, 3, 4, -1, -1, 5]);
  });

  it("folds one sheet in half: back cover beside front cover, 2 and 3 inside", () => {
    expect(layoutOf("half", 4)).toEqual([
      [4, 1],
      [2, 3],
    ]);
  });

  it("nests the sheets of a folded booklet", () => {
    expect(layoutOf("half", 8)).toEqual([
      [8, 1],
      [2, 7],
      [6, 3],
      [4, 5],
    ]);
  });

  it("cuts one sheet into two halves that nest, top half outside", () => {
    // Top half: the outer folio (8|1 and 2|7); bottom half: the inner one (6|3 and 4|5).
    expect(layoutOf("quarter", 8)).toEqual([
      [8, 1, 6, 3],
      [2, 7, 4, 5],
    ]);
  });

  it("puts the top halves of every sheet outside the bottom halves", () => {
    const sides = layoutOf("quarter", 16);
    // Folios outermost first: sheet 1 top, sheet 2 top, sheet 1 bottom, sheet 2 bottom.
    expect(sides).toEqual([
      [16, 1, 12, 5],
      [2, 15, 6, 11],
      [14, 3, 10, 7],
      [4, 13, 8, 9],
    ]);
  });

  it("prints every page exactly once", () => {
    for (const id of ["quarter", "half", "mini"] as const) {
      for (const n of [1, 3, 8, 13, 24]) {
        const seen = layoutOf(id, n)
          .flat()
          .filter((p) => p > 0)
          .sort((a, b) => a - b);
        const expected = Array.from({ length: id === "mini" ? Math.min(n, 8) : n }, (_, i) => i + 1);
        if (id !== "mini" || n <= 8) expect(seen, `${id} with ${n} pages`).toEqual(expected);
      }
    }
  });

  it("lays out the one-sheet mini zine with the top row upside down", () => {
    const [side] = impose(ZINE_LAYOUTS.mini, 8);
    expect(side.slots.map((s) => s.page + 1)).toEqual([5, 4, 3, 2, 6, 7, 8, 1]);
    expect(side.slots.map((s) => s.flip)).toEqual([true, true, true, true, false, false, false, false]);
  });
});

describe("typesetting", () => {
  const pages = [
    { id: "a", title: "Front cover", blocks: [newTextBlock('Say "hi" #nope $x$')] },
    { id: "b", title: "Back cover", blocks: [{ ...newImageBlock("assets/p.png", 0.77), box: { x: 0, y: 0, w: 100, h: 100, fit: "cover" as const, rot: 10 } }] },
  ];

  it("typesets marks on single words, and the box's font", () => {
    const { source } = generateZineTypst("Zine", "quarter", [{ id: "a", title: "", blocks: [{ type: "paragraph", runs: [{ text: "a " }, { text: "b", bold: true, underline: true }, { text: "\nc", italic: true }], box: { x: 0, y: 0, w: 50, h: 50, size: 12, font: "marker", align: "left" } }] }], { sheets: false });
    expect(source).toContain('font: "Permanent Marker"');
    expect(source).toContain('[#"a "#strong[#underline[#"b"]]#linebreak()#emph[#"c"]]');
  });

  it("keeps typed text out of Typst code", () => {
    const { source } = generateZineTypst("Zine", "quarter", pages, { sheets: true });
    expect(source).toContain('#"Say \\"hi\\" #nope $x$"');
  });

  it("prints sheets at letter size and pages at the zine's size", () => {
    expect(generateZineTypst("Zine", "quarter", pages, { sheets: true }).source).toContain("#set page(width: 8.5in, height: 11in");
    expect(generateZineTypst("Zine", "half", pages, { sheets: true }).source).toContain("#set page(width: 11in, height: 8.5in");
    const p = generateZineTypst("Zine", "quarter", pages, { sheets: false });
    expect(p.source).toContain("#set page(width: 4.25in, height: 5.5in");
    expect(p.elements.map((e) => e.id)).toEqual(["a#-1", "b#-1"]);
  });

  it("places pictures, rotated, from the project folder", () => {
    const { source } = generateZineTypst("Zine", "quarter", pages, { sheets: false });
    expect(source).toContain('rotate(10deg, reflow: false, box(width: 4.25in, height: 5.5in, clip: true, image("/assets/p.png"');
  });
});
