// Whatever is written to a file must read back the same: marks, line breaks, notes.
import { describe, expect, it } from "vitest";
import { importFountain } from "../project/importers";
import { toFountain } from "./exporters";
import { parseDoc, parseInline, serializeDoc, serializeRuns, type Block, type Run } from "./markdown";
import { replaceInBlocks, searchRegex } from "./search";
import { TEMPLATES } from "./templates";

type FileMode = Parameters<typeof serializeDoc>[1];
const back = (blocks: Block[], mode: FileMode) => parseDoc(serializeDoc({ blocks, frontMatter: null }, mode), mode, true).blocks;

describe("bold, italic and underline", () => {
  const cases: [string, Run[]][] = [
    ["an underlined sentence", [{ text: "Hello there.", underline: true }]],
    ["underlined quotes", [{ text: "“Hello”", underline: true }, { text: " she said" }]],
    ["underlined brackets", [{ text: "(beat)", underline: true }]],
    ["underlined accents", [{ text: "ñandú", underline: true }]],
    ["part of a word underlined", [{ text: "un" }, { text: "der", underline: true }, { text: "line" }]],
    ["underline over bold and plain", [{ text: "The ", underline: true }, { text: "Big", underline: true, bold: true }, { text: " Show", underline: true }]],
    ["italic then bold", [{ text: "a", italic: true }, { text: "b", bold: true }]],
    ["bold then italic", [{ text: "a", bold: true }, { text: "b", italic: true }]],
    ["italic then both", [{ text: "a", italic: true }, { text: "b", bold: true, italic: true }]],
    ["both then italic", [{ text: "a", bold: true, italic: true }, { text: "b", italic: true }]],
    ["both then bold", [{ text: "a", bold: true, italic: true }, { text: "b", bold: true }]],
    ["bold then both", [{ text: "a", bold: true }, { text: "b", bold: true, italic: true }]],
    ["typed symbols", [{ text: "snake_case 2*3*4 _x_ **y** <u>z</u> \\" }]],
  ];
  it.each(cases)("%s", (_name, runs) => expect(parseInline(serializeRuns(runs))).toEqual(runs));

  it("every pair of styles, with and without a space between", () => {
    const styles = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => ({ ...(n & 1 && { bold: true }), ...(n & 2 && { italic: true }), ...(n & 4 && { underline: true }) }));
    for (const a of styles) for (const b of styles) for (const c of styles) for (const [x, y, z] of [["a", "b", "c"], ["a.", "“b”", "c!"]]) {
      const runs: Run[] = [];
      for (const r of [{ text: x, ...a }, { text: y, ...b }, { text: z, ...c }] as Run[]) {
        const last = runs[runs.length - 1];
        if (last && !!last.bold === !!r.bold && !!last.italic === !!r.italic && !!last.underline === !!r.underline) last.text += r.text;
        else runs.push({ ...r });
      }
      expect(parseInline(serializeRuns(runs)), serializeRuns(runs)).toEqual(runs);
    }
  });

  it("keeps bold across a line break in a speech", () => {
    const b = back([{ type: "character", runs: [{ text: "ANNA" }] }, { type: "dialogue", runs: [{ text: "One\ntwo", bold: true }] }], "script");
    expect(b.slice(1).map((x) => x.runs)).toEqual([[{ text: "One", bold: true }], [{ text: "two", bold: true }]]);
  });

  it("still leaves blanks and code names alone", () => {
    for (const s of ["Name: ____", "snake_case_name", "2 * 3 * 4", "__init__"]) expect(parseInline(s)).toEqual([{ text: s }]);
  });

  it("writes underline the Fountain way in a Fountain export", () => {
    const blocks: Block[] = [{ type: "action", runs: [{ text: "un" }, { text: "der", underline: true }, { text: "line" }] }];
    const out = toFountain(TEMPLATES.screenplay, { title: "T", subtitle: "", author: "", contact: "", titlePage: false, paper: "us-letter" } as never, [{ kind: "doc", id: "a", title: "A", blocks }]);
    expect(out).toContain("un_der_line");
  });
});

