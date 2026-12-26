import { describe, expect, it } from "vitest";
import { blocksFor, padZinePages, zinePagesFromPdf, type PdfPagePicture } from "./importers";
import { DEFAULT_TEXT_SIZE, ZINE_LAYOUTS } from "../formats/zine";
import { serializeDoc } from "../formats/markdown";

const picture = (page: number, width: number, height: number): PdfPagePicture => ({ page, width, height, svg: `<svg data-page="${page}"/>` });

describe("a PDF as zine pages", () => {
  it("places each page as a picture that fills a zine page of the same shape", () => {
    const { pages, assets } = zinePagesFromPdf([picture(1, 612, 792)], ZINE_LAYOUTS.quarter);
    expect(assets).toHaveLength(1);
    expect(assets[0].text).toBe('<svg data-page="1"/>');
    expect(assets[0].name).toMatch(/^pdf-page-1-[0-9a-f]{6}\.svg$/);
    const block = pages[0].blocks![0];
    expect(block.type).toBe("image");
    expect(block.src).toBe(`assets/${assets[0].name}`);
    expect(block.box).toEqual({ x: 0, y: 0, w: 100, h: 100, fit: "cover" });
  });

  it("fits a page of another shape whole, so nothing is cropped", () => {
    const { pages } = zinePagesFromPdf([picture(1, 595, 842)], ZINE_LAYOUTS.quarter);
    expect(pages[0].blocks![0].box!.fit).toBe("contain");
  });

  it("fills the rest of the sheet with blank pages", () => {
    const { pages, assets } = zinePagesFromPdf([picture(1, 612, 792), picture(2, 612, 792), picture(3, 612, 792)], ZINE_LAYOUTS.quarter);
    expect(assets).toHaveLength(3);
    expect(pages).toHaveLength(ZINE_LAYOUTS.quarter.multiple);
    expect(pages.slice(0, 3).every((p) => p.blocks!.length === 1)).toBe(true);
    expect(pages.slice(3).every((p) => p.blocks!.length === 0)).toBe(true);
  });

  it("rounds up to whole sheets and numbers the pages in order", () => {
    const pictures = Array.from({ length: 5 }, (_, i) => picture(i + 1, 612, 792));
    const { pages } = zinePagesFromPdf(pictures, ZINE_LAYOUTS.half);
    expect(pages).toHaveLength(8);
    expect(pages.map((p) => p.title)).toEqual(["Page 1", "Page 2", "Page 3", "Page 4", "Page 5", "Page 6", "Page 7", "Page 8"]);
  });

  it("writes a page the zine editor reads back", () => {
    const { pages, assets } = zinePagesFromPdf([picture(1, 612, 792)], ZINE_LAYOUTS.quarter);
    const md = serializeDoc({ blocks: pages[0].blocks!, frontMatter: null }, "zine");
    expect(md).toContain("<!-- zine image x=0 y=0 w=100 h=100 fit=cover -->");
    expect(md).toContain(`![](assets/${assets[0].name})`);
  });
});

describe("words imported into a zine", () => {
  it("puts the words of a Word file into one box, ready to arrange", () => {
    const blocks = [
      { type: "heading" as const, runs: [{ text: "Beginnings" }] },
      { type: "paragraph" as const, runs: [{ text: "It was " }, { text: "late", italic: true }, { text: "." }] },
    ];
    const out = blocksFor(blocks, "zine");
    expect(out).toHaveLength(1);
    expect(out[0].runs.map((r) => r.text).join("")).toBe("Beginnings\n\nIt was late.");
    expect(out[0].runs.some((r) => r.text === "late" && r.italic)).toBe(true);
    expect(out[0].box).toEqual({ x: 8, y: 8, w: 84, h: 84, size: DEFAULT_TEXT_SIZE, font: "serif", align: "left" });
  });

  it("keeps boxes a page already has", () => {
    const boxed = [
      { type: "image" as const, runs: [], src: "assets/page.svg", box: { x: 0, y: 0, w: 100, h: 100, fit: "cover" as const } },
      { type: "paragraph" as const, runs: [{ text: "over the picture" }], box: { x: 10, y: 70, w: 80, h: 20 } },
    ];
    expect(blocksFor(boxed, "zine")).toEqual(boxed);
  });

  it("adds blank pages so the sheet is full", () => {
    const one = [{ kind: "doc" as const, title: "Essay", blocks: [] }];
    expect(padZinePages(one, ZINE_LAYOUTS.quarter)).toHaveLength(8);
    expect(padZinePages(one, ZINE_LAYOUTS.half)).toHaveLength(4);
    expect(padZinePages(one, ZINE_LAYOUTS.half).map((p) => p.title)).toEqual(["Essay", "Page 2", "Page 3", "Page 4"]);
    // A full sheet is left as it is.
    const eight = Array.from({ length: 8 }, (_, i) => ({ kind: "doc" as const, title: `Page ${i + 1}`, blocks: [] }));
    expect(padZinePages(eight, ZINE_LAYOUTS.quarter)).toHaveLength(8);
  });
});
