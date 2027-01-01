// Reading and writing documents as plain markdown.
//
// Script formats (stage play, screenplay) follow a Fountain-style convention so
// files stay readable in any text editor or Obsidian. See docs/FILE-FORMAT.md.
//
//   ## Scene 2                    scene heading (any markdown heading)
//
//   ANNA                          character cue: a line in capitals with
//   (quietly)                     parenthetical in brackets, directly under it
//   I told you already.           dialogue: lines directly under the cue
//
//   She crosses to the window.    stage direction / action: any other paragraph
//
//   > BLACKOUT.                   transition: starts with ">"
//
//   ~~ Defying Gravity            song title (musicals)
//
//   ELPHABA                       lyrics: "~" lines, under a cue or on their own
//   ~Something has changed within me
//
//   @McCoy                        forced character cue (mixed case or no dialogue)
//   !NOBODY MOVES.                forced direction (would otherwise look like a cue)

import { listNumbers, MAX_INDENT, type ElementType, type FileMode } from "./templates";
import { joinColumn, speakerGroupAt } from "./simultaneous";
import { parseZine, serializeZine, type ZineBox } from "./zine";

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /** A footnote/endnote reference: the id of the note it points to. `text` is empty. */
  note?: string;
}

export interface Block {
  type: ElementType;
  runs: Run[];
  /** Images: path of the file, relative to the project folder. Runs hold the caption. */
  src?: string;
  /** List items: how many levels it is nested under the item above (0 or absent = not nested). */
  indent?: number;
  /** Scripts: the speaker's column in a simultaneous row (0 = leftmost). Absent = a normal line. */
  sim?: number;
  /** Text messages: who sent it, shown beside the bubble (group chats). */
  sender?: string;
  /** Zines: where the text or picture sits on its page. */
  box?: ZineBox;
}

/** A footnote or endnote definition, written as `[^1]: text` at the end of a file. */
export interface Note {
  /** The label as read from the file, or generated for a new note. */
  id: string;
  runs: Run[];
}

export interface ParsedDoc {
  blocks: Block[];
  /** YAML front matter (including the --- fences), preserved untouched. */
  frontMatter: string | null;
  /** Footnote/endnote definitions, in the order they appear in the file. */
  notes?: Note[];
}

export function blockText(b: Block): string {
  return b.runs.map((r) => r.text).join("");
}

/**
 * `decodeURI`/`encodeURI` throw on malformed input (a stray "%" in a hand-edited
 * file, a lone surrogate). A picture path must never take the whole document
 * down, so fall back to the raw text.
 */
function safeDecodeUri(s: string): string {
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
}

function safeEncodeUri(s: string): string {
  try {
    return encodeURI(s);
  } catch {
    return s;
  }
}

export function plainBlock(type: ElementType, text: string): Block {
  return { type, runs: text ? [{ text }] : [] };
}

// ------------------------------------------------------------------ inline

const ESCAPABLE = /[\\*_]|<(?=\/?u>)/g;
const WORD = /[\p{L}\p{N}_]/u;
/** A letter outside the basic plane is two code units; either half counts as part of a word. */
const isWord = (c: string | undefined) => !!c && (WORD.test(c) || /[\ud800-\udfff]/.test(c));

/**
 * Spaces at either end of an underlined stretch are not underlined, so "word "
 * underlined does not draw a line under the space after it. Spaces between
 * underlined words stay underlined, even across bold or italic runs.
 */
export function underlineEdgesOutside(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (let i = 0; i < runs.length; ) {
    if (!runs[i].underline || runs[i].note) {
      out.push(runs[i++]);
      continue;
    }
    let j = i;
    while (j < runs.length && runs[j].underline && !runs[j].note) j++;
    const group = runs.slice(i, j);
    const text = group.map((r) => r.text).join("");
    const start = text.length - text.trimStart().length;
    const end = Math.max(start, text.trimEnd().length);
    let at = 0;
    for (const r of group) {
      const [s, e] = [at, at + r.text.length];
      at = e;
      for (const [from, to, underline] of [[s, Math.min(e, start), false], [Math.max(s, start), Math.min(e, end), true], [Math.max(s, end), e, false]] as const) {
        if (from >= to) continue;
        const piece: Run = { ...r, text: text.slice(from, to) };
        if (!underline) delete piece.underline;
        out.push(piece);
      }
    }
    i = j;
  }
  return out;
}

/** Runs cut into words and the spaces at their edges, so no marker ever sits next to a space. */
function markPieces(runs: Run[]): Run[] {
  const pieces: Run[] = [];
  for (const r of runs) {
    if (r.note) pieces.push(r);
    else for (const text of r.text.match(/^\s+|\S(?:[\s\S]*\S)?|\s+$/g) ?? []) pieces.push({ ...r, text });
  }
  // A space keeps a mark only when the words on both sides have it; a note mark is never underlined.
  const edge = (r: Run) => !!r.note || !r.text.trim();
  return pieces.map((r, i) => {
    if (!edge(r)) return r;
    const before = pieces.slice(0, i).reverse().find((x) => !edge(x));
    const after = pieces.slice(i + 1).find((x) => !edge(x));
    const both = (m: "bold" | "italic" | "underline") => !!before?.[m] && !!after?.[m] && (!!r.note || !!r[m]);
    return { text: r.text, note: r.note, bold: both("bold"), italic: both("italic"), underline: !r.note && both("underline") };
  });
}

