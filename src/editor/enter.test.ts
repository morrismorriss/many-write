import { describe, expect, it } from "vitest";
import { getSchema } from "@tiptap/core";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import Text from "@tiptap/extension-text";
import Bold from "@tiptap/extension-bold";
import Italic from "@tiptap/extension-italic";
import HardBreak from "@tiptap/extension-hard-break";
import { ElementNode, ImageNode, NoteRefNode, ScriptDocument, UnderlineMark, blocksToContent, docToBlocks, handleEnter } from "./extensions";
import { serializeDoc, type Block } from "../formats/markdown";
import { MATTER_TEMPLATE, NOTES_TEMPLATE, TEMPLATES, hasType, type ElementType, type Template } from "../formats/templates";

const schema = getSchema([ScriptDocument, Text, ElementNode, ImageNode, NoteRefNode, Bold, Italic, UnderlineMark, HardBreak]);
type Line = [ElementType, string];
const HEADINGS: ElementType[] = ["scene_heading", "title", "heading", "subheading"];

/** An editor holding `lines`, with the cursor in line `at`, `offset` characters in (or a selection to `to`). */
function editor(template: Template, lines: Line[], at: number, offset: number, to = offset) {
  const doc = schema.nodeFromJSON(blocksToContent(lines.map(([type, text]) => ({ type, runs: text ? [{ text }] : [] })), template));
  let pos = 1;
  for (let i = 0; i < at; i++) pos += doc.child(i).nodeSize;
  const view = {
    state: EditorState.create({ doc, selection: TextSelection.create(doc, pos + offset, pos + to) }),
    dispatch: (tr: Transaction) => void (view.state = view.state.apply(tr)),
  };
  return {
    enter: () => handleEnter(view, template),
    type: (text: string) => view.dispatch(view.state.tr.insertText(text)),
    lines: (): Line[] => docToBlocks(view.state.doc).map((b) => [b.type, b.runs.map((r) => r.text).join("")]),
    here: (): Line => [view.state.selection.$from.parent.attrs.type as ElementType, view.state.selection.$from.parent.textContent],
  };
}

// Every format with lines and headings, and the line of text a heading leads to.
const CASES: [Template, ElementType][] = [
  [TEMPLATES["stage-play"], "direction"],
  [TEMPLATES.screenplay, "action"],
  [TEMPLATES.book, "paragraph"],
  [TEMPLATES.article, "paragraph"],
  [TEMPLATES.essay, "paragraph"],
  [TEMPLATES.document, "paragraph"],
  [TEMPLATES.poem, "line"],
  [NOTES_TEMPLATE, "paragraph"],
  [MATTER_TEMPLATE, "paragraph"],
];

describe.each(CASES)("Enter on a heading: $name", (template, text) => {
  const kinds = HEADINGS.filter((h) => hasType(template, h));

  it.each(kinds)("at the end of a %s goes to text", (kind) => {
    const e = editor(template, [[kind, "Morning"]], 0, 7);
    e.enter();
    expect(e.lines()).toEqual([[kind, "Morning"], [text, ""]]);
    expect(e.here()).toEqual([text, ""]);
  });

  it.each(kinds)("in the middle of a %s keeps the first half a heading and makes the rest text", (kind) => {
    const e = editor(template, [[kind, "Morning light"]], 0, 8);
    e.enter();
    expect(e.lines()).toEqual([[kind, "Morning "], [text, "light"]]);
    expect(e.here()).toEqual([text, "light"]);
  });

  it.each(kinds)("at the start of a %s adds an empty line of text above it", (kind) => {
    const e = editor(template, [[kind, "Morning"]], 0, 0);
    e.enter();
    expect(e.lines()).toEqual([[text, ""], [kind, "Morning"]]);
    expect(e.here()).toEqual([kind, "Morning"]);
  });

  it.each(kinds)("with part of a %s selected drops it and makes the rest text", (kind) => {
    const e = editor(template, [[kind, "Morning light"]], 0, 3, 8);
    e.enter();
    expect(e.lines()).toEqual([[kind, "Mor"], [text, "light"]]);
  });

  it("never makes two headings in a row, wherever it is pressed", () => {
    for (const kind of kinds) {
      for (const offset of [0, 3, 7]) {
        const e = editor(template, [[text, "Before"], [kind, "Morning"], [text, "After"]], 1, offset);
        for (let n = 0; n < 8; n++) {
          e.enter();
          const types = e.lines().map(([t]) => HEADINGS.includes(t));
          expect(types.some((h, i) => h && types[i + 1]), `${kind} at ${offset}, press ${n + 1}: ${JSON.stringify(e.lines())}`).toBe(false);
        }
      }
    }
  });
});

describe("headings keep their place in the file", () => {
  it("a poem's title stays its title with an empty line opened above it", () => {
    const poem = TEMPLATES.poem;
    const doc = { blocks: [{ type: "line", runs: [] }, { type: "title", runs: [{ text: "Low Tide" }] }, { type: "line", runs: [{ text: "The sea" }] }] as Block[], frontMatter: null };
    expect(serializeDoc(doc, poem.mode)).toBe("# Low Tide\n\nThe sea\n");
    // A poem that simply starts with an empty line keeps it.
    expect(serializeDoc({ blocks: [doc.blocks[0], doc.blocks[2]], frontMatter: null }, poem.mode)).toBe("\nThe sea\n");
  });
});

describe.each([
  [TEMPLATES["stage-play"], "direction"],
  [TEMPLATES.screenplay, "action"],
] as [Template, ElementType][])("Enter in a script: $name", (template, text) => {
  it("turns an empty scene heading into a character name, and keeps moving", () => {
    const e = editor(template, [["scene_heading", ""]], 0, 0);
    const seen: ElementType[] = [];
    for (let n = 0; n < 4; n++) {
      e.enter();
      seen.push(e.here()[0]);
    }
    expect(seen).toEqual(["character", text, "transition", "scene_heading"]);
    expect(e.lines()).toHaveLength(1);
  });

  it("still makes a scene heading after a transition", () => {
    const e = editor(template, [["transition", "BLACKOUT."]], 0, 9);
    e.enter();
    expect(e.here()).toEqual(["scene_heading", ""]);
  });

  it("still makes a scene heading by pressing Enter again on an empty line", () => {
    const e = editor(template, [["dialogue", "Hello."]], 0, 6);
    for (let n = 0; n < 4; n++) e.enter();
    expect(e.here()).toEqual(["scene_heading", ""]);
  });

  it("skips the scene heading on an empty line right under or above one", () => {
    for (const [lines, at] of [[[["scene_heading", "ONE"], ["transition", ""]], 1], [[["transition", ""], ["scene_heading", "TWO"]], 0]] as [Line[], number][]) {
      const e = editor(template, lines, at, 0);
      e.enter();
      expect(e.here()).toEqual(["character", ""]);
    }
  });

  it("goes from a transition to text when a scene heading already follows", () => {
    const e = editor(template, [["transition", "BLACKOUT."], ["scene_heading", "TWO"]], 0, 9);
    e.enter();
    expect(e.here()).toEqual([text, ""]);
  });

  it("leaves songs as they were", () => {
    const end = editor(template, [["song", "Rain"]], 0, 4);
    end.enter();
    expect(end.here()).toEqual(["character", ""]);
    const middle = editor(template, [["song", "Rain Song"]], 0, 5);
    middle.enter();
    expect(middle.lines()).toEqual([["song", "Rain "], ["song", "Song"]]);
  });
});
