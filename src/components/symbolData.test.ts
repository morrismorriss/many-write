import { describe, expect, it } from "vitest";
import { pickerCommand, searchSymbols, symbolGroup, SYMBOLS, SYMBOL_GROUPS } from "./symbolData";
import { parseDoc, serializeDoc } from "../formats/markdown";

const first = (q: string) => searchSymbols(q)[0]?.c;

describe("symbols for the picker", () => {
  it("are found by plain name, the closest first", () => {
    const wanted = { alpha: "α", "capital alpha": "Α", omega: "ω", pi: "π", mu: "μ", "n tilde": "ñ", "capital n tilde": "Ñ", "e acute": "é", degree: "°", degrees: "°", "em dash": "—", euro: "€", "not equal": "≠", copyright: "©", "right arrow": "→", "sharp s": "ß", "o slash": "ø", "double dagger": "‡", "é": "é" };
    for (const [q, c] of Object.entries(wanted)) expect([q, first(q)]).toEqual([q, c]);
    expect(searchSymbols("zebra")).toEqual([]);
  });

  it("hold every letter and sign asked for, once each", () => {
    const all = SYMBOLS.map((s) => s.c);
    expect(new Set(all).size).toBe(all.length);
    const upper = "ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ";
    for (const c of `${upper}${upper.toLowerCase()}ςñÑáéíóúüçßøåæœÁÉÍÓÚÜÇØÅÆŒ—–…¿¡«»§¶†‡€£¥¢±×÷≠≤≥≈∞√°©®™•→←`) expect(all).toContain(c);
    expect(SYMBOL_GROUPS).toEqual(["Greek", "Accented", "Punctuation", "Money", "Math", "Marks"]);
  });

  it("open from a command, at its group", () => {
    expect(pickerCommand("Caf/accent")).toEqual({ kind: "symbol", group: "Accented", length: 7 });
    expect(pickerCommand("/greek")).toMatchObject({ kind: "symbol", group: "Greek" });
    expect(pickerCommand("/emoji")).toMatchObject({ kind: "emoji", group: undefined });
    expect(pickerCommand("and/or")).toBeNull();
    expect(symbolGroup("symbol")).toBeUndefined();
  });

  it("are the same after saving and opening, wherever they stand in a line", () => {
    for (const format of ["script", "prose", "poem", "notes"] as const)
      for (const { c } of SYMBOLS)
        for (const text of [c, `${c} a`, `a ${c}`, `a${c}b`, `${c}${c}${c}`]) {
          const type = format === "script" ? "dialogue" : format === "poem" ? "line" : "paragraph";
          const blocks = format === "script" ? [{ type: "character", runs: [{ text: `ANN${c}`.toUpperCase() }] }, { type, runs: [{ text }] }] : [{ type, runs: [{ text }] }];
          const back = parseDoc(serializeDoc({ blocks: blocks as never, frontMatter: null }, format), format).blocks;
          expect([format, text, back.map((b) => [b.type, b.runs.map((r) => r.text).join("")])]).toEqual([format, text, blocks.map((b) => [b.type, b.runs[0].text])]);
        }
  });
});