/**
 * Runs as markdown. A marker is written only where a style starts or stops, so
 * neighbouring styles never pile up into stars that read back as something else.
 * Underline is `_like this_`; where that would not read as underline (part of a
 * word, or a stretch that also changes to bold or italic) it is `<u>like this</u>`.
 */
export function serializeRuns(runs: Run[], { marks = true, notes }: { marks?: boolean; notes?: Map<string, number> } = {}): string {
  const source = (r: Run) => (r.note ? `[^${notes?.get(r.note) ?? r.note}]` : r.text.replace(ESCAPABLE, (m) => "\\" + m));
  if (!marks) return runs.map(source).join("");
  const pieces = markPieces(runs);
  const stars = (a: Run | undefined, b: Run | undefined) => (!!a?.bold !== !!b?.bold ? "**" : "") + (!!a?.italic !== !!b?.italic ? "*" : "");
  let out = "";
  let closeWith = "";
  pieces.forEach((r, i) => {
    const prev = pieces[i - 1];
    if (closeWith && !r.underline) {
      out += closeWith;
      closeWith = "";
    }
    out += stars(prev, r);
    if (r.underline && !closeWith) {
      let j = i;
      let plain = true;
      while (pieces[j + 1]?.underline) if (stars(pieces[j], pieces[++j])) plain = false;
      const next = pieces[j + 1];
      const after = stars(pieces[j], next) || (next ? source(next) : "");
      plain &&= !isWord(out.at(-1)) && !isWord(after[0]);
      out += plain ? "_" : "<u>";
      closeWith = plain ? "_" : "</u>";
    }
    out += source(r);
  });
  return out + closeWith + stars(pieces[pieces.length - 1], undefined);
}

/** Runs cut at their line breaks, for formats where every line stands alone. */
function runLines(runs: Run[]): Run[][] {
  const lines: Run[][] = [[]];
  for (const r of runs) {
    r.text.split("\n").forEach((text, k) => {
      if (k) lines.push([]);
      if (text || r.note) lines[lines.length - 1].push({ ...r, text });
    });
  }
  return lines;
}

/** Line breaks as spaces, for elements that are always one line. */
const oneLine = (runs: Run[]): Run[] => runs.map((r) => ({ ...r, text: r.text.replace(/\s*\n\s*/g, " ") }));

