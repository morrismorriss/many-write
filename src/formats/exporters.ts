// Text-based exports built in the UI: Fountain and Final Draft (.fdx) XML,
// plus the neutral block list the core turns into .docx and .epub.

import { blockText, isBubble, serializeRuns, serializeScript, underlineEdgesOutside, type Block, type Note, type Run } from "./markdown";
import { bookChapters, contdLines, essayDate, sceneBreakText, type ManuscriptItem, type ProjectMeta } from "./typst";
import { defaultSceneBreak, type SceneBreakStyle } from "../project/model";
import { isListType, listNumbers, MAX_INDENT, type Template } from "./templates";
import { findTitlePages, stackColumns, titlePageParts, type MatterItem } from "./titlepage";

/** Fountain underlines with "_" everywhere; our own files use "<u>" where "_" alone would be unclear. */
const fountainUnderline = (s: string) => s.replace(/(?<!\\)<\/?u>/g, "_").replace(/\\</g, "<");

const SCENE_RE = /^(INT|EXT|EST|INT\.?\/EXT|I\/E)[.\s]/i;

/**
 * A typed title page as Fountain's title page keys. The first centred line is
 * the Title (with the lines up to a "by" line); "by" is the Credit and the line
 * after it the Author; later centred lines are the Source; the bottom lines
 * are the Contact.
 */
export function fountainTitlePage(blocks: Block[]): string[] {
  const { middle, bottom } = titlePageParts(blocks);
  // Fountain has no columns: each column's lines in turn.
  const text = (runs: Run[]) => fountainUnderline(serializeRuns(runs.filter((r) => !r.note))).replace(/\t/g, " ").trim();
  const lines = stackColumns(middle.map((x) => x.block.runs), false).map(text).filter(Boolean);
  const credit = lines.findIndex((l, i) => i > 0 && /^(written |a play |a screenplay )?by$/i.test(l.replace(/[*_]/g, "")));
  const title = credit > 0 ? lines.slice(0, credit) : lines.slice(0, 1);
  const author = credit > 0 ? lines.slice(credit + 1, credit + 2) : [];
  const source = credit > 0 ? lines.slice(credit + 2) : lines.slice(1);
  const key = (name: string, values: string[]) => (values.length === 1 ? [`${name}: ${values[0]}`] : values.length ? [`${name}:`, ...values.map((v) => `    ${v}`)] : []);
  return [
    ...key("Title", title.length ? title : ["Untitled"]),
    ...(credit > 0 ? [`Credit: ${lines[credit]}`] : []),
    ...key("Author", author),
    ...key("Source", source),
    ...key("Contact", stackColumns(bottom.map((x) => x.block.runs), false).map(text).filter(Boolean)),
  ];
}

