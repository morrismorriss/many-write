// Zines: pages where text and pictures sit wherever the writer drags them,
// printed on letter paper in an order that cuts and folds into a booklet.
//
// Each page is a markdown file. Every box on the page is an HTML comment that
// says where it sits (as a percentage of the page, so a box keeps its place if
// the zine changes size), followed by its text or picture:
//
//   <!-- zine text x=10 y=8 w=80 h=20 size=28 font=serif align=center -->
//   THE **KITCHEN** _ISSUE_
//
//   <!-- zine image x=0 y=35 w=100 h=65 fit=cover -->
//   ![](assets/kitchen-3f2a1c.jpg)
//
// The comments are hidden in Obsidian and any markdown viewer, so a page still
// reads as its words and pictures. Boxes later in the file sit on top.

// markdown.ts imports this file to read and write zine pages; the inline
// helpers it lends back are only called at run time, so the cycle is harmless.
import type { Block, ParsedDoc, Run } from "./markdown";
import { parseInline, serializeRuns } from "./markdown";

const blockText = (b: Block) => b.runs.map((r) => r.text).join("");

/** How the zine is printed and folded. */
export type ZineLayout = "quarter" | "half" | "mini";

export interface ZineLayoutInfo {
  id: ZineLayout;
  name: string;
  /** One line for the picker. */
  description: string;
  /** Size of one zine page, in inches. */
  page: { w: number; h: number };
  /** Size of the printed sheet, in inches (letter, portrait or landscape). */
  sheet: { w: number; h: number };
  /** Pages are added in multiples of this (blank pages fill the rest). */
  multiple: number;
  /** Printed on both sides of the paper. */
  duplex: boolean;
  /** How to print, cut and fold it, step by step. */
  steps: string[];
}

export const ZINE_LAYOUTS: Record<ZineLayout, ZineLayoutInfo> = {
  quarter: {
    id: "quarter",
    name: "Cut in half",
    description: "4¼ × 5½ inch pages. Each letter sheet makes 8 pages: print both sides, cut the stack in half, fold.",
    page: { w: 4.25, h: 5.5 },
    sheet: { w: 8.5, h: 11 },
    multiple: 8,
    duplex: true,
    steps: [
      "Print on letter paper, both sides, flipping on the long edge. Print at actual size (100%), not “fit to page”.",
      "Keep the sheets in the order they came out, first sheet on top, face up.",
      "Cut the whole stack in half across the middle, where the marks at the edges are.",
      "Put the pile of top halves on top of the pile of bottom halves.",
      "Fold the stack in half down the middle, cover outward, and staple on the fold.",
    ],
  },
  half: {
    id: "half",
    name: "Fold only",
    description: "5½ × 8½ inch pages. Each letter sheet makes 4 pages: print both sides, stack, fold. No cutting.",
    page: { w: 5.5, h: 8.5 },
    sheet: { w: 11, h: 8.5 },
    multiple: 4,
    duplex: true,
    steps: [
      "Print on letter paper, both sides, flipping on the short edge. Print at actual size (100%).",
      "Keep the sheets in the order they came out, first sheet on top, face up.",
      "Fold the stack in half down the middle, cover outward, and staple on the fold.",
    ],
  },
  mini: {
    id: "mini",
    name: "One-sheet mini zine",
    description: "8 tiny pages from one sheet, printed on one side: a single cut in the middle and a few folds. No stapler.",
    page: { w: 2.75, h: 4.25 },
    sheet: { w: 11, h: 8.5 },
    multiple: 8,
    duplex: false,
    steps: [
      "Print one side of a letter sheet, landscape, at actual size (100%).",
      "Fold it in half the long way and open it. Fold it in half the short way, then in half again, and open it: the creases make 8 panels.",
      "Fold it in half the short way. From the folded edge, cut along the middle crease, one panel long (to the × marks).",
      "Open it, fold it in half the long way, and push the two ends toward the middle so the slit opens into a diamond.",
      "Flatten it into a booklet with the front cover on the outside, and crease the spine.",
    ],
  },
};

export const ZINE_LAYOUT_ORDER: ZineLayout[] = ["quarter", "half", "mini"];

export function zineLayout(id: string | undefined): ZineLayoutInfo {
  return id && Object.hasOwn(ZINE_LAYOUTS, id) ? ZINE_LAYOUTS[id as ZineLayout] : ZINE_LAYOUTS.quarter;
}