/** Parse `*italic*`, `**bold**`, `_underline_` (or `<u>underline</u>`), `[^1]` notes and backslash escapes. */
export function parseInline(src: string, { notes = false }: { notes?: boolean } = {}): Run[] {
  const runs: Run[] = [];
  const state = { bold: false, italic: false, underline: false };
  let tagged = false; // the open underline came from "<u>", so only "</u>" ends it
  let buf = "";
  const flush = () => {
    if (!buf) return;
    const run: Run = { text: buf };
    if (state.bold) run.bold = true;
    if (state.italic) run.italic = true;
    if (state.underline) run.underline = true;
    const last = runs[runs.length - 1];
    if (last && !last.note && !!last.bold === !!run.bold && !!last.italic === !!run.italic && !!last.underline === !!run.underline) {
      last.text += run.text;
    } else {
      runs.push(run);
    }
    buf = "";
  };
  // A marker only toggles when it has a matching partner later on, so a lone
  // asterisk typed in another editor stays literal.
  const hasClosing = (marker: "*" | "**" | "_", from: number) => {
    for (let j = from; j < src.length; j++) {
      if (src[j] === "\\") {
        j++;
      } else if (marker === "_") {
        if (src[j] === "_" && closesUnderline(j)) return true;
      } else if (src[j] === "*") {
        let n = 1;
        while (src[j + n] === "*") n++;
        // Stars in a row: an odd number holds a "*", two or more hold a "**".
        if (marker === "*" ? n % 2 === 1 : n >= 2) return true;
        j += n - 1;
      }
    }
    return false;
  };
  const solid = (c: string | undefined) => !!c && /\S/.test(c);
  // Underscores inside words (snake_case) and rows of them (____) are literal.
  const closesUnderline = (j: number) => solid(src[j - 1]) && !isWord(src[j + 1]);
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "\\" && i + 1 < src.length && /[\\*_`#<>@!()[\].+&~-]/.test(src[i + 1])) {
      buf += src[++i];
      continue;
    }
    if (notes && c === "[" && src[i + 1] === "^") {
      // `[^label]` is a reference; `[^label]:` starts a definition, not a reference.
      const m = src.slice(i).match(/^\[\^([^\]\s]{1,64})\](?!:)/);
      if (m) {
        flush();
        runs.push({ text: "", note: m[1] });
        i += m[0].length - 1;
        continue;
      }
    }
    // Three stars: bold and italic both change here.
    if (c === "*" && src[i + 1] === "*" && src[i + 2] === "*" && src[i + 3] !== "*") {
      const both =
        state.bold === state.italic
          ? state.bold || (solid(src[i + 3]) && hasClosing("**", i + 3) && hasClosing("*", i + 3))
          : hasClosing(state.bold ? "*" : "**", i + 3);
      if (both) {
        flush();
        state.bold = !state.bold;
        state.italic = !state.italic;
        i += 2;
        continue;
      }
    }
    if (c === "*" && src[i + 1] === "*") {
      if (state.bold || (solid(src[i + 2]) && hasClosing("**", i + 2))) {
        flush();
        state.bold = !state.bold;
        i++;
        continue;
      }
    } else if (c === "*") {
      if (state.italic || (solid(src[i + 1]) && hasClosing("*", i + 1))) {
        flush();
        state.italic = !state.italic;
        continue;
      }
    } else if (c === "_" && !tagged) {
      const opening = !state.underline && !isWord(src[i - 1]) && solid(src[i + 1]) && src[i + 1] !== "_" && hasClosing("_", i + 1);
      if (opening || (state.underline && closesUnderline(i))) {
        flush();
        state.underline = !state.underline;
        continue;
      }
    } else if (c === "<") {
      const opening = !state.underline && src.startsWith("<u>", i) && src.includes("</u>", i + 3);
      if (opening || (tagged && src.startsWith("</u>", i))) {
        flush();
        state.underline = tagged = opening;
        i += opening ? 2 : 3;
        continue;
      }
    }
    buf += c;
  }
  flush();
  return runs;
}

// ----------------------------------------------------------- front matter

function splitFrontMatter(text: string): [string | null, string] {
  if (!text.startsWith("---\n") && !text.startsWith("---\r\n")) return [null, text];
  const end = text.indexOf("\n---", 3);
  if (end < 0) return [null, text];
  // A divider, a blank line and ordinary text is the writer's own page, not file settings ("key: value").
  const inside = text.slice(text.indexOf("\n") + 1, end + 1);
  if (/^\s*\n/.test(inside) && !/^\s*[\w-]+:/.test(inside)) return [null, text];
  const after = text.indexOf("\n", end + 4);
  const fm = after < 0 ? text : text.slice(0, after + 1);
  return [fm, after < 0 ? "" : text.slice(after + 1)];
}

// ----------------------------------------------------------------- script

const SCENE_HEADING_RE = /^(INT|EXT|EST|INT\.?\/EXT|I\/E)[.\s]/i;
const TRANSITION_RE = /^[A-Z0-9 .'’-]+TO:$/;

/** A character cue: has a letter, no lowercase letters, not too long. */
export function looksLikeCue(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 60 || !/\p{L}/u.test(t)) return false;
  // Ignore an extension like (V.O.) or (cont'd) when checking case.
  const name = t.replace(/\(.*\)\s*$/, "").replace(/\^=?$/, "").trim();
  if (!name || !/\p{L}/u.test(name)) return false;
  return name === name.toUpperCase() && !TRANSITION_RE.test(t) && !SCENE_HEADING_RE.test(t);
}

function isBlank(line: string | undefined) {
  return line === undefined || line.trim() === "";
}

export function parseScript(text: string): ParsedDoc {
  const [frontMatter, body] = splitFrontMatter(text.replace(/\r\n?/g, "\n"));
  const lines = body.split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) {
      i++;
      continue;
    }
    const t = line.trim();
    // Headings: any markdown heading, or a Fountain forced heading ".HEADING".
    const heading = t.match(/^#{1,6}\s+(.*)$/);
    if (heading) {
      blocks.push({ type: "scene_heading", runs: parseInline(heading[1].trim()) });
      i++;
      continue;
    }
    if (/^\.[^.]/.test(t) || (SCENE_HEADING_RE.test(t) && isBlank(lines[i + 1]))) {
      blocks.push({ type: "scene_heading", runs: parseInline(t.startsWith(".") ? t.slice(1).trim() : t) });
      i++;
      continue;
    }
    // Musicals: "~~ Title" is a song, "~line" a lyric (Fountain's lyric mark).
    if (t.startsWith("~~")) {
      blocks.push({ type: "song", runs: parseInline(t.slice(2).trim()) });
      i++;
      continue;
    }
    if (t.startsWith("~")) {
      while (!isBlank(lines[i]) && lines[i].trim().startsWith("~") && !lines[i].trim().startsWith("~~")) {
        blocks.push({ type: "lyric", runs: parseInline(lines[i].trim().slice(1).trim()) });
        i++;
      }
      continue;
    }
    if (t.startsWith(">")) {
      blocks.push({ type: "transition", runs: parseInline(t.slice(1).replace(/<\s*$/, "").trim()) });
      i++;
      continue;
    }
    if (TRANSITION_RE.test(t) && isBlank(lines[i + 1])) {
      blocks.push({ type: "transition", runs: parseInline(t) });
      i++;
      continue;
    }
    const forcedCue = t.startsWith("@");
    if (forcedCue || (looksLikeCue(t) && !t.startsWith("!") && !isBlank(lines[i + 1]))) {
      let cue = forcedCue ? t.slice(1).trim() : t;
      // "^" puts this cue beside the speaker above; "^=" continues in the same column.
      let sim = -1;
      if (/\^=$/.test(cue)) {
        const above = speakerGroupAt(blocks, blocks.length - 1);
        const aboveSim = above ? blocks[above.start].sim ?? -1 : -1;
        if (aboveSim >= 0) {
          cue = cue.replace(/\s*\^=$/, "").trim();
          sim = aboveSim;
        } else {
          const join = joinColumn(blocks, blocks.length);
          if (join?.first) {
            cue = cue.replace(/\s*\^=$/, "").trim();
            for (let k = join.first.start; k < join.first.end; k++) blocks[k] = { ...blocks[k], sim: 0 };
            sim = 0;
          }
        }
      } else if (/\^$/.test(cue)) {
        const join = joinColumn(blocks, blocks.length);
        if (join) {
          cue = cue.replace(/\s*\^$/, "").trim();
          sim = join.column;
          if (join.first) for (let k = join.first.start; k < join.first.end; k++) blocks[k] = { ...blocks[k], sim: 0 };
        }
      }
      blocks.push({ type: "character", runs: parseInline(cue), ...(sim >= 0 ? { sim } : {}) });
      i++;
      while (!isBlank(lines[i])) {
        const d = lines[i].trim();
        const line = sim >= 0 ? { sim } : {};
        if (/^\(.*\)$/.test(d)) blocks.push({ type: "parenthetical", runs: parseInline(d), ...line });
        else if (d.startsWith("~")) blocks.push({ type: "lyric", runs: parseInline(d.slice(1).trim()), ...line });
        else blocks.push({ type: "dialogue", runs: parseInline(d), ...line });
        i++;
      }
      continue;
    }
    // Direction / action paragraph: everything up to the next blank line.
    const para: string[] = [];
    while (!isBlank(lines[i])) {
      para.push(lines[i]);
      i++;
    }
    para[0] = para[0].replace(/^\s*!/, "");
    blocks.push({ type: "direction", runs: parseInline(para.map((l) => l.trim()).join("\n")) });
  }
  return { blocks, frontMatter };
}

/** Does a direction/action paragraph need a "!" so it is not read as something else? */
function needsForcing(text: string): boolean {
  const first = text.split("\n")[0].trim();
  if (/^[#>@!.~]/.test(first)) return true;
  if (looksLikeCue(first) && text.includes("\n")) return true;
  if (SCENE_HEADING_RE.test(first) || TRANSITION_RE.test(first)) return true;
  return false;
}

/** A lyric block as "~" lines; a line break inside it (Shift-Enter) is another sung line. */
function lyricLines(b: Block): string[] {
  return runLines(b.runs)
    .map((l) => serializeRuns(l).trim())
    .filter(Boolean)
    .map((l) => "~" + (l.startsWith("~") ? "\\" : "") + l);
}

export function serializeScript(doc: ParsedDoc, actionType: ElementType = "direction"): string {
  const groups: string[] = [];
  const bs = doc.blocks;
  for (let i = 0; i < bs.length; i++) {
    const b = bs[i];
    const text = blockText(b).trim();
    if (!text && b.type !== "character") continue;
    switch (b.type) {
      case "scene_heading":
        groups.push(`## ${serializeRuns(oneLine(b.runs)).trim()}`);
        break;
      case "transition":
        groups.push(`> ${text.toUpperCase().replace(/\s*\n\s*/g, " ")}`);
        break;
      case "character": {
        if (!text) continue;
        const lines: string[] = [];
        let j = i + 1;
        for (; j < bs.length && (bs[j].type === "parenthetical" || bs[j].type === "dialogue" || bs[j].type === "lyric"); j++) {
          const t = blockText(bs[j]).trim();
          if (!t) continue;
          if (bs[j].type === "lyric") {
            lines.push(...lyricLines(bs[j]));
          } else if (bs[j].type === "parenthetical") {
            lines.push(/^\(.*\)$/.test(t) ? t : `(${t.replace(/^\(|\)$/g, "")})`);
          } else {
            // A dialogue line that looks like a parenthetical stays dialogue via escape.
            for (const l of runLines(bs[j].runs)) {
              let d = serializeRuns(l).trim();
              if (!d) continue;
              if (/^\(.*\)$/.test(d) || d.startsWith("~")) d = "\\" + d;
              lines.push(d);
            }
          }
        }
        const name = text.toUpperCase().replace(/\n/g, " ");
        const above = speakerGroupAt(bs, i - 1);
        const aboveSim = above ? bs[above.start].sim ?? -1 : -1;
        const together = (b.sim ?? -1) >= 0 && aboveSim === b.sim ? " ^=" : (b.sim ?? -1) > 0 ? " ^" : "";
        // A name that starts like another element ("#1 FAN") needs the "@" that forces a cue.
        const cue = (lines.length && looksLikeCue(name) && !/^[#>@!.~=]/.test(name) ? name : `@${name}`) + together;
        groups.push([cue, ...lines].join("\n"));
        i = j - 1;
        break;
      }
      case "song":
        groups.push(`~~ ${serializeRuns(oneLine(b.runs)).trim()}`);
        break;
      case "lyric": {
        // Lyrics with no cue above them (a chorus, the ensemble): one group of "~" lines.
        const lines: string[] = [];
        let j = i;
        for (; j < bs.length && bs[j].type === "lyric"; j++) lines.push(...lyricLines(bs[j]));
        if (lines.length) groups.push(lines.join("\n"));
        i = j - 1;
        break;
      }
      case "parenthetical":
      case "dialogue":
      default: {
        // Directions, action, and any dialogue that lost its cue.
        let t = serializeRuns(b.runs)
          .split("\n")
          .map((l) => l.trim())
          .join("\n")
          .trim();
        if (needsForcing(t)) t = "!" + t;
        groups.push(t);
      }
    }
  }
  void actionType;
  const body = groups.join("\n\n") + (groups.length ? "\n" : "");
  return (doc.frontMatter ?? "") + body;
}

// ------------------------------------------------------------------ prose

/**
 * An empty paragraph (Enter pressed twice) is kept as a blank line. Markdown
 * drops blank lines, so it is written as "&nbsp;", which Obsidian and other
 * markdown apps also show as an empty line.
 */
export const BLANK_LINE = "&nbsp;";

/** Index of the last block with something in it; empty paragraphs after it are not kept. */
function lastContent(blocks: Block[]): number {
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i];
    if (blockText(b).trim() || b.type === "image" || b.type === "scene_break" || b.type === "divider") return i;
  }
  return -1;
}

