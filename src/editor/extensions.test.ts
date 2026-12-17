import { describe, expect, it } from "vitest";
import { getSchema } from "@tiptap/core";
import Text from "@tiptap/extension-text";
import Bold from "@tiptap/extension-bold";
import Italic from "@tiptap/extension-italic";
import Underline from "@tiptap/extension-underline";
import HardBreak from "@tiptap/extension-hard-break";
import { ElementNode, ImageNode, NoteRefNode, ScriptDocument, blocksToContent, docToBlocks, underlineRanges } from "./extensions";
import { underlineEdgesOutside } from "../formats/markdown";
import { runsToTypst } from "../formats/typst";
import { TEMPLATES } from "../formats/templates";

const schema = getSchema([ScriptDocument, Text, ElementNode, ImageNode, NoteRefNode, Bold, Italic, Underline, HardBreak]);
const essay = TEMPLATES.essay;

describe("simultaneous dialogue", () => {
  const play = TEMPLATES["stage-play"];

  it("keeps each speaker's column through a round trip", () => {
    const blocks = [
      { type: "character" as const, runs: [{ text: "ANNA" }], sim: 0 },
      { type: "dialogue" as const, runs: [{ text: "Left." }], sim: 0 },
      { type: "character" as const, runs: [{ text: "BEN" }], sim: 1 },
      { type: "dialogue" as const, runs: [{ text: "Right." }], sim: 1 },
      { type: "character" as const, runs: [{ text: "MARA" }] },
      { type: "dialogue" as const, runs: [{ text: "Alone." }] },
    ];
    const doc = schema.nodeFromJSON(blocksToContent(blocks, play));
    expect(docToBlocks(doc)).toEqual(blocks);
  });

  it("keeps sequential character cues stacked in the same column", () => {
    const blocks = [
      { type: "character" as const, runs: [{ text: "ANNA" }], sim: 0 },
      { type: "dialogue" as const, runs: [{ text: "Left." }], sim: 0 },
      { type: "character" as const, runs: [{ text: "CY" }], sim: 0 },
      { type: "dialogue" as const, runs: [{ text: "Again." }], sim: 0 },
      { type: "character" as const, runs: [{ text: "BEN" }], sim: 1 },
      { type: "dialogue" as const, runs: [{ text: "Right." }], sim: 1 },
    ];
    const doc = schema.nodeFromJSON(blocksToContent(blocks, play));
    expect(docToBlocks(doc)).toEqual(blocks);
  });

  it("writes the column into the line's HTML, and leaves an ordinary line unmarked", () => {
    const content = blocksToContent(
      [
        { type: "character", runs: [{ text: "ANNA" }], sim: 2 },
        { type: "character", runs: [{ text: "BEN" }] },
      ],
      play,
    );
    expect(content.content?.[0].attrs).toMatchObject({ type: "character", sim: 2 });
    expect(content.content?.[1].attrs).toMatchObject({ type: "character", sim: -1 });
  });
});

describe("notes in the editor", () => {
  it("keeps note markers and their ids through a round trip", () => {
    const blocks = [{ type: "paragraph" as const, runs: [{ text: "One" }, { text: "", note: "n1" }, { text: " two", bold: true }] }];
    const doc = schema.nodeFromJSON(blocksToContent(blocks, essay));
    expect(docToBlocks(doc)).toEqual(blocks);
  });

  it("numbers markers by first reference", () => {
    const content = blocksToContent([{ type: "paragraph", runs: [{ text: "One", note: "b" }, { text: " two", note: "a" }] }], essay);
    const refs = (content.content?.[0].content ?? []).filter((n) => n.type === "noteRef").map((n) => n.attrs);
    expect(refs).toEqual([
      { id: "b", number: 1 },
      { id: "a", number: 2 },
    ]);
  });
});

describe("underlines", () => {
  const doc = (runs: { text: string; underline?: boolean; bold?: boolean }[]) => schema.nodeFromJSON(blocksToContent([{ type: "paragraph", runs }], essay));
  const drawn = (d: ReturnType<typeof doc>) => underlineRanges(d).map(([f, t]) => d.textBetween(f, t));

  it("draws no line under spaces at either end of an underlined stretch", () => {
    expect(drawn(doc([{ text: "Plain " }, { text: "underlined ", underline: true }, { text: "after." }]))).toEqual(["underlined"]);
    expect(drawn(doc([{ text: " both ends  ", underline: true }]))).toEqual(["both ends"]);
  });

  it("keeps the line under spaces between underlined words, across bold", () => {
    expect(drawn(doc([{ text: "big ", underline: true }, { text: "bold ", underline: true, bold: true }, { text: "x" }]))).toEqual(["big bold"]);
  });

  it("draws nothing for an underlined space on its own", () => {
    expect(drawn(doc([{ text: "a" }, { text: " ", underline: true }, { text: "b" }]))).toEqual([]);
  });
});

describe("underlined runs in the preview and exports", () => {
  it("leave the spaces at their ends un-underlined", () => {
    expect(runsToTypst([{ text: "underlined ", underline: true }, { text: "after" }])).toBe('#underline[#"underlined"]#" "#"after"');
    expect(underlineEdgesOutside([{ text: " a ", underline: true }, { text: "b ", underline: true, bold: true }])).toEqual([
      { text: " " },
      { text: "a ", underline: true },
      { text: "b", underline: true, bold: true },
      { text: " ", bold: true },
    ]);
  });
});