/** The fonts a zine can use. All are bundled with the typesetter, so the page on screen matches the print. */
/** `styles: false`: the font has one style only, so bold and italic print as regular (on screen too). */
export const ZINE_FONTS = {
  serif: { label: "Libertinus Serif", typst: "Libertinus Serif", cssFamily: "MW Zine Serif", css: "'MW Zine Serif', 'MW Symbols', 'MW Emoji', 'Literata', Georgia, serif", styles: true },
  typewriter: { label: "Courier Prime", typst: "Courier Prime", cssFamily: "MW Zine Typewriter", css: "'MW Zine Typewriter', 'MW Symbols', 'MW Emoji', 'Courier Prime', 'Courier New', monospace", styles: true },
  sans: { label: "Work Sans", typst: "Work Sans", cssFamily: "MW Zine Sans", css: "'MW Zine Sans', 'MW Symbols', 'MW Emoji', 'Inter', sans-serif", styles: true },
  display: { label: "Playfair Display", typst: "Playfair Display", cssFamily: "MW Zine Display", css: "'MW Zine Display', 'MW Symbols', 'MW Emoji', Georgia, serif", styles: true },
  poster: { label: "Bebas Neue", typst: "Bebas Neue", cssFamily: "MW Zine Poster", css: "'MW Zine Poster', 'MW Symbols', 'MW Emoji', Impact, sans-serif", styles: false },
  marker: { label: "Permanent Marker", typst: "Permanent Marker", cssFamily: "MW Zine Marker", css: "'MW Zine Marker', 'MW Symbols', 'MW Emoji', cursive", styles: false },
  worn: { label: "Special Elite", typst: "Special Elite", cssFamily: "MW Zine Worn", css: "'MW Zine Worn', 'MW Symbols', 'MW Emoji', 'Courier Prime', monospace", styles: false },
} as const;
export type ZineFont = keyof typeof ZINE_FONTS;

/** Lines in a text box sit this many ems apart, on screen and in print. */
export const ZINE_LINE_HEIGHT = 1.2;

/** Where a box sits on its page. Positions and sizes are percentages of the page. */
export interface ZineBox {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Degrees clockwise. */
  rot?: number;
  /** Text boxes: size in points. */
  size?: number;
  font?: ZineFont;
  align?: "left" | "center" | "right";
  /** Text colour, "#rrggbb". */
  color?: string;
  /** Fill behind the text, "#rrggbb". */
  bg?: string;
  /** Pictures: crop to fill the box, or fit inside it. */
  fit?: "cover" | "contain";
}

export const DEFAULT_TEXT_SIZE = 12;

/** A new text box: centred on the page, a third of its height. */
export function newTextBlock(text = "", at?: { x: number; y: number }): Block {
  const w = 70;
  const h = 22;
  return {
    type: "paragraph",
    runs: text ? [{ text }] : [],
    box: { x: clamp((at?.x ?? 50) - w / 2, 0, 100 - w), y: clamp((at?.y ?? 40) - h / 2, 0, 100 - h), w, h, size: DEFAULT_TEXT_SIZE, font: "serif", align: "left" },
  };
}

/** A new picture box. `aspect` is the picture's width / height, so it is not squashed. */
export function newImageBlock(src: string, pageAspect: number, aspect = 1, at?: { x: number; y: number }): Block {
  const w = 60;
  // Width and height are percentages of different lengths: convert through the page's shape.
  const h = Math.min(90, (w / aspect) * pageAspect);
  return {
    type: "image",
    runs: [],
    src,
    box: { x: clamp((at?.x ?? 50) - w / 2, 0, 100 - w), y: clamp((at?.y ?? 50) - h / 2, 0, 100 - h), w, h, fit: "cover" },
  };
}

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}

/** Round to a tenth of a percent: precise enough for print, short enough to read. */
export function round(n: number): number {
  return Math.round(n * 10) / 10;
}

/** A new zine's front cover: its title, big, with the author under it. */
export function zineCoverStarter(title: string, author: string): string {
  const blocks: Block[] = [
    { type: "paragraph", runs: [{ text: title.trim() || "Untitled", bold: true }], box: { x: 8, y: 14, w: 84, h: 34, size: 30, font: "serif", align: "center" } },
  ];
  if (author.trim()) blocks.push({ type: "paragraph", runs: [{ text: author.trim() }], box: { x: 15, y: 78, w: 70, h: 8, size: 11, font: "typewriter", align: "center" } });
  return serializeZine({ blocks, frontMatter: null });
}