describe("line breaks (Shift+Enter)", () => {
  const two: Run[] = [{ text: "One\ntwo" }];
  it.each(["heading", "subheading", "title", "bullet", "numbered", "todo", "todo_done"] as const)("stay inside a %s in a document", (type) => {
    expect(back([{ type, runs: two }, { type: "paragraph", runs: [{ text: "After" }] }], "notes")).toEqual([{ type, runs: two }, { type: "paragraph", runs: [{ text: "After" }] }]);
  });
  it.each(["heading", "subheading", "title"] as const)("stay inside a %s in a book", (type) => {
    expect(back([{ type, runs: two }], "prose")).toEqual([{ type, runs: two }]);
  });
  it("a line starting with # stays in its paragraph", () => {
    const b: Block[] = [{ type: "paragraph", runs: [{ text: "One\n# two" }] }];
    expect(back(b, "prose")).toEqual(b);
  });
  it("become spaces where the format has one line", () => {
    expect(back([{ type: "scene_heading", runs: two }], "script")).toEqual([{ type: "scene_heading", runs: [{ text: "One two" }] }]);
    expect(back([{ type: "transition", runs: two }], "script")).toEqual([{ type: "transition", runs: [{ text: "ONE TWO" }] }]);
    for (const mode of ["prose", "notes"] as const) expect(back([{ type: "image", runs: two, src: "assets/a.png" }], mode)).toEqual([{ type: "image", runs: [{ text: "One two" }], src: "assets/a.png" }]);
  });
  it("a list item ending in a backslash does not swallow the next", () => {
    const b: Block[] = [{ type: "bullet", runs: [{ text: "C:\\" }] }, { type: "bullet", runs: [{ text: "D" }] }];
    expect(back(b, "notes")).toEqual(b);
  });
});

it("a list written in another app keeps its lines in a book", () => {
  const b = parseDoc("- milk\n- eggs\n\nwrapped\nline\n", "prose").blocks;
  expect(b.map((x) => x.runs[0].text)).toEqual(["- milk\n- eggs", "wrapped line"]);
});

it("cues that start with a symbol stay cues", () => {
  for (const name of ["#1 FAN", "@ME", "> VOICE", "~ALEX"]) {
    const b: Block[] = [{ type: "character", runs: [{ text: name }] }, { type: "dialogue", runs: [{ text: "Hi." }] }];
    expect(back(b, "script")).toEqual(b);
  }
});

it("find and replace keeps footnotes", () => {
  const blocks: Block[] = [{ type: "paragraph", runs: [{ text: "The cat" }, { text: "", note: "n1" }, { text: " sat on a cat." }] }];
  const out = replaceInBlocks(blocks, searchRegex({ query: "cat", matchCase: false, wholeWord: false })!, "dog").blocks[0].runs;
  expect(out).toEqual([{ text: "The dog" }, { text: "", note: "n1" }, { text: " sat on a dog." }]);
});

describe("Fountain import", () => {
  const all = (src: string) => importFountain(src, "/x/My Film.fountain").manuscript.flatMap((n) => n.blocks ?? []).map((b) => b.runs.map((r) => r.text).join(""));
  it("keeps an opening FADE IN:", () => expect(all("FADE IN:\n\nINT. ROOM - DAY\n\nRain.\n")).toEqual(["FADE IN:", "INT. ROOM - DAY", "Rain."]));
  it("still reads a title page", () => {
    expect(importFountain("Title: Rain\nAuthor: Sam\n\nINT. ROOM - DAY\n", "/x/a.fountain").title).toBe("Rain");
    expect(all("Title: Rain\nAuthor: Sam\n\nINT. ROOM - DAY\n")).toEqual(["INT. ROOM - DAY"]);
  });
  it("drops page-break marks", () => expect(all("INT. ROOM - DAY\n\n===\n\nRain.\n")).toEqual(["INT. ROOM - DAY", "Rain."]));
});

describe("dividers at the top of a document", () => {
  const p = (text: string): Block => ({ type: "paragraph", runs: [{ text }] });
  const divider: Block = { type: "divider", runs: [] };
  it("never hide the text between them", () => {
    for (const text of ["Hello", "Note: hello"]) expect(back([divider, p(text), divider, p("After")], "notes")).toEqual([divider, p(text), divider, p("After")]);
  });
  it("show text that an earlier version hid", () => expect(parseDoc("---\n\nHello\n\n---\n", "notes").blocks).toEqual([divider, p("Hello"), divider]));
  it("are not confused with file settings from another app", () => {
    for (const fm of ["---\ntags: [a]\n---\n", "---\n\ntags: a\n---\n"]) {
      const doc = parseDoc(fm + "Hello\n", "notes");
      expect(doc.frontMatter).toBe(fm);
      expect(doc.blocks).toEqual([p("Hello")]);
    }
  });
});

it("a paragraph typed with arrows is not centred", () => {
  const b: Block[] = [{ type: "paragraph", runs: [{ text: "-> this way <-" }] }];
  expect(back(b, "prose")).toEqual(b);
});
