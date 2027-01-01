// Letters and signs for the picker, beside the emoji. They live in symbols.json so the
// typesetter's tests can check that every one of them prints.

import type { EmojiEntry } from "./emojiData";
import symbols from "./symbols.json";

export const SYMBOLS: EmojiEntry[] = symbols;

export const SYMBOL_GROUPS = [...new Set(SYMBOLS.map((s) => s.g))];

/** Symbols whose name has every word typed, the closest name first: "pi" finds π before Π, and not "epsilon". */
export function searchSymbols(query: string): EmojiEntry[] {
  const q = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!q.length) return SYMBOLS;
  if (SYMBOLS.some((s) => s.c === query.trim())) return SYMBOLS.filter((s) => s.c === query.trim());
  const scored: [number, EmojiEntry][] = [];
  for (const s of SYMBOLS) {
    const words = `${s.k} ${s.g.toLowerCase()}`.split(/[\s-]+/);
    if (!q.every((w) => words.some((x) => x.startsWith(w)))) continue;
    const exact = q.filter((w) => words.includes(w)).length;
    scored.push([exact * 100 - words.length - (words[0] === q[0] ? 0 : 1), s]);
  }
  return scored.sort((a, b) => b[0] - a[0]).map(([, s]) => s);
}

/** The words that open the picker where there is no "/" menu, in a title or a zine box. */
const COMMAND = /\/(emoji|symbol|greek|accent)$/i;

/** Which picker a command typed at the end of `text` opens, and how many characters to take back out. */
export function pickerCommand(text: string): { kind: "emoji" | "symbol"; group?: string; length: number } | null {
  const word = COMMAND.exec(text)?.[1].toLowerCase();
  if (!word) return null;
  return { kind: word === "emoji" ? "emoji" : "symbol", group: symbolGroup(word), length: word.length + 1 };
}

/** The group a command goes straight to. */
export function symbolGroup(query: string): string | undefined {
  const q = query.toLowerCase();
  return q.length < 3 ? undefined : SYMBOL_GROUPS.find((g) => g.toLowerCase().startsWith(q));
}