// ------------------------------------------------------------- file format

const HEADER_RE = /^<!--\s*zine\s+(text|image)\b(.*?)-->\s*$/;
const IMAGE_RE = /^!\[([^\]]*)\]\((.*)\)$/;
const COLOR_RE = /^#[0-9a-f]{6}$/i;

function num(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function parseAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([a-z]+)(?:=("[^"]*"|\S+))?/gi)) {
    out[m[1].toLowerCase()] = m[2] === undefined ? "true" : m[2].replace(/^"|"$/g, "");
  }
  return out;
}

function boxFrom(kind: "text" | "image", a: Record<string, string>): ZineBox {
  const box: ZineBox = {
    x: clamp(num(a.x, 10), -100, 200),
    y: clamp(num(a.y, 10), -100, 200),
    w: clamp(num(a.w, 80), 1, 300),
    h: clamp(num(a.h, 20), 1, 300),
  };
  const rot = num(a.rot, 0);
  if (rot) box.rot = clamp(rot, -360, 360);
  if (kind === "image") {
    box.fit = a.fit === "contain" ? "contain" : "cover";
    return box;
  }
  box.size = clamp(num(a.size, DEFAULT_TEXT_SIZE), 4, 200);
  box.font = a.font && Object.hasOwn(ZINE_FONTS, a.font) ? (a.font as ZineFont) : "serif";
  box.align = a.align === "center" || a.align === "right" ? a.align : "left";
  if (a.color && COLOR_RE.test(a.color)) box.color = a.color.toLowerCase();
  if (a.bg && COLOR_RE.test(a.bg)) box.bg = a.bg.toLowerCase();
  return box;
}

/** Lines that would be read as a box header are written with a backslash in front. */
const escapeLine = (l: string) => (/^\\*<!--\s*zine\b/.test(l) ? "\\" + l : l);
const unescapeLine = (l: string) => (/^\\+<!--\s*zine\b/.test(l) ? l.slice(1) : l);

function trimBlankLines(lines: string[]): string[] {
  let a = 0;
  let b = lines.length;
  while (a < b && !lines[a].trim()) a++;
  while (b > a && !lines[b - 1].trim()) b--;
  return lines.slice(a, b);
}

function safeDecode(s: string): string {
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
}

function safeEncode(s: string): string {
  try {
    return encodeURI(s);
  } catch {
    return s;
  }
}

/**
 * A text box's words, with `**bold**`, `*italic*` and `_underline_` marks.
 * Each line is read on its own, so a mark never runs on past a line break.
 */
export function parseZineText(text: string): Run[] {
  const runs: Run[] = [];
  text.split("\n").forEach((line, i) => {
    if (i) runs.push({ text: "\n" });
    runs.push(...parseInline(line));
  });
  // A line break between two runs with the same marks takes them, so a bold
  // phrase over two lines stays one run.
  const same = (a?: Run, b?: Run) => !!a && !!b && !!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.underline === !!b.underline;
  runs.forEach((r, i) => {
    if (r.text === "\n" && same(runs[i - 1], runs[i + 1])) Object.assign(r, { ...runs[i - 1], text: "\n" });
  });
  return mergeRuns(runs);
}

/** The marks are closed at every line break, so each line reads well in any markdown viewer. */
export function serializeZineText(runs: Run[]): string {
  return splitLines(runs)
    .map((line) => serializeRuns(line))
    .join("\n");
}

/** Runs cut at line breaks: one list per line, without the breaks. */
export function splitLines(runs: Run[]): Run[][] {
  const lines: Run[][] = [[]];
  for (const r of runs) {
    if (r.note) continue;
    r.text.split("\n").forEach((piece, k) => {
      if (k) lines.push([]);
      if (piece) lines[lines.length - 1].push({ ...r, text: piece });
    });
  }
  return lines;
}

/** Neighbouring runs with the same marks become one; empty runs go. */
export function mergeRuns(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const run: Run = { text: r.text };
    if (r.bold) run.bold = true;
    if (r.italic) run.italic = true;
    if (r.underline) run.underline = true;
    const last = out[out.length - 1];
    if (last && !!last.bold === !!run.bold && !!last.italic === !!run.italic && !!last.underline === !!run.underline) last.text += run.text;
    else out.push(run);
  }
  return out;
}