/** `citations`: "- " lines are sources (Works Cited, Bibliography); only front and back matter has them. */
export function parseProse(text: string, hasTitle: boolean, citations = false): ParsedDoc {
  const [frontMatter, body] = splitFrontMatter(text.replace(/\r\n?/g, "\n"));
  const lines = body.split("\n");
  const blocks: Block[] = [];
  const notes: Note[] = [];
  const inline = (s: string) => parseInline(s, { notes: true });
  let i = 0;
  while (i < lines.length) {
    const t = lines[i].trim();
    if (!t) {
      i++;
      continue;
    }
    // `[^1]: text` defines a note; indented lines below it continue the same note.
    const def = t.match(/^\[\^([^\]\s]{1,64})\]:[ \t]?(.*)$/);
    if (def && !notes.some((n) => n.id === def[1])) {
      const parts = [def[2]];
      i++;
      const continues = (k: number) => k < lines.length && /^[ \t]+\S/.test(lines[k]) && !/^\[\^[^\]\s]{1,64}\]:/.test(lines[k].trim());
      while (i < lines.length) {
        if (continues(i)) {
          parts.push(lines[i].replace(/^(?: {1,4}|\t)/, ""));
          i++;
        } else if (!lines[i].trim()) {
          // Blank lines inside a note are written as indented blanks. Keep them
          // while an indented continuation follows, so paragraphs stay in the note.
          let next = i;
          while (next < lines.length && !lines[next].trim()) next++;
          if (!continues(next)) break;
          for (let b = i; b < next; b++) parts.push("");
          i = next;
        } else break;
      }
      notes.push({ id: def[1], runs: parseInline(parts.join("\n")) });
      continue;
    }
    if (t === BLANK_LINE) {
      blocks.push({ type: "paragraph", runs: [] });
      i++;
      continue;
    }
    const h = t.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      const level = h[1].length;
      const type: ElementType = level === 1 && hasTitle ? "title" : level <= 2 ? "heading" : "subheading";
      const parts = [h[2].trim()];
      i++;
      while (endsHard(parts[parts.length - 1]) && lines[i]?.trim()) parts.push(lines[i++].trim());
      blocks.push({ type, runs: parseInline(joinSoft(parts)) });
      continue;
    }
    const img = t.match(/^!\[(.*)\]\((.+?)\)$/);
    if (img) {
      blocks.push({ type: "image", runs: img[1] ? [{ text: img[1] }] : [], src: safeDecodeUri(img[2]) });
      i++;
      continue;
    }
    const centered = t.match(/^->\s*(.*?)\s*<-$/);
    if (centered) {
      blocks.push({ type: "centered", runs: parseInline(centered[1]) });
      i++;
      continue;
    }
    if (citations && /^[-*+]\s+\S/.test(t)) {
      // One source; a wrapped source continues on the following indented or plain lines.
      const src = [t.replace(/^[-*+]\s+/, "")];
      i++;
      while (i < lines.length && lines[i].trim() && !/^\s*[-*+]\s/.test(lines[i]) && !/^(#{1,6})\s|^>/.test(lines[i].trim())) src.push(lines[i++].trim());
      blocks.push({ type: "citation", runs: inline(joinSoft(src)) });
      continue;
    }
    if (/^(\*\s*){3,}$|^(-\s*){3,}$|^(_\s*){3,}$/.test(t)) {
      blocks.push({ type: "scene_break", runs: [] });
      i++;
      continue;
    }
    if (t.startsWith(">")) {
      const q: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        q.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      const bubble = readBubble(q[0]);
      if (bubble) {
        q[0] = bubble.text;
        blocks.push({ ...bubble.block, runs: inline(joinSoft(q.filter((l, k) => l || k > 0))) });
        continue;
      }
      blocks.push({ type: "quote", runs: inline(joinSoft(q)) });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && (!/^(#{1,6})\s/.test(lines[i].trim()) || (para.length > 0 && endsHard(para[para.length - 1].trim())))) {
      para.push(lines[i]);
      i++;
    }
    blocks.push({ type: "paragraph", runs: inline(joinSoft(para.map((l) => l.trim()))) });
  }
  resolveNoteRefs(blocks, notes);
  const out: ParsedDoc = { blocks, frontMatter };
  if (notes.length) out.notes = notes;
  return out;
}

/** A `[^x]` with no definition is literal text, so a hand-typed marker never becomes a phantom note. */
function resolveNoteRefs(blocks: Block[], notes: Note[]) {
  const known = new Set(notes.map((n) => n.id));
  for (const b of blocks) {
    for (const r of b.runs) {
      if (r.note && !known.has(r.note)) {
        r.text = `[^${r.note}]`;
        delete r.note;
      }
    }
  }
}

/** The number each note gets: by first reference in the text, then any unreferenced definitions. */
export function noteNumbers(doc: ParsedDoc): Map<string, number> {
  const numbers = new Map<string, number>();
  for (const b of doc.blocks) {
    for (const r of b.runs) {
      if (r.note && !numbers.has(r.note)) numbers.set(r.note, numbers.size + 1);
    }
  }
  for (const n of doc.notes ?? []) {
    if (!numbers.has(n.id)) numbers.set(n.id, numbers.size + 1);
  }
  return numbers;
}

/** Does this line end in a hard break: a "\" that is not itself escaped? */
function endsHard(line: string): boolean {
  return line.match(/\\*$/)![0].length % 2 === 1;
}

/** A list item or table row from another app: its line is its own, never wrapped text. */
const OWN_LINE = /^(?:[-*+]\s|\d+[.)]\s|\|)/;

/** Join markdown lines: soft wraps become spaces, a trailing "\" is a hard break. */
function joinSoft(lines: string[]): string {
  let out = "";
  lines.forEach((l, idx) => {
    if (idx === 0) out = l;
    else if (endsHard(out)) out = out.slice(0, -1) + "\n" + l;
    else if (OWN_LINE.test(l)) out += "\n" + l;
    else out += " " + l;
  });
  return out;
}

/** A picture's caption inside `![...]`: one line, without brackets. */
const captionText = (b: Block) => blockText(b).replace(/[[\]]/g, "").replace(/\s*\n\s*/g, " ");

export function serializeProse(doc: ParsedDoc): string {
  const parts: string[] = [];
  const numbers = noteNumbers(doc);
  const last = lastContent(doc.blocks);
  for (const [i, b] of doc.blocks.entries()) {
    const text = serializeRuns(b.runs, { notes: numbers }).trim().replace(/\n/g, "\\\n");
    if (!text && b.type === "paragraph") {
      if (i < last) parts.push(BLANK_LINE);
      continue;
    }
    switch (b.type) {
      case "title":
        if (text) parts.push(`# ${text}`);
        break;
      case "heading":
        if (text) parts.push(`## ${text}`);
        break;
      case "subheading":
        if (text) parts.push(`### ${text}`);
        break;
      case "scene_break":
        parts.push("* * *");
        break;
      case "centered":
        if (text) parts.push(`-> ${text.replace(/\\\n/g, " ")} <-`);
        break;
      case "image":
        if (b.src) parts.push(`![${captionText(b)}](${safeEncodeUri(b.src)})`);
        break;
      case "quote":
        if (text) parts.push(text.split("\n").map((l) => `> ${l}`).join("\n"));
        break;
      case "citation":
        if (text) parts.push(`- ${text}`);
        break;
      case "text_left":
      case "text_right":
        if (text) parts.push(bubbleLines(b, text));
        break;
      default:
        if (text) parts.push(/^(#{1,6}\s|>|[-+]\s|(\*\s*){3,}$|(-\s*){3,}$|&nbsp;$|->.*<-$|!\[|\[\^[^\]\s]+\]:)/.test(text) ? "\\" + text : text);
    }
  }
  const body = (doc.frontMatter ?? "") + parts.join("\n\n") + (parts.length ? "\n" : "");
  const defs = [...(doc.notes ?? [])]
    .sort((a, b) => (numbers.get(a.id) ?? 0) - (numbers.get(b.id) ?? 0))
    .map((n) => {
      const text = serializeRuns(n.runs).trim().replace(/\n/g, "\n    ");
      return `[^${numbers.get(n.id)}]:${text ? ` ${text}` : ""}`;
    });
  if (!defs.length) return body;
  return body + (parts.length ? "\n" : "") + defs.join("\n\n") + "\n";
}

// ------------------------------------------------------------------- poem

export function parsePoem(text: string): ParsedDoc {
  const [frontMatter, body] = splitFrontMatter(text.replace(/\r\n?/g, "\n"));
  const lines = body.split("\n");
  // A file ends with one newline; that is not an empty line of the poem.
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  const blocks: Block[] = [];
  let i = 0;
  // Title: a leading "# " heading.
  if (lines[0]?.startsWith("# ")) {
    blocks.push({ type: "title", runs: parseInline(lines[0].slice(2).trim()) });
    i = 1;
    if (lines[1] === "") i = 2; // the blank line after the title is formatting
  }
  for (; i < lines.length; i++) {
    const l = lines[i];
    // Keep indentation exactly; only inline markup is interpreted.
    const indent = l.match(/^[ \t]*/)![0];
    const rest = l.slice(indent.length).replace(/^\\#/, "#");
    const runs = parseInline(rest);
    if (indent) {
      if (runs.length && !runs[0].bold && !runs[0].italic && !runs[0].underline) runs[0].text = indent + runs[0].text;
      else runs.unshift({ text: indent });
    }
    blocks.push({ type: "line", runs });
  }
  return { blocks, frontMatter };
}

export function serializePoem(doc: ParsedDoc): string {
  const out: string[] = [];
  const bs = doc.blocks;
  // Empty lines above the title are only on screen: the title is always the file's first line.
  let k = 0;
  while (bs[k]?.type === "line" && !bs[k].runs.some((r) => r.text)) k++;
  if (bs[k]?.type === "title") {
    const t = serializeRuns(bs[k].runs).trim();
    if (t) out.push(`# ${t}`, "");
    k++;
  } else k = 0;
  for (; k < bs.length; k++) {
    const raw = serializeRuns(bs[k].runs);
    const indent = raw.match(/^[ \t]*/)![0];
    let rest = raw.slice(indent.length).replace(/\s+$/, "");
    if (rest.startsWith("# ")) rest = "\\" + rest;
    out.push(indent && rest ? indent + rest : rest);
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  return (doc.frontMatter ?? "") + out.join("\n") + (out.length ? "\n" : "");
}

export const isBubble = (type: string) => type === "text_left" || type === "text_right";

/** A sender's name as it can be stored: one line, without the characters that end it in the file. */
export const cleanSender = (name: string) => name.replace(/[\][|\s]+/g, " ").trim();

/** The first line of a text-message bubble (without its ">"), or null if it is something else. */
function readBubble(line: string): { block: Pick<Block, "type" | "sender">; text: string } | null {
  const m = line.match(/^\[!text-(left|right)(?:\|([^\]]*))?\]\s*(.*)$/i);
  if (!m) return null;
  const sender = cleanSender(m[2] ?? "");
  return { block: { type: m[1].toLowerCase() === "left" ? "text_left" : "text_right", ...(sender ? { sender } : {}) }, text: m[3] };
}

/**
 * A text-message bubble: an Obsidian-style callout, `> [!text-left] Hi`, or with its
 * sender's name, `> [!text-left|Sam] Hi`. Later lines continue it.
 */
function bubbleLines(b: Block, text: string): string {
  const sender = cleanSender(b.sender ?? "");
  const side = (b.type === "text_left" ? "left" : "right") + (sender ? `|${sender}` : "");
  return text
    .split("\n")
    .map((l, k) => (k ? `> ${l}` : `> [!text-${side}] ${l}`))
    .join("\n");
}

// ------------------------------------------------------------------ notes
// Notion-style pages written as markdown that Obsidian also understands:
// lists, "- [ ]" to-dos, "> [!note]" callouts and "---" dividers.

const LIST_FAMILY: Partial<Record<ElementType, string>> = { bullet: "ul", numbered: "ol", todo: "todo", todo_done: "todo" };

export function parseNotes(text: string): ParsedDoc {
  const [frontMatter, body] = splitFrontMatter(text.replace(/\r\n?/g, "\n"));
  const lines = body.split("\n");
  const blocks: Block[] = [];
  // Leading whitespace of each open list level, to tell how deep an item is nested.
  const widths: number[] = [];
  const listLevel = (raw: string): number => {
    const lead = raw.match(/^[ \t]*/)![0];
    const w = lead.replace(/\t/g, "    ").length;
    while (widths.length && w < widths[widths.length - 1]) widths.pop();
    if (!widths.length || w > widths[widths.length - 1]) widths.push(w);
    return Math.min(widths.length - 1, MAX_INDENT);
  };
  const listItem = (type: ElementType, runs: Run[], raw: string): Block => {
    const indent = listLevel(raw);
    return indent ? { type, runs, indent } : { type, runs };
  };
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    let m: RegExpMatchArray | null;
    // A trailing backslash is a line break inside the same heading, list item or paragraph.
    const raw = lines[i];
    const whole = (first: string) => {
      let p = first;
      while (endsHard(p) && lines[i + 1]?.trim()) p = p.slice(0, -1) + "\n" + lines[++i].trim();
      return parseInline(p);
    };
    const isItem = /^([-*+]\s|\d+[.)]\s)/.test(t) && !/^(-{3,}|\*{3,}|_{3,})$/.test(t.replace(/\s/g, ""));
    if (!isItem) widths.length = 0;
    if (t === BLANK_LINE) {
      blocks.push({ type: "paragraph", runs: [] });
    } else if ((m = t.match(/^!\[(.*)\]\((.+?)\)$/))) {
      blocks.push({ type: "image", runs: m[1] ? [{ text: m[1] }] : [], src: safeDecodeUri(m[2]) });
    } else if ((m = t.match(/^(#{1,6})\s+(.*)$/))) {
      const lvl = m[1].length;
      blocks.push({ type: lvl === 1 ? "title" : lvl === 2 ? "heading" : "subheading", runs: whole(m[2]) });
    } else if ((m = t.match(/^[-*+]\s+\[([ xX])\]\s?(.*)$/))) {
      blocks.push(listItem(m[1] === " " ? "todo" : "todo_done", whole(m[2]), raw));
    } else if (/^(-{3,}|\*{3,}|_{3,})$/.test(t.replace(/\s/g, ""))) {
      blocks.push({ type: "divider", runs: [] });
    } else if ((m = t.match(/^[-*+]\s+(.*)$/))) {
      blocks.push(listItem("bullet", whole(m[1]), raw));
    } else if ((m = t.match(/^\d+[.)]\s+(.*)$/))) {
      blocks.push(listItem("numbered", whole(m[1]), raw));
    } else if (t.startsWith(">")) {
      const q: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) q.push(lines[i++].trim().replace(/^>\s?/, ""));
      i--;
      const bubble = readBubble(q[0]);
      const call = q[0].match(/^\[!\w+\][-+]?\s*(.*)$/);
      if (bubble) q[0] = bubble.text;
      else if (call) q[0] = call[1];
      blocks.push({ ...(bubble?.block ?? { type: call ? "callout" : "quote" }), runs: parseInline(q.filter((l, k) => l || k > 0).join("\n")) });
    } else {
      blocks.push({ type: "paragraph", runs: whole(t) });
    }
  }
  return { blocks, frontMatter };
}

/** Stop a plain line from being read back as a list, heading, quote or divider. */
function escapeNoteLine(l: string): string {
  if (/^\d+[.)]\s/.test(l)) return l.replace(/^(\d+)([.)])/, "$1\\$2");
  if (/^([-*+]\s|#|>|-{3,}$|&nbsp;$|!\[)/.test(l)) return "\\" + l;
  return l;
}

export function serializeNotes(doc: ParsedDoc): string {
  let out = "";
  let prevFamily: string | undefined;
  let prevIndent = 0;
  // The kind of list the current nested items hang from.
  let topFamily: string | undefined;
  const nums = listNumbers(doc.blocks);
  const last = lastContent(doc.blocks);
  for (const [i, b] of doc.blocks.entries()) {
    const text = serializeRuns(b.runs).trim();
    if (!text && b.type === "paragraph" && i < last) {
      // A blank line the writer left on purpose.
      if (out) out += "\n\n";
      out += BLANK_LINE;
      prevFamily = undefined;
      prevIndent = 0;
      continue;
    }
    if (!text && b.type !== "divider" && b.type !== "image") continue;
    const family = LIST_FAMILY[b.type];
    const n = nums[i];
    const indent = family ? Math.min(b.indent ?? 0, MAX_INDENT) : 0;
    // Shift+Enter inside a heading or list item: a trailing backslash, as in paragraphs.
    const broken = text.split("\n").map((l, k) => (k ? escapeNoteLine(l) : l)).join("\\\n");
    let line: string;
    switch (b.type) {
      case "title": line = `# ${broken}`; break;
      case "heading": line = `## ${broken}`; break;
      case "subheading": line = `### ${broken}`; break;
      // "[ ] x" or "---" typed in a bullet must not turn it into a to-do or a divider.
      case "bullet": line = `- ${/^(\[[ xX]\]|[-\s]+$)/.test(broken) ? "\\" : ""}${broken}`; break;
      case "numbered": line = `${n}. ${broken}`; break;
      case "todo": line = `- [ ] ${broken}`; break;
      case "todo_done": line = `- [x] ${broken}`; break;
      case "divider": line = out || doc.frontMatter ? "---" : "***"; break; // "---" on line 1 starts file settings
      case "image": line = `![${captionText(b)}](${safeEncodeUri(b.src ?? "")})`; break;
      case "quote": line = text.split("\n").map((l) => `> ${l}`).join("\n"); break;
      case "callout": line = text.split("\n").map((l, k) => (k ? `> ${l}` : `> [!note] ${l}`)).join("\n"); break;
      case "text_left":
      case "text_right": line = bubbleLines(b, text); break;
      default:
        line = text.split("\n").map(escapeNoteLine).join("\\\n");
    }
    // Nested items are indented with one tab per level (as Obsidian writes them).
    if (indent) line = "\t".repeat(indent) + line;
    // Items of one list (and the lists nested in it) sit on consecutive lines; everything else gets a blank line.
    const together = family && prevFamily && (family === prevFamily || indent > 0 || (prevIndent > 0 && family === topFamily));
    if (out) out += together ? "\n" : "\n\n";
    out += line;
    prevFamily = family;
    prevIndent = indent;
    if (!indent) topFamily = family;
  }
  return (doc.frontMatter ?? "") + out + (out ? "\n" : "");
}

// ---------------------------------------------------------------- dispatch

export function parseDoc(text: string, mode: FileMode, hasTitle = false, citations = false): ParsedDoc {
  if (mode === "script") return parseScript(text);
  if (mode === "poem") return parsePoem(text);
  if (mode === "notes") return parseNotes(text);
  if (mode === "zine") {
    const [frontMatter, body] = splitFrontMatter(text.replace(/\r\n?/g, "\n"));
    return parseZine(frontMatter, body);
  }
  return parseProse(text, hasTitle, citations);
}

export function serializeDoc(doc: ParsedDoc, mode: FileMode): string {
  if (mode === "script") return serializeScript(doc);
  if (mode === "poem") return serializePoem(doc);
  if (mode === "notes") return serializeNotes(doc);
  if (mode === "zine") return serializeZine(doc);
  return serializeProse(doc);
}

export interface GuideComments {
  text: string;
  guides: string[];
}

export function extractGuides(text: string): GuideComments {
  const guides: string[] = [];
  const body = text.replace(/<!-- GUIDE:[\s\S]*?-->/g, (guide) => {
    guides.push(guide);
    return "";
  });
  return { text: body.replace(/^(?:[ \t]*\r?\n)+(?=---(?:\r?\n))/, ""), guides };
}

export function restoreGuides(text: string, guides: string[], frontMatter: string | null): string {
  if (!guides.length) return text;
  const prefixLength = frontMatter?.length ?? 0;
  const prefix = text.slice(0, prefixLength);
  const body = text.slice(prefixLength).replace(/^\n+/, "");
  return `${prefix}${prefix && !prefix.endsWith("\n") ? "\n" : ""}${guides.join("\n\n")}\n\n${body}`;
}

/** Screenplays call directions "action"; plays call them "direction". Same file syntax. */
export function adaptScriptTypes(doc: ParsedDoc, actionType: ElementType): ParsedDoc {
  if (actionType === "direction") return doc;
  return { ...doc, blocks: doc.blocks.map((b) => (b.type === "direction" ? { ...b, type: actionType } : b)) };
}