export function toFountain(template: Template, meta: ProjectMeta, items: ManuscriptItem[]): string {
  const out: string[] = [];
  const typedPage = meta.titlePage ? findTitlePages(items).project : undefined;
  let tp: string[];
  if (typedPage) {
    tp = fountainTitlePage(typedPage.blocks);
  } else {
    tp = [`Title: ${meta.title || "Untitled"}`];
    // Fountain titles may run onto indented lines; the subtitle is the second line.
    if (meta.subtitle?.trim()) tp[0] = `Title:\n    ${meta.title || "Untitled"}\n    ${meta.subtitle.trim()}`;
    if (meta.author) tp.push(`Author: ${meta.author}`);
    if (meta.contact) tp.push(`Contact: ${meta.contact.replace(/\n/g, "\n    ")}`);
  }
  out.push(tp.join("\n"), "");
  for (const item of items) {
    if (item.kind === "matter") continue; // front/back matter is not part of a Fountain script
    if (item.kind === "play") {
      // A play of a collection: a page break and a section heading.
      out.push("===", "", `# ${item.title}`, "");
      continue;
    }
    if (item.kind === "folder") {
      out.push(`${"#".repeat(Math.min(item.depth, 3))} ${item.title}`, "");
      continue;
    }
    // Our script files are already Fountain except for headings ("## X").
    const md = fountainUnderline(serializeScript({ blocks: item.blocks, frontMatter: null }));
    const fixed = md
      .split("\n")
      .map((l) => {
        // A song's title is centred text in Fountain; its "~" lyrics are already Fountain.
        const song = l.match(/^~~\s*(.*)$/);
        if (song) return `> ${song[1].toUpperCase()} <`;
        const h = l.match(/^#{1,6}\s+(.*)$/);
        if (!h) return l;
        return SCENE_RE.test(h[1]) ? h[1].toUpperCase() : `.${h[1].toUpperCase()}`;
      })
      .join("\n");
    out.push(fixed.trimEnd(), "");
  }
  void template;
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

function xml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // eslint-disable-next-line no-control-regex -- XML does not allow these characters
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
}

const FDX_TYPES: Record<string, string> = {
  scene_heading: "Scene Heading",
  action: "Action",
  direction: "Action",
  character: "Character",
  parenthetical: "Parenthetical",
  dialogue: "Dialogue",
  transition: "Transition",
};

function fdxText(runs: Run[], upper = false): string {
  if (!runs.length) return "<Text></Text>";
  return underlineEdgesOutside(runs)
    .map((r) => {
      const styles = [r.bold && "Bold", r.italic && "Italic", r.underline && "Underline"].filter(Boolean).join("+");
      const t = xml(upper ? r.text.toUpperCase() : r.text);
      return styles ? `<Text Style="${styles}">${t}</Text>` : `<Text>${t}</Text>`;
    })
    .join("");
}

export function toFdx(meta: ProjectMeta, items: ManuscriptItem[]): string {
  const paras: string[] = [];
  for (const item of items) {
    if (item.kind === "matter") continue;
    if (item.kind === "play") {
      paras.push(`    <Paragraph Type="New Act" StartsNewPage="Yes"><Text>${xml(item.title.toUpperCase())}</Text></Paragraph>`);
      continue;
    }
    if (item.kind === "folder") {
      paras.push(`    <Paragraph Type="New Act"><Text>${xml(item.title.toUpperCase())}</Text></Paragraph>`);
      continue;
    }
    for (const b of item.blocks) {
      if (!blockText(b).trim()) continue;
      // Musicals: Final Draft has no song elements, so a song title is centred bold
      // action and lyrics are dialogue in italics (Final Draft's own lyric style).
      if (b.type === "song") {
        paras.push(`    <Paragraph Type="Action" Alignment="Center">${fdxText(b.runs.map((r) => ({ ...r, bold: true, underline: true })), true)}</Paragraph>`);
        continue;
      }
      if (b.type === "lyric") {
        paras.push(`    <Paragraph Type="Dialogue">${fdxText(b.runs.map((r) => ({ ...r, italic: true })))}</Paragraph>`);
        continue;
      }
      const type = FDX_TYPES[b.type] ?? "General";
      const upper = b.type === "scene_heading" || b.type === "character" || b.type === "transition";
      paras.push(`    <Paragraph Type="${type}">${fdxText(b.runs, upper)}</Paragraph>`);
    }
  }
  const typedPage = meta.titlePage ? findTitlePages(items).project : undefined;
  const tpLine = (align: string, runs: Run[]) => {
    const kept = runs.filter((r) => !r.note).map((r) => ({ ...r, text: r.text.replace(/\t/g, " ") }));
    return `      <Paragraph Alignment="${align}" Type="Title Page">${kept.some((r) => r.text.trim()) ? fdxText(kept) : "<Text></Text>"}</Paragraph>`;
  };
  const typedTp = typedPage && titlePageParts(typedPage.blocks);
  // Final Draft's title page has no columns: each column's lines in turn.
  const tp = typedTp
    ? [
        ...stackColumns(typedTp.middle.map((x) => x.block.runs), true).map((r) => tpLine("Center", r)),
        ...stackColumns(typedTp.bottom.map((x) => x.block.runs), false).map((r) => tpLine("Left", r)),
      ]
    : [
    `      <Paragraph Alignment="Center" Type="Title Page"><Text>${xml((meta.title || "Untitled").toUpperCase())}</Text></Paragraph>`,
    ...(meta.subtitle?.trim() ? [`      <Paragraph Alignment="Center" Type="Title Page"><Text>${xml(meta.subtitle.trim())}</Text></Paragraph>`] : []),
    `      <Paragraph Alignment="Center" Type="Title Page"><Text></Text></Paragraph>`,
    `      <Paragraph Alignment="Center" Type="Title Page"><Text>by</Text></Paragraph>`,
    `      <Paragraph Alignment="Center" Type="Title Page"><Text>${xml(meta.author || "")}</Text></Paragraph>`,
    ...(meta.contact || "")
      .split("\n")
      .filter(Boolean)
      .map((l) => `      <Paragraph Alignment="Left" Type="Title Page"><Text>${xml(l)}</Text></Paragraph>`),
  ];
  return `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<FinalDraft DocumentType="Script" Template="No" Version="5">
  <Content>
${paras.join("\n")}
  </Content>
  <TitlePage>
    <Content>
${tp.join("\n")}
    </Content>
  </TitlePage>
</FinalDraft>
`;
}

export interface ExportBlock {
  kind: string;
  runs: Run[];
  /** The e-book's table of contents entry, for a block that prints nothing. */
  label?: string;
  /** List items: how many levels deep the item is nested. */
  indent?: number;
  /** Scripts: the speaker's column when two to six characters speak at once (0 = leftmost). */
  sim?: number;
  /** Scene breaks: the chosen style, unless it is asterisks. */
  mark?: SceneBreakStyle;
}

export interface ExportDoc {
  /** The project's own scene break picture (see lib/picture), where its breaks are drawn with one. */
  breakPicture?: { data: string; width: number; height: number };
  title: string;
  author: string;
  template: string;
  lang: string;
  id: string;
  blocks: ExportBlock[];
  /** Essays: "mla", "chicago" (author–date) or "chicago-notes". */
  style?: string;
  /** Essays: the words before the page number in the running header (MLA: the author's surname). */
  runningHead?: string;
  /** Chicago notes: "footnotes" or "endnotes". */
  notePlacement?: string;
  /** Chicago notes: the note texts, keyed by the ids on the note runs. */
  notes?: ExportNote[];
}

export interface ExportNote {
  id: string;
  runs: Run[];
}

/** Essay opening: MLA's heading block and title, or Chicago's title page or title and byline. */
function essayOpening(meta: ProjectMeta): ExportBlock[] {
  const e = meta.essay ?? { style: "mla" as const, instructor: "", course: "", date: "" };
  const date = e.date.trim() || essayDate(e.style);
  const title = (meta.title || "Untitled") + (meta.subtitle?.trim() ? `: ${meta.subtitle.trim()}` : "");
  const line = (kind: string, text: string): ExportBlock => ({ kind, runs: [{ text }] });
  if (e.style === "mla") {
    return [...[meta.author, e.instructor, e.course, date].filter((l) => l.trim()).map((l) => line("essay_heading", l)), line("essay_title", title)];
  }
  const details = [meta.author, e.course, e.instructor, date].filter((l) => l.trim());
  if (meta.titlePage) {
    return [line("essay_cover_title", title), ...details.map((l, i) => line(i === 0 ? "essay_cover_details" : "essay_cover_line", l)), line("page_break", "")];
  }
  return [line("essay_title", title), ...details.map((l) => line("essay_byline", l))];
}

/** Flatten the manuscript for the .docx / .epub writers in the core. */
export function toExportDoc(template: Template, meta: ProjectMeta, items: ManuscriptItem[], projectId: string): ExportDoc {
  const blocks: ExportBlock[] = [];
  const script = template.mode === "script";
  const essay = template.id === "essay";
  // Front and back matter has asterisks until the writer chooses something else.
  const chosenBreak = meta.sceneBreak?.style === defaultSceneBreak(template.id) ? undefined : meta.sceneBreak?.style;
  // The export is one document, so notes from every file share one numbering space.
  const notes: ExportNote[] = [];
  const noteIds = new Map<string, string>();
  const exportRuns = (runs: Run[], owner: { id: string; notes?: Note[] }): Run[] =>
    runs.flatMap((r) => {
      if (!r.note) return [r];
      const key = `${owner.id}:${r.note}`;
      let id = noteIds.get(key);
      if (!id) {
        const note = owner.notes?.find((n) => n.id === r.note);
        if (!note) return [];
        id = `n${notes.length + 1}`;
        noteIds.set(key, id);
        notes.push({ id, runs: note.runs.filter((x) => !x.note) });
      }
      return [{ ...r, note: id }];
    });
  /** An empty paragraph keeps its place as a blank line (a no-break space, so Word and e-readers don't drop it). */
  const blankLine: Run[] = [{ text: "\u00a0" }];
  // Title pages the writer typed replace the automatic ones (or are a cover, where a format has none).
  const typed = findTitlePages(items);
  const typedPages = new Set<ManuscriptItem>([...(typed.project ? [typed.project] : []), ...typed.plays.values()]);
  const clean = (b: Block) => (blockText(b).trim() ? b.runs.filter((r) => !r.note) : blankLine);
  const chapters = bookChapters(items);
  const chapterLabels = new Map(chapters.map((chapter) => [chapter.id, chapter.label]));
  const typedTitle = (page: MatterItem) => {
    const { middle, bottom } = titlePageParts(page.blocks);
    for (const { block } of middle) blocks.push({ kind: "title_page_middle", runs: clean(block) });
    for (const { block } of bottom) blocks.push({ kind: "title_page_bottom", runs: clean(block) });
    // Its own page: the frames it is laid out in are anchored to this break.
    blocks.push({ kind: "page_break", runs: [] });
  };
  const typedProject = meta.titlePage ? typed.project : undefined;
  if (typedProject) typedTitle(typedProject);
  // Essays: MLA's heading block still opens page 1; a typed page replaces Chicago's title page.
  const chicago = meta.essay?.style === "chicago" || meta.essay?.style === "chicago-notes";
  if (essay && !(typedProject && chicago)) blocks.push(...essayOpening(meta));
  // The automatic title page, unless a typed one (or an essay's own opening) stands in for it.
  if (!typedProject && !essay && meta.titlePage && (script || template.id === "book")) {
    blocks.push({ kind: "title", runs: [{ text: meta.title || "Untitled" }] });
    if (meta.subtitle?.trim()) blocks.push({ kind: script ? "centered" : "subheading", runs: [{ text: meta.subtitle.trim() }] });
    if (meta.author) blocks.push({ kind: script ? "character" : "subheading", runs: [{ text: `by ${meta.author}` }] });
    // A script's title page is a page of its own (a book's first chapter already starts a new page).
    if (script) blocks.push({ kind: "page_break", runs: [] });
  }
  const keptBlank = (b: Block, i: number, blocks: Block[]) =>
    (b.type === "paragraph" || b.type === "centered") && !blockText(b).trim() && blocks.slice(i + 1).some((x) => blockText(x).trim() || x.type === "image");
  let newPage = blocks.at(-1)?.kind === "page_break";
  // Which formats start every document on a new page: stage plays (unless turned off), poems and documents.
  // Screenplays, essays, articles and a book's sections run on.
  const docNewPage = script ? !!meta.sceneNewPage : template.id === "document" || template.mode === "poem";
  for (const item of items) {
    if (typedPages.has(item)) continue;
    if (item.kind === "play") {
      // A play of a collection: a new page with its title.
      if (blocks.length && !newPage) blocks.push({ kind: "page_break", runs: [] });
      const own = typed.plays.get(item.id);
      if (own) {
        typedTitle(own);
        newPage = true;
        continue;
      }
      blocks.push({ kind: "title", runs: [{ text: item.title }] });
      if (meta.author) blocks.push({ kind: script ? "character" : "subheading", runs: [{ text: `by ${meta.author}` }] });
      blocks.push({ kind: "page_break", runs: [] });
      newPage = true;
      continue;
    }
    if (item.kind === "folder") {
      if (item.chapter && template.id === "book") {
        // A chapter made of sections: its title is the chapter heading.
        blocks.push({ kind: "chapter", runs: [{ text: item.title }], label: chapterLabels.get(item.id) });
        newPage = true;
        continue;
      }
      // Screenplay sequences and article parts print nothing on the page (as in the PDF), so they don't break the page either.
      if (template.id === "screenplay" || template.id === "article") continue;
      blocks.push({ kind: "folder_heading", runs: [{ text: item.title }] });
      newPage = true;
      continue;
    }
    if (item.kind === "matter") {
      // Front and back matter pages start a new page but don't print their titles, like scenes;
      // an essay's Works Cited or Bibliography page keeps its required heading.
      if (item.chapterList && template.id === "book") {
        blocks.push({ kind: "matter_title", runs: [{ text: item.title }], label: item.title });
        for (const chapter of chapters) blocks.push({ kind: "chapter_link", runs: [{ text: chapter.title }], label: chapter.label });
      } else {
        blocks.push(essay ? { kind: "matter_title", runs: [{ text: item.title }] } : { kind: "matter_title", runs: [], label: item.title });
      }
      item.blocks.forEach((b, i, all) => {
        if (keptBlank(b, i, all)) blocks.push({ kind: b.type === "paragraph" ? "matter_paragraph" : b.type, runs: blankLine });
        else if (b.type === "scene_break" && !blockText(b).trim()) blocks.push(breakBlock(chosenBreak));
        else if (blockText(b).trim()) blocks.push({ kind: b.type === "paragraph" ? "matter_paragraph" : b.type, runs: exportRuns(b.runs, item) });
      });
      newPage = true;
      continue;
    }
    if (template.id === "book" && !item.section) blocks.push({ kind: "chapter", runs: [{ text: item.title }], label: chapterLabels.get(item.id) });
    // Each scene, poem or page on a new page (not straight after a heading that starts one).
    else if (docNewPage && !item.section && !newPage && blocks.length) blocks.push({ kind: "page_break", runs: [] });
    newPage = false;
    const contd = script && meta.autoContd ? contdLines(item.blocks) : null;
    let prevEmpty = false;
    const nums = template.mode === "notes" ? listNumbers(item.blocks) : [];
    for (const [i, b] of item.blocks.entries()) {
      const empty = !blockText(b).trim();
      if (template.mode === "poem") {
        if (empty) {
          if (!prevEmpty) blocks.push({ kind: "stanza_break", runs: [] });
          prevEmpty = true;
          continue;
        }
        prevEmpty = false;
        blocks.push({ kind: b.type === "title" ? "title" : "line", runs: exportRuns(b.runs, item) });
        continue;
      }
      if (!script && keptBlank(b, i, item.blocks)) {
        blocks.push({ kind: b.type, runs: blankLine });
        continue;
      }
      if (empty && b.type !== "scene_break" && b.type !== "divider") continue;
      if (contd?.has(i)) {
        blocks.push({ kind: b.type, runs: [{ text: `${blockText(b).toUpperCase()} (CONT'D)` }], ...(script && b.sim !== undefined ? { sim: b.sim } : {}) });
        continue;
      }
      if (template.mode === "notes") {
        if (b.type === "divider") {
          blocks.push(breakBlock(meta.sceneBreak?.style));
          continue;
        }
        const k = exportKind(b, nums[i]);
        const indent = isListType(b.type) ? Math.min(b.indent ?? 0, MAX_INDENT) : 0;
        blocks.push({ kind: k.kind, runs: exportRuns(k.prefix ? [{ text: k.prefix }, ...b.runs] : withSender(b, b.runs), item), ...(indent ? { indent } : {}) });
        continue;
      }
      if (b.type === "scene_break" && empty) {
        blocks.push(breakBlock(meta.sceneBreak?.style));
        continue;
      }
      blocks.push({ kind: b.type, runs: exportRuns(withSender(b, normalizeRuns(b)), item), ...(script && b.sim !== undefined ? { sim: b.sim } : {}) });
    }
  }
  const doc: ExportDoc = { title: meta.title || "Untitled", author: meta.author, template: template.id, lang: "en", id: `urn:uuid:${projectId}`, blocks };
  if (essay) {
    doc.style = meta.essay?.style ?? "mla";
    doc.runningHead = doc.style === "mla" ? (meta.author.trim().split(/\s+/).pop() ?? "") : "";
    if (doc.style === "chicago-notes") doc.notePlacement = meta.essay?.notePlacement ?? "footnotes";
  }
  if (notes.length) doc.notes = notes;
  return doc;
}

/** Word and e-readers have no room beside a text message, so the sender's name opens it, in bold. */
const withSender = (b: Block, runs: Run[]): Run[] => (isBubble(b.type) && b.sender ? [{ text: `${b.sender}: `, bold: true }, ...runs] : runs);

/** A scene break in the style the project chose. Asterisks are what Word and e-books get for a plain one. */
function breakBlock(style: SceneBreakStyle | undefined): ExportBlock {
  return style && style !== "asterisks" ? { kind: "scene_break", runs: [{ text: sceneBreakText(style) }], mark: style } : { kind: "scene_break", runs: [] };
}

/** Notion-style blocks (Document format) as plain styles Word and e-readers understand. */
function exportKind(b: Block, n: number): { kind: string; prefix?: string } {
  switch (b.type) {
    case "title":
      return { kind: "heading" };
    case "bullet":
      return { kind: "list", prefix: `${["•", "◦", "▪"][(b.indent ?? 0) % 3]}\u00a0\u00a0` };
    case "numbered":
      return { kind: "list", prefix: `${n}.\u00a0\u00a0` };
    case "todo":
      return { kind: "list", prefix: "☐\u00a0\u00a0" };
    case "todo_done":
      return { kind: "list", prefix: "☑\u00a0\u00a0" };
    case "callout":
      return { kind: "quote" };
    default:
      return { kind: b.type };
  }
}

function normalizeRuns(b: Block): Run[] {
  if (b.type === "character" || b.type === "transition") return [{ text: blockText(b).toUpperCase() }];
  return b.runs;
}

/** Plain text of a document for quick previews (binder tooltips, word counts). */
export function docToPlain(blocks: Block[]): string {
  return blocks.map((b) => serializeRuns(b.runs, { marks: false })).join("\n");
}

export function wordCount(blocks: Block[]): number {
  let n = 0;
  for (const b of blocks) n += (blockText(b).match(/\S+/g) ?? []).length;
  return n;
}