export function parseZine(frontMatter: string | null, body: string): ParsedDoc {
  const blocks: Block[] = [];
  const lines = body.split("\n");
  let kind: "text" | "image" | null = null;
  let attrs: Record<string, string> = {};
  let buf: string[] = [];
  const flush = () => {
    const content = trimBlankLines(buf).map(unescapeLine);
    buf = [];
    if (kind === null) {
      // Text written before the first box (by hand, or in another app): a text box of its own.
      if (content.length) blocks.push({ type: "paragraph", runs: parseZineText(content.join("\n")), box: boxFrom("text", { x: "10", y: "10", w: "80", h: "80" }) });
      return;
    }
    const joined = content.join("\n");
    const img = kind === "image" ? joined.trim().match(IMAGE_RE) : null;
    if (img) {
      blocks.push({ type: "image", runs: img[1] ? [{ text: img[1] }] : [], src: safeDecode(img[2].trim()), box: boxFrom("image", attrs) });
    } else {
      // Older pages said `bold` or `italic` on the whole box: that is now a mark on all its words.
      let runs = parseZineText(joined);
      if (attrs.bold || attrs.italic) runs = mergeRuns(runs.map((r) => ({ ...r, ...(attrs.bold ? { bold: true } : {}), ...(attrs.italic ? { italic: true } : {}) })));
      blocks.push({ type: "paragraph", runs, box: boxFrom("text", attrs) });
    }
  };
  for (const line of lines) {
    const m = line.match(HEADER_RE);
    if (m) {
      flush();
      kind = m[1] as "text" | "image";
      attrs = parseAttrs(m[2]);
      continue;
    }
    buf.push(line);
  }
  flush();
  return { blocks, frontMatter };
}

function attrsOf(b: Block): string {
  const box = b.box ?? { x: 10, y: 10, w: 80, h: 20 };
  const parts = [`x=${round(box.x)}`, `y=${round(box.y)}`, `w=${round(box.w)}`, `h=${round(box.h)}`];
  if (box.rot) parts.push(`rot=${round(box.rot)}`);
  if (b.type === "image") {
    parts.push(`fit=${box.fit === "contain" ? "contain" : "cover"}`);
    return parts.join(" ");
  }
  parts.push(`size=${round(box.size ?? DEFAULT_TEXT_SIZE)}`, `font=${box.font ?? "serif"}`, `align=${box.align ?? "left"}`);
  if (box.color) parts.push(`color=${box.color}`);
  if (box.bg) parts.push(`bg=${box.bg}`);
  return parts.join(" ");
}

export function serializeZine(doc: ParsedDoc): string {
  const out: string[] = [];
  for (const b of doc.blocks) {
    if (b.type === "image") {
      out.push(`<!-- zine image ${attrsOf(b)} -->\n![${blockText(b).replace(/[[\]\n]/g, "")}](${safeEncode(b.src ?? "")})`);
    } else {
      const text = serializeZineText(b.runs).split("\n").map(escapeLine).join("\n");
      out.push(`<!-- zine text ${attrsOf(b)} -->${text ? "\n" + text : ""}`);
    }
  }
  return (doc.frontMatter ?? "") + out.join("\n\n") + (out.length ? "\n" : "");
}

// --------------------------------------------------------------- imposition

/** Where one zine page goes on a printed sheet. Positions are in inches from the sheet's top left. */
export interface Slot {
  /** Reading-order page (0 = front cover), or -1 for a blank page. */
  page: number;
  x: number;
  y: number;
  /** Printed upside down (the top row of a mini zine). */
  flip: boolean;
}

export interface SheetSide {
  /** 0-based sheet number. */
  sheet: number;
  side: "front" | "back";
  slots: Slot[];
}

/** How many pages the printed zine has: the writer's pages, rounded up with blank pages. */
export function paddedCount(layout: ZineLayoutInfo, pages: number): number {
  if (layout.id === "mini") return 8;
  return Math.max(layout.multiple, Math.ceil(pages / layout.multiple) * layout.multiple);
}

/**
 * Reading order with blanks: the writer's pages, with blank pages added just
 * before the back cover so the back cover stays on the back. Returns, for each
 * printed position, the writer's page index or -1.
 */
export function readingOrder(layout: ZineLayoutInfo, pages: number): number[] {
  const total = paddedCount(layout, pages);
  const n = Math.min(pages, total);
  const order: number[] = [];
  if (n <= 1 || n === total) {
    for (let i = 0; i < total; i++) order.push(i < n ? i : -1);
    return order;
  }
  for (let i = 0; i < n - 1; i++) order.push(i);
  while (order.length < total - 1) order.push(-1);
  order.push(n - 1);
  return order;
}

/**
 * The printed sheets, in print order. A folded booklet's folios nest: the
 * outermost carries the last page and the first, the next one in the
 * second-to-last and the second, and so on. Back sides are given as seen once
 * the sheet is turned over for duplex printing.
 */
export function impose(layout: ZineLayoutInfo, pages: number): SheetSide[] {
  const order = readingOrder(layout, pages);
  const P = order.length;
  const at = (i: number) => order[i] ?? -1;
  const { w: pw, h: ph } = layout.page;
  if (layout.id === "mini") {
    // One side, two rows of four. The top row is upside down; the bottom row reads 6, 7, back, front.
    const top = [4, 3, 2, 1];
    const bottom = [5, 6, 7, 0];
    const slots: Slot[] = [
      ...top.map((p, c) => ({ page: at(p), x: c * pw, y: 0, flip: true })),
      ...bottom.map((p, c) => ({ page: at(p), x: c * pw, y: ph, flip: false })),
    ];
    return [{ sheet: 0, side: "front", slots }];
  }
  const folios = P / 4;
  const folio = (f: number) => ({
    front: [at(P - 1 - 2 * f), at(2 * f)],
    back: [at(2 * f + 1), at(P - 2 - 2 * f)],
  });
  const sides: SheetSide[] = [];
  if (layout.id === "half") {
    for (let f = 0; f < folios; f++) {
      const { front, back } = folio(f);
      sides.push({ sheet: f, side: "front", slots: front.map((p, c) => ({ page: p, x: c * pw, y: 0, flip: false })) });
      sides.push({ sheet: f, side: "back", slots: back.map((p, c) => ({ page: p, x: c * pw, y: 0, flip: false })) });
    }
    return sides;
  }
  // Cut in half: each sheet holds two folios, one above the other. After cutting the stack,
  // the top halves go on top, so sheet s's top half is folio s and its bottom half folio s + sheets.
  const sheets = folios / 2;
  for (let s = 0; s < sheets; s++) {
    const upper = folio(s);
    const lower = folio(s + sheets);
    const row = (ps: number[], y: number) => ps.map((p, c) => ({ page: p, x: c * pw, y, flip: false }));
    sides.push({ sheet: s, side: "front", slots: [...row(upper.front, 0), ...row(lower.front, ph)] });
    sides.push({ sheet: s, side: "back", slots: [...row(upper.back, 0), ...row(lower.back, ph)] });
  }
  return sides;
}

// ----------------------------------------------------------------- typesetting

export interface ZinePage {
  id: string;
  title: string;
  blocks: Block[];
}

function str(s: string): string {
  return '"' + s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\t/g, "    ") + '"';
}

const inch = (n: number) => `${Math.round(n * 10000) / 10000}in`;

/** Text in Typst string literals, line breaks and marks kept, so nothing typed is read as code. */
function textMarkup(runs: Run[]): string {
  return splitLines(runs)
    .map((line) =>
      line
        .map((r) => {
          let t = `#${str(r.text.replace(/\t/g, "    ").replace(/ {2,}/g, (m) => " ".repeat(m.length)).replace(/^ /, " "))}`;
          if (r.underline) t = `#underline[${t}]`;
          if (r.italic) t = `#emph[${t}]`;
          if (r.bold) t = `#strong[${t}]`;
          return t;
        })
        .join(""),
    )
    .join("#linebreak()");
}

function boxMarkup(b: Block, layout: ZineLayoutInfo): string {
  const box = b.box;
  if (!box) return "";
  const { w: pw, h: ph } = layout.page;
  const dx = inch((box.x / 100) * pw);
  const dy = inch((box.y / 100) * ph);
  const w = inch((box.w / 100) * pw);
  const h = inch((box.h / 100) * ph);
  let inner: string;
  if (b.type === "image") {
    if (!b.src) return "";
    const path = "/" + b.src.replace(/^\/+/, "");
    inner = `box(width: ${w}, height: ${h}, clip: true, image(${str(path)}, width: 100%, height: 100%, fit: ${str(box.fit === "contain" ? "contain" : "cover")}))`;
  } else {
    const font = ZINE_FONTS[box.font ?? "serif"] ?? ZINE_FONTS.serif;
    const size = box.size ?? DEFAULT_TEXT_SIZE;
    const args = [
      `font: ${str(font.typst)}`,
      `size: ${size}pt`,
      `fill: rgb(${str(box.color ?? "#000000")})`,
    ];
    const fill = box.bg ? `, fill: rgb(${str(box.bg)})` : "";
    inner = `box(width: ${w}, height: ${h}${fill}, zine-text((${args.join(", ")}), ${box.align ?? "left"})[${textMarkup(b.runs)}])`;
  }
  if (box.rot) inner = `rotate(${round(box.rot)}deg, reflow: false, ${inner})`;
  return `#place(top + left, dx: ${dx}, dy: ${dy}, ${inner})\n`;
}

/** One page's boxes, as a content block. */
function pageMarkup(page: ZinePage | undefined, layout: ZineLayoutInfo): string {
  if (!page) return "[]";
  return `[\n${page.blocks.map((b) => boxMarkup(b, layout)).join("")}]`;
}

export interface ZineGenerated {
  source: string;
  elements: { id: string; kind: string; start: number; end: number }[];
}

function utf8Length(s: string): number {
  return new TextEncoder().encode(s).length;
}

/**
 * Typst for a zine. `sheets` lays the pages out for printing (the PDF); without
 * it each page is shown on its own, in reading order. `guides` adds the cut and
 * fold marks to the sheets.
 */
export function generateZineTypst(title: string, layoutId: string | undefined, pages: ZinePage[], opts: { sheets: boolean; guides?: boolean } = { sheets: true }): ZineGenerated {
  const layout = zineLayout(layoutId);
  const parts: string[] = [];
  let bytes = 0;
  const elements: ZineGenerated["elements"] = [];
  const emit = (s: string) => {
    parts.push(s);
    bytes += utf8Length(s);
  };
  emit(`// Generated by Many Write. Edit the markdown files, not this.\n`);
  emit(`#import "/mw/zine.typ": *\n`);
  emit(`#set document(title: ${str(title || "Untitled")})\n`);
  emit(`#set text(lang: "en", hyphenate: false)\n`);
  pages.forEach((p, i) => emit(`#let zp${i} = ${pageMarkup(p, layout)}\n`));
  const { w: pw, h: ph } = layout.page;
  if (!opts.sheets) {
    emit(`#set page(width: ${inch(pw)}, height: ${inch(ph)}, margin: 0pt, fill: white)\n`);
    if (!pages.length) emit(`#hide("x")\n`);
    pages.forEach((p, i) => {
      const start = bytes;
      if (i) emit(`#pagebreak()\n`);
      emit(`#zine-page(zp${i})\n`);
      elements.push({ id: `${p.id}#-1`, kind: "zine_page", start, end: bytes });
    });
    return { source: parts.join(""), elements };
  }
  const { w: sw, h: sh } = layout.sheet;
  emit(`#set page(width: ${inch(sw)}, height: ${inch(sh)}, margin: 0pt, fill: white)\n`);
  const sides = impose(layout, pages.length);
  sides.forEach((side, k) => {
    if (k) emit(`#pagebreak()\n`);
    for (const s of side.slots) {
      if (s.page < 0 || !pages[s.page]) continue;
      emit(`#zine-slot(${inch(s.x)}, ${inch(s.y)}, ${inch(pw)}, ${inch(ph)}, zp${s.page}, flip: ${s.flip})\n`);
    }
    if (opts.guides !== false) emit(`#zine-guides(${str(layout.id)}, ${inch(sw)}, ${inch(sh)}, ${inch(pw)}, ${inch(ph)})\n`);
    // An empty sheet side still needs content to make a page.
    emit(`#hide("x")\n`);
  });
  return { source: parts.join(""), elements };
}

/** Writer-facing page labels for the printed position of each page: "Cover", "2", …, "Back cover". */
export function pageLabel(index: number, total: number): string {
  if (index === 0) return "Front cover";
  if (index === total - 1 && total > 1) return "Back cover";
  return `Page ${index + 1}`;
}
