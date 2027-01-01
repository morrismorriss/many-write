// The zine page editor: a page you put text and pictures on and move them
// around with the mouse. Each box's place is stored as a percentage of the
// page (see formats/zine.ts), so the same page prints the same at any size.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ProjectStore } from "../project/store";
import { useStore } from "../lib/useStore";
import { call, imageUrl, isTauri, pickImage } from "../lib/backend";
import type { Block, Run } from "../formats/markdown";
import {
  DEFAULT_TEXT_SIZE,
  mergeRuns,
  newImageBlock,
  newTextBlock,
  pageLabel,
  round,
  ZINE_FONTS,
  ZINE_LINE_HEIGHT,
  zineLayout,
  type ZineBox,
  type ZineFont,
} from "../formats/zine";
import { ChevronLeft, ChevronRight, Trash } from "../components/icons";
import { EmojiPopover, type EmojiPoint } from "../components/EmojiPicker";
import { pickerCommand } from "../components/symbolData";
import { loadEmojiFont } from "../lib/emojiFont";

interface Props {
  store: ProjectStore;
  docId: string;
  header: ReactNode;
}

type Handle = "nw" | "ne" | "sw" | "se" | "rot";

/** The inset, in inches, inside which words are safe from the printer's edge and the trimmer. */
const SAFE_INSET = 0.2;
/** How close (in screen pixels) an edge or centre has to come to snap to a guide. */
const SNAP_PX = 6;

const MOD = typeof navigator !== "undefined" && /Mac/.test(navigator.platform) ? "⌘" : "Ctrl+";

// ------------------------------------------------------------------- fonts

let fontsLoading: Promise<void> | null = null;

/**
 * Load the typesetter's own font files into the page, so text wraps on screen
 * exactly where it will wrap in print. Falls back to the app's fonts quietly.
 */
function loadZineFonts(): Promise<void> {
  if (fontsLoading) return fontsLoading;
  const faces: { css: string; family: string; bold: boolean; italic: boolean }[] = [];
  for (const f of Object.values(ZINE_FONTS)) for (const bold of [false, true]) for (const italic of [false, true]) faces.push({ css: f.cssFamily, family: f.typst, bold, italic });
  // Emoji are drawn in the same face they print in, so a line wraps where it will on the page.
  fontsLoading = Promise.all([
    loadEmojiFont(),
    ...faces.map(async (f) => {
      try {
        const b64 = await call<string>("typst.font", { family: f.family, bold: f.bold, italic: f.italic });
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const face = new FontFace(f.css, bytes, { weight: f.bold ? "700" : "400", style: f.italic ? "italic" : "normal" });
        await face.load();
        document.fonts.add(face);
      } catch {
        /* the fallback fonts in ZINE_FONTS.css are close enough to work with */
      }
    }),
  ]).then(() => undefined);
  return fontsLoading;
}

// ------------------------------------------------------------------ helpers

function textOf(b: Block): string {
  return b.runs.map((r) => r.text).join("");
}

type Mark = "bold" | "italic" | "underline";
const MARK_COMMAND: Record<Mark, string> = { bold: "bold", italic: "italic", underline: "underline" };

const escapeHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Runs as the HTML the rich text box edits: <b>, <i>, <u> and <br>. */
function runsToHtml(runs: Run[]): string {
  let html = runs
    .map((r) => {
      let h = escapeHtml(r.text).replace(/\n/g, "<br>");
      if (r.underline) h = `<u>${h}</u>`;
      if (r.italic) h = `<i>${h}</i>`;
      if (r.bold) h = `<b>${h}</b>`;
      return h;
    })
    .join("");
  // A line break at the very end only shows with a second one after it.
  if (html.endsWith("<br>") || html.endsWith("<br></b>") || html.endsWith("<br></i>") || html.endsWith("<br></u>")) html += "<br>";
  return html;
}

/** Read the rich text box back into runs. Browsers may add <div>s, <span style>s or <strong>s; all are understood. */
function domToRuns(root: HTMLElement): Run[] {
  const runs: Run[] = [];
  const walk = (node: Node, marks: { bold: boolean; italic: boolean; underline: boolean }) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? "").replace(/\u00a0/g, " ");
      if (text) runs.push({ text, ...(marks.bold ? { bold: true } : {}), ...(marks.italic ? { italic: true } : {}), ...(marks.underline ? { underline: true } : {}) });
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.tagName === "BR") {
      runs.push({ text: "\n" });
      return;
    }
    const st = node.style;
    const weight = st.fontWeight;
    const next = {
      bold: (marks.bold || ["B", "STRONG"].includes(node.tagName) || weight === "bold" || Number(weight) >= 600) && weight !== "normal" && !(Number(weight) > 0 && Number(weight) < 600),
      italic: (marks.italic || ["I", "EM"].includes(node.tagName) || st.fontStyle === "italic") && st.fontStyle !== "normal",
      underline: marks.underline || node.tagName === "U" || /underline/.test(st.textDecoration || st.textDecorationLine || ""),
    };
    // A block (a <div> the browser made for a new line) starts on a new line.
    const block = node !== root && (node.tagName === "DIV" || node.tagName === "P");
    if (block && runs.length && !runs[runs.length - 1].text.endsWith("\n")) runs.push({ text: "\n" });
    node.childNodes.forEach((c) => walk(c, next));
  };
  walk(root, { bold: false, italic: false, underline: false });
  // The extra break that makes a final line break show is not part of the text.
  const merged = mergeRuns(runs);
  const last = merged[merged.length - 1];
  if (last && root.lastChild?.nodeName === "BR" && last.text.endsWith("\n")) {
    last.text = last.text.slice(0, -1);
    if (!last.text) merged.pop();
  }
  return merged;
}

/** Every word has the mark. */
function allMarked(runs: Run[], mark: Mark): boolean {
  const words = runs.filter((r) => r.text.trim());
  return words.length > 0 && words.every((r) => r[mark]);
}

function withBox(b: Block, patch: Partial<ZineBox>): Block {
  return { ...b, box: { ...(b.box as ZineBox), ...patch } };
}

function readFile(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });
}

function naturalAspect(url: string): Promise<number> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1);
    img.onerror = () => resolve(1);
    img.src = url;
  });
}

const isImageFile = (f: File) => /^image\/(png|jpe?g|gif|webp|svg\+xml)$/.test(f.type) || /\.(png|jpe?g|gif|webp|svg)$/i.test(f.name);

/**
 * "/emoji", "/symbol", "/greek" or "/accent" just typed in a text box, with the caret
 * after it: take it back out and say which. Every other editor gets this from the "/"
 * block menu; a zine box has no menu, so the word itself is the command.
 */
function typingPicker(el: HTMLElement): ReturnType<typeof pickerCommand> {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return null;
  const { endContainer: node, endOffset } = sel.getRangeAt(0);
  if (!el.contains(node) || node.nodeType !== Node.TEXT_NODE) return null;
  const cmd = pickerCommand((node.textContent ?? "").slice(0, endOffset));
  if (!cmd) return null;
  const cut = document.createRange();
  cut.setStart(node, endOffset - cmd.length);
  cut.setEnd(node, endOffset);
  sel.removeAllRanges();
  sel.addRange(cut);
  document.execCommand("delete");
  return cmd;
}

// ------------------------------------------------------------------- editor

export function ZineEditor({ store, docId, header }: Props) {
  useStore(store);
  const layout = zineLayout(store.data.settings.zineLayout);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only new each time while the page has no document; the effect below checks the revision first
  const blocks = store.docState(docId)?.blocks ?? [];
  const pages = store.zinePages();
  const pageIndex = pages.findIndex((p) => p.id === docId);

  const [selected, setSelected] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [scale, setScale] = useState(96); // screen pixels per inch
  const [guides, setGuides] = useState<{ v: number[]; h: number[] }>({ v: [], h: [] });
  const [dropping, setDropping] = useState(false);
  /** While typing in a box: which marks the selection has, for the toolbar. */
  const [caretMarks, setCaretMarks] = useState<Record<Mark, boolean>>({ bold: false, italic: false, underline: false });
  const [emojiAt, setEmojiAt] = useState<EmojiPoint | null>(null);
  /** Where the caret was in the text box when the emoji picker opened. */
  const savedRange = useRef<Range | null>(null);
  const [, setFontsReady] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const blocksRef = useRef(blocks);
  // eslint-disable-next-line react-hooks/refs -- keeps the newest boxes for event handlers
  blocksRef.current = blocks;
  const externalRev = useRef(store.docState(docId)?.externalRev ?? 0);

  useEffect(() => {
    void loadZineFonts().then(() => setFontsReady((n) => n + 1));
  }, []);

  useEffect(() => {
    if (editing === null) return;
    const read = () =>
      setCaretMarks({ bold: document.queryCommandState("bold"), italic: document.queryCommandState("italic"), underline: document.queryCommandState("underline") });
    read();
    document.addEventListener("selectionchange", read);
    return () => document.removeEventListener("selectionchange", read);
  }, [editing]);

  /**
   * Bold, italic or underline: while typing, on the selected words (or what is
   * typed next); otherwise on every word in the selected box.
   */
  const toggleMark = (mark: Mark) => {
    if (selected === null) return;
    if (editing === selected) {
      document.execCommand("styleWithCSS", false, "false");
      document.execCommand(MARK_COMMAND[mark]);
      return;
    }
    const b = blocksRef.current[selected];
    if (!b || b.type === "image") return;
    const on = !allMarked(b.runs, mark);
    const runs = mergeRuns(b.runs.map((r) => ({ ...r, [mark]: on || undefined })));
    commit(blocksRef.current.map((x, k) => (k === selected ? { ...x, runs } : x)));
  };

  // A different page: start fresh.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a different page starts with nothing selected
    setSelected(null);
    setEditing(null);
  }, [docId]);

  // Undo/redo replaced the page's blocks: stop editing so the restored text is shown.
  useEffect(() => {
    const rev = store.docState(docId)?.externalRev ?? 0;
    if (rev === externalRev.current) return;
    externalRev.current = rev;
    setEditing(null);
    setSelected((s) => (s !== null && s < (store.docState(docId)?.blocks.length ?? 0) ? s : null));
  }, [store, docId, blocks]);

  // Fit the page to the space available.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const fit = () => {
      const w = el.clientWidth - 80;
      const h = el.clientHeight - 80;
      setScale(Math.max(30, Math.min(w / layout.page.w, h / layout.page.h, 160)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [layout.page.w, layout.page.h]);

  const pw = layout.page.w * scale;
  const ph = layout.page.h * scale;
  const pageAspect = layout.page.w / layout.page.h;

  // ---------------------------------------------------------------- changes

  const commit = useCallback(
    (next: Block[], remember = true) => {
      blocksRef.current = next;
      // A drag is many updates but one step; typing in a box is one step too.
      store.updateDoc(docId, next, remember ? "step" : "off");
    },
    [store, docId],
  );

  const patchBox = (i: number, patch: Partial<ZineBox>, remember = true) => {
    const b = blocksRef.current[i];
    if (!b?.box) return;
    commit(blocksRef.current.map((x, k) => (k === i ? withBox(x, patch) : x)), remember);
  };

  const undo = () => {
    void store.undo();
  };
  const redo = () => {
    void store.redo();
  };

  const addText = (text = "", at?: { x: number; y: number }, edit = true) => {
    const next = [...blocksRef.current, newTextBlock(text, at)];
    commit(next);
    setSelected(next.length - 1);
    setEditing(edit ? next.length - 1 : null);
  };

  /** Stop typing in a box; one that was never filled in goes away. */
  const endEditing = () => {
    const i = editing;
    setEditing(null);
    if (i === null) return;
    const cur = blocksRef.current[i];
    if (cur && cur.type !== "image" && !textOf(cur).trim()) {
      commit(blocksRef.current.filter((_, k) => k !== i), false);
      setSelected(null);
    }
  };

  /** Open the emoji picker at a point on the screen (under the caret), remembering the caret. */
  const openEmoji = (at?: EmojiPoint) => {
    const sel = window.getSelection();
    savedRange.current = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).cloneRange() : null;
    setEmojiAt(at ?? { top: 80, left: 40 });
  };

  /** The picker was closed without a choice: if focus never came back to the box, typing is over. */
  const closeEmoji = () => {
    setEmojiAt(null);
    const area = pageRef.current?.querySelector<HTMLElement>('[data-testid="zine-textarea"]');
    if (!area || document.activeElement !== area) endEditing();
  };

  /** Put an emoji at the caret in the text box being typed in, or at the end of the selected box. */
  const insertEmojiHere = (emoji: string) => {
    setEmojiAt(null);
    if (editing !== null) {
      const area = pageRef.current?.querySelector<HTMLElement>('[data-testid="zine-textarea"]');
      area?.focus();
      const sel = window.getSelection();
      if (savedRange.current && sel) {
        sel.removeAllRanges();
        sel.addRange(savedRange.current);
      }
      document.execCommand("insertText", false, emoji);
      return;
    }
    if (selected === null) return;
    const b = blocksRef.current[selected];
    if (!b || b.type === "image") return;
    const runs = mergeRuns([...b.runs, { text: emoji }]);
    commit(blocksRef.current.map((x, k) => (k === selected ? { ...x, runs } : x)));
  };

  const addImageFrom = async (source: { name: string; path?: string; data?: string }, at?: { x: number; y: number }) => {
    try {
      const rel = await store.addImage(source.name, source);
      const url = source.data ?? (await imageUrl(store.abs(rel)));
      const aspect = await naturalAspect(url);
      const next = [...blocksRef.current, newImageBlock(rel, pageAspect, aspect, at)];
      commit(next);
      setSelected(next.length - 1);
      setEditing(null);
    } catch (e) {
      store.toast(`Could not add the picture: ${(e as Error).message}`, "error");
    }
  };

  const pickAndAddImage = async () => {
    const f = await pickImage();
    if (f) await addImageFrom(f);
  };

  const remove = (i: number) => {
    commit(blocksRef.current.filter((_, k) => k !== i));
    setSelected(null);
    setEditing(null);
  };

  const duplicate = (i: number) => {
    const b = blocksRef.current[i];
    if (!b?.box) return;
    const copy = withBox(b, { x: Math.min(b.box.x + 3, 100 - b.box.w), y: Math.min(b.box.y + 3, 100 - b.box.h) });
    const next = [...blocksRef.current, { ...copy, runs: b.runs.map((r) => ({ ...r })) }];
    commit(next);
    setSelected(next.length - 1);
  };

  /** Move a box up or down the stack: later boxes sit on top. */
  const restack = (i: number, to: "front" | "back" | "forward" | "backward") => {
    const list = [...blocksRef.current];
    const [b] = list.splice(i, 1);
    const j = to === "front" ? list.length : to === "back" ? 0 : to === "forward" ? Math.min(list.length, i + 1) : Math.max(0, i - 1);
    list.splice(j, 0, b);
    commit(list);
    setSelected(j);
  };

  // ------------------------------------------------------------ dragging

  /** A point on the page, as percentages of its width and height. */
  const pagePoint = (clientX: number, clientY: number) => {
    const r = pageRef.current!.getBoundingClientRect();
    return { x: ((clientX - r.left) / r.width) * 100, y: ((clientY - r.top) / r.height) * 100 };
  };

  const startDrag = (e: React.PointerEvent, i: number, handle?: Handle) => {
    if (e.button !== 0) return;
    const b = blocksRef.current[i];
    if (!b?.box) return;
    e.preventDefault();
    e.stopPropagation();
    // Keep keyboard focus on the page, so Delete and the arrow keys act on the box.
    if (editing !== i) pageRef.current?.focus({ preventScroll: true });
    setSelected(i);
    if (editing !== i) setEditing(null);
    const start = { ...b.box };
    const sx = e.clientX;
    const sy = e.clientY;
    const rect = pageRef.current!.getBoundingClientRect();
    const toPctX = (px: number) => (px / rect.width) * 100;
    const toPctY = (px: number) => (px / rect.height) * 100;
    const safeX = (SAFE_INSET / layout.page.w) * 100;
    const safeY = (SAFE_INSET / layout.page.h) * 100;
    const snapX = toPctX(SNAP_PX);
    const snapY = toPctY(SNAP_PX);
    let moved = false;
    let remembered = false;

    const onMove = (ev: PointerEvent) => {
      const dx = toPctX(ev.clientX - sx);
      const dy = toPctY(ev.clientY - sy);
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
      moved = true;
      const first = !remembered;
      remembered = true;
      let patch: Partial<ZineBox>;
      const lines = { v: [] as number[], h: [] as number[] };
      if (!handle) {
        let x = start.x + dx;
        let y = start.y + dy;
        if (!ev.altKey) {
          // Snap the box's edges or centre to the page's edges, centre and safe area.
          const targetsX = [0, safeX, 50, 100 - safeX, 100];
          const targetsY = [0, safeY, 50, 100 - safeY, 100];
          const snap = (pos: number, size: number, targets: number[], tol: number, out: number[]) => {
            for (const edge of [0, size / 2, size]) {
              for (const t of targets) {
                if (Math.abs(pos + edge - t) < tol) {
                  out.push(t);
                  return t - edge;
                }
              }
            }
            return pos;
          };
          x = snap(x, start.w, targetsX, snapX, lines.v);
          y = snap(y, start.h, targetsY, snapY, lines.h);
        }
        patch = { x: round(x), y: round(y) };
      } else if (handle === "rot") {
        const cx = rect.left + ((start.x + start.w / 2) / 100) * rect.width;
        const cy = rect.top + ((start.y + start.h / 2) / 100) * rect.height;
        let deg = (Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180) / Math.PI + 90;
        if (deg > 180) deg -= 360;
        // Shift: steps of 15°. Without it, stick to level when close.
        deg = ev.shiftKey ? Math.round(deg / 15) * 15 : Math.abs(deg) < 3 ? 0 : deg;
        patch = { rot: round(deg) || undefined };
      } else {
        let { x, y, w, h } = start;
        if (handle.includes("e")) w = start.w + dx;
        if (handle.includes("s")) h = start.h + dy;
        if (handle.includes("w")) {
          w = start.w - dx;
          x = start.x + dx;
        }
        if (handle.includes("n")) {
          h = start.h - dy;
          y = start.y + dy;
        }
        // Pictures keep their shape unless Shift is held.
        if (b.type === "image" && !ev.shiftKey) {
          const ratio = start.w / start.h;
          const byWidth = Math.abs(w - start.w) >= Math.abs(h - start.h) * ratio;
          if (byWidth) {
            const nh = w / ratio;
            if (handle.includes("n")) y = start.y + start.h - nh;
            h = nh;
          } else {
            const nw = h * ratio;
            if (handle.includes("w")) x = start.x + start.w - nw;
            w = nw;
          }
        }
        const minW = toPctX(16);
        const minH = toPctY(12);
        if (w < minW) {
          if (handle.includes("w")) x -= minW - w;
          w = minW;
        }
        if (h < minH) {
          if (handle.includes("n")) y -= minH - h;
          h = minH;
        }
        patch = { x: round(x), y: round(y), w: round(w), h: round(h) };
      }
      setGuides(lines);
      patchBox(i, patch, first);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setGuides({ v: [], h: [] });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // ------------------------------------------------------------- keyboard

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const typing = target.closest("input, textarea, select, [contenteditable=true]");
      const mod = e.metaKey || e.ctrlKey;
      if (typing) {
        if (e.key === "Escape" && editing !== null) {
          e.preventDefault();
          setEditing(null);
          pageRef.current?.focus();
        }
        return;
      }
      if (!pageRef.current?.closest(".zine-editor")?.contains(target) && target !== document.body) return;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
        return;
      }
      if (selected === null) return;
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        remove(selected);
      } else if (e.key === "Escape") {
        setSelected(null);
      } else if (e.key === "Enter" && blocksRef.current[selected]?.type !== "image") {
        e.preventDefault();
        setEditing(selected);
      } else if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        duplicate(selected);
      } else if (e.key.startsWith("Arrow")) {
        e.preventDefault();
        const b = blocksRef.current[selected];
        if (!b?.box) return;
        const step = e.shiftKey ? 5 : 0.5;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        patchBox(selected, { x: round(b.box.x + dx), y: round(b.box.y + dy) });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }); // re-bound every render so it sees the current selection

  // ------------------------------------------------------- drop and paste

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDropping(false);
    const at = pagePoint(e.clientX, e.clientY);
    const files = [...e.dataTransfer.files].filter(isImageFile);
    if (files.length) {
      for (const [k, f] of files.entries()) await addImageFrom({ name: f.name, data: await readFile(f) }, { x: at.x + k * 4, y: at.y + k * 4 });
      return;
    }
    if (e.dataTransfer.files.length) {
      store.toast("Only pictures (PNG, JPEG, GIF, WebP or SVG) can be dropped on a page.", "warn");
      return;
    }
    const text = e.dataTransfer.getData("text/plain");
    if (text.trim()) addText(text.replace(/\r\n?/g, "\n").trim(), at, false);
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("input, textarea, [contenteditable=true]")) return;
      if (!pageRef.current?.closest(".zine-editor")?.contains(target) && target !== document.body) return;
      const files = [...(e.clipboardData?.files ?? [])].filter(isImageFile);
      if (files.length) {
        e.preventDefault();
        void (async () => {
          for (const f of files) await addImageFrom({ name: f.name || "pasted.png", data: await readFile(f) });
        })();
        return;
      }
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (text.trim()) {
        e.preventDefault();
        addText(text.replace(/\r\n?/g, "\n").trim(), undefined, false);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  // ------------------------------------------------------------------ view

  const sel = selected !== null ? blocks[selected] : undefined;
  const go = (i: number) => {
    const p = pages[i];
    if (p) void store.select(p.id);
  };

  return (
    <div className="editor-wrap zine-editor" data-testid="zine-editor">
      <ZineToolbar
        block={sel}
        onAddText={() => addText("", undefined, true)}
        onAddImage={() => void pickAndAddImage()}
        onPatch={(patch) => selected !== null && patchBox(selected, patch)}
        marks={
          sel && sel.type !== "image"
            ? editing === selected
              ? caretMarks
              : { bold: allMarked(sel.runs, "bold"), italic: allMarked(sel.runs, "italic"), underline: allMarked(sel.runs, "underline") }
            : null
        }
        onMark={toggleMark}
        onDelete={() => selected !== null && remove(selected)}
        onDuplicate={() => selected !== null && duplicate(selected)}
        onRestack={(to) => selected !== null && restack(selected, to)}
      />
      <div className="zine-head">
        {header}
        <div className="zine-pager">
          <button className="icon-btn" onClick={() => go(pageIndex - 1)} disabled={pageIndex <= 0} aria-label="Previous page" title="Previous page">
            <ChevronLeft />
          </button>
          <span data-testid="zine-page-label">
            {pageIndex >= 0 ? pageLabel(pageIndex, pages.length) : "Page"} · {pageIndex + 1} of {pages.length}
          </span>
          <button className="icon-btn" onClick={() => go(pageIndex + 1)} disabled={pageIndex < 0 || pageIndex >= pages.length - 1} aria-label="Next page" title="Next page">
            <ChevronRight />
          </button>
        </div>
      </div>
      <div
        className={dropping ? "zine-stage dropping" : "zine-stage"}
        ref={wrapRef}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) {
            setSelected(null);
            setEditing(null);
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          setDropping(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDropping(false);
        }}
        onDrop={(e) => void onDrop(e)}
      >
        <div
          className="zine-page"
          ref={pageRef}
          tabIndex={0}
          style={{ width: pw, height: ph }}
          data-testid="zine-page"
          onPointerDown={(e) => {
            if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains("zine-safe")) {
              setSelected(null);
              setEditing(null);
              pageRef.current?.focus();
            }
          }}
          onDoubleClick={(e) => {
            if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains("zine-safe")) addText("", pagePoint(e.clientX, e.clientY), true);
          }}
        >
          <div
            className="zine-safe"
            style={{ inset: SAFE_INSET * scale }}
            title="Keep words inside the dashed line: printers can't print right to the edge of the paper, and cutting may take a little off."
          />
          {blocks.map((b, i) =>
            b.box ? (
              <ZineBoxView
                key={i}
                store={store}
                block={b}
                index={i}
                scale={scale}
                selected={selected === i}
                editing={editing === i}
                onPointerDown={(e, handle) => startDrag(e, i, handle)}
                onEdit={() => {
                  if (b.type !== "image") {
                    setSelected(i);
                    setEditing(i);
                  }
                }}
                onEmoji={openEmoji}
                holdEditing={emojiAt !== null}
                onText={(runs, first) => {
                  const next = blocksRef.current.map((x, k) => (k === i ? { ...x, runs } : x));
                  commit(next, first);
                }}
                onDoneEditing={endEditing}
              />
            ) : null,
          )}
          {guides.v.map((x) => (
            <div key={`v${x}`} className="zine-guide v" style={{ left: `${x}%` }} />
          ))}
          {guides.h.map((y) => (
            <div key={`h${y}`} className="zine-guide h" style={{ top: `${y}%` }} />
          ))}
          {!blocks.length && (
            <div className="zine-empty">
              Drag pictures here, or double-click to type.
              <br />
              <small>
                {layout.page.w} × {layout.page.h} inch page
              </small>
            </div>
          )}
        </div>
      </div>
      <div className="zine-foot">
        Drag to move · corners resize · the dot on top rotates · double-click to type · {MOD}D duplicates · {MOD}Z undoes · Alt while dragging turns off snapping
      </div>
      {emojiAt && <EmojiPopover at={emojiAt} onClose={closeEmoji} onPick={insertEmojiHere} />}
    </div>
  );
}

// -------------------------------------------------------------------- a box

function ZineBoxView({
  store,
  block,
  index,
  scale,
  selected,
  editing,
  onPointerDown,
  onEdit,
  onEmoji,
  holdEditing,
  onText,
  onDoneEditing,
}: {
  store: ProjectStore;
  block: Block;
  index: number;
  scale: number;
  selected: boolean;
  editing: boolean;
  onPointerDown: (e: React.PointerEvent, handle?: Handle) => void;
  onEdit: () => void;
  /** "/emoji" or "/symbol" was typed: open the picker under the caret. */
  onEmoji: (at: EmojiPoint) => void;
  /** The picker has the focus, so losing it here is not the end of typing. */
  holdEditing?: boolean;
  onText: (runs: Run[], first: boolean) => void;
  onDoneEditing: () => void;
}) {
  const box = block.box!;
  const [url, setUrl] = useState<string | null>(null);
  const [overflow, setOverflow] = useState(false);
  const textRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const typed = useRef(false);

  useEffect(() => {
    if (block.type !== "image" || !block.src) return;
    let live = true;
    void imageUrl(store.abs(block.src)).then(
      (u) => live && setUrl(u),
      () => live && setUrl(null),
    );
    return () => {
      live = false;
    };
  }, [block.type, block.src, store]);

  useEffect(() => {
    if (!editing) return;
    typed.current = false;
    const a = areaRef.current;
    if (!a) return;
    // The box is edited as HTML the browser owns until editing ends; it is read back on every change.
    a.innerHTML = runsToHtml(block.runs);
    a.focus();
    const range = document.createRange();
    range.selectNodeContents(a);
    range.collapse(false);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps -- fills the box when typing starts; doing it again would move the caret

  // Text that runs past the bottom of its box is flagged (it prints that way too).
  // eslint-disable-next-line react-hooks/exhaustive-deps -- measured after every render; setting the same value again stops there
  useLayoutEffect(() => {
    const el = editing ? areaRef.current : textRef.current;
    if (!el || block.type === "image") return setOverflow(false);
    setOverflow(el.scrollHeight > el.clientHeight + 1);
  });

  const font = ZINE_FONTS[(box.font ?? "serif") as ZineFont] ?? ZINE_FONTS.serif;
  const textStyle: React.CSSProperties = {
    fontFamily: font.css,
    fontSize: ((box.size ?? DEFAULT_TEXT_SIZE) * scale) / 72,
    lineHeight: ZINE_LINE_HEIGHT,
    textAlign: box.align ?? "left",
    color: box.color ?? "#000000",
  };
  const style: React.CSSProperties = {
    left: `${box.x}%`,
    top: `${box.y}%`,
    width: `${box.w}%`,
    height: `${box.h}%`,
    transform: box.rot ? `rotate(${box.rot}deg)` : undefined,
    background: block.type !== "image" && box.bg ? box.bg : undefined,
  };
  const text = textOf(block);
  const cls = ["zine-box", block.type === "image" ? "image" : "text", selected && "selected", editing && "editing", overflow && "overflow"].filter(Boolean).join(" ");

  return (
    <div
      className={cls}
      style={style}
      data-testid={`zine-box-${index}`}
      onPointerDown={(e) => !editing && onPointerDown(e)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onEdit();
      }}
      title={overflow ? "The text runs past the bottom of its box. Make the box bigger or the text smaller." : undefined}
    >
      {block.type === "image" ? (
        url ? (
          <img src={url} alt={text} draggable={false} style={{ objectFit: box.fit === "contain" ? "contain" : "cover" }} />
        ) : (
          <div className="zine-missing">{block.src ? "Picture not found" : "No picture"}</div>
        )
      ) : editing ? (
        // Its own element (key), so the words the browser typed into it are thrown away
        // when typing ends, instead of staying next to the words drawn from the text.
        <div
          key="typing"
          ref={areaRef}
          className="zine-text editable"
          style={textStyle}
          contentEditable
          suppressContentEditableWarning
          spellCheck
          role="textbox"
          aria-multiline="true"
          data-placeholder="Type here"
          data-testid="zine-textarea"
          onInput={(e) => {
            const el = e.currentTarget;
            const cmd = typingPicker(el);
            if (cmd) {
              const sel = window.getSelection();
              const r = sel && sel.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null;
              onEmoji({ ...(r && (r.width || r.height) ? { top: r.bottom + 4, left: r.left } : { top: 80, left: 40 }), kind: cmd.kind, group: cmd.group });
            }
            onText(domToRuns(el), !typed.current);
            typed.current = true;
          }}
          onKeyDown={(e) => {
            const mod = e.metaKey || e.ctrlKey;
            const key = e.key.toLowerCase();
            if (mod && (key === "b" || key === "i" || key === "u")) {
              e.preventDefault();
              document.execCommand("styleWithCSS", false, "false");
              document.execCommand(key === "b" ? "bold" : key === "i" ? "italic" : "underline");
            } else if (e.key === "Enter") {
              // A line break, not a new <div>.
              e.preventDefault();
              document.execCommand("insertLineBreak");
            }
          }}
          onPaste={(e) => {
            // Pasted text comes in plain; marks are added here.
            e.preventDefault();
            document.execCommand("insertText", false, e.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n"));
          }}
          onBlur={() => {
            if (!holdEditing) onDoneEditing();
          }}
        />
      ) : (
        <div key="shown" ref={textRef} className={text ? "zine-text" : "zine-text placeholder"} style={textStyle}>
          {text
            ? block.runs.map((r, k) => (
                <span key={k} style={{ fontWeight: r.bold ? 700 : undefined, fontStyle: r.italic ? "italic" : undefined, textDecoration: r.underline ? "underline" : undefined }}>
                  {r.text}
                </span>
              ))
            : "Double-click to type"}
        </div>
      )}
      {selected && !editing && (
        <>
          {(["nw", "ne", "sw", "se"] as const).map((h) => (
            <span key={h} className={`zine-handle ${h}`} onPointerDown={(e) => onPointerDown(e, h)} />
          ))}
          <span className="zine-handle rot" title="Drag to rotate (Shift: 15° steps)" onPointerDown={(e) => onPointerDown(e, "rot")} />
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ toolbar

const SWATCHES = ["#000000", "#ffffff", "#e0245e", "#ff7a00", "#ffd400", "#17a34a", "#1d6fe0", "#7c3aed"];

function ZineToolbar({
  block,
  onAddText,
  onAddImage,
  onPatch,
  marks,
  onMark,
  onDelete,
  onDuplicate,
  onRestack,
}: {
  block: Block | undefined;
  onAddText: () => void;
  onAddImage: () => void;
  onPatch: (patch: Partial<ZineBox>) => void;
  /** The marks of the selected words (or the whole box); null when no text box is selected. */
  marks: Record<Mark, boolean> | null;
  onMark: (mark: Mark) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onRestack: (to: "front" | "back" | "forward" | "backward") => void;
}) {
  const box = block?.box;
  const isText = block && block.type !== "image";
  const sizes = useMemo(() => [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 60, 72, 96], []);
  return (
    <div className="editor-toolbar zine-toolbar" data-testid="zine-toolbar">
      <button className="btn small" onClick={onAddText} data-testid="zine-add-text" title="Add a text box (or double-click the page)">
        + Text
      </button>
      <button className="btn small" onClick={onAddImage} data-testid="zine-add-image" title={isTauri ? "Add a picture (or drag one onto the page)" : "Add a picture (or drop one onto the page)"}>
        + Picture
      </button>
      {box && <span className="zine-sep" />}
      {box && isText && (
        <>
          <select aria-label="Font" value={box.font ?? "serif"} onChange={(e) => onPatch({ font: e.target.value as ZineFont })} data-testid="zine-font">
            {Object.entries(ZINE_FONTS).map(([id, f]) => (
              <option key={id} value={id}>
                {f.label}
              </option>
            ))}
          </select>
          <select aria-label="Size" value={box.size ?? DEFAULT_TEXT_SIZE} onChange={(e) => onPatch({ size: Number(e.target.value) })} data-testid="zine-size">
            {[...new Set([...sizes, box.size ?? DEFAULT_TEXT_SIZE])]
              .sort((a, b) => a - b)
              .map((s) => (
                <option key={s} value={s}>
                  {s} pt
                </option>
              ))}
          </select>
          {(
            [
              ["bold", "Bold", <b key="b">B</b>],
              ["italic", "Italic", <i key="i">I</i>],
              ["underline", "Underline", <u key="u">U</u>],
            ] as const
          ).map(([mark, label, icon]) => {
            const plain = !ZINE_FONTS[(box.font ?? "serif") as ZineFont]?.styles && mark !== "underline";
            return (
              <button
                key={mark}
                className={marks?.[mark] ? "icon-btn on" : "icon-btn"}
                aria-pressed={!!marks?.[mark]}
                // Keep the selection in the text box while clicking.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onMark(mark)}
                title={`${label} (${MOD}${mark[0].toUpperCase()}): select words to mark only them${plain ? `. ${ZINE_FONTS[box.font as ZineFont].label} has no ${mark} style, so it prints regular` : ""}`}
                data-testid={`zine-${mark}`}
              >
                {icon}
              </button>
            );
          })}
          <div className="segmented" role="group" aria-label="Alignment">
            {(["left", "center", "right"] as const).map((a) => (
              <button key={a} className={(box.align ?? "left") === a ? "on" : ""} onClick={() => onPatch({ align: a })} title={`Align ${a}`}>
                {a === "left" ? "⟸" : a === "center" ? "⟺" : "⟹"}
              </button>
            ))}
          </div>
          <ColorPick label="Text colour" value={box.color ?? "#000000"} onChange={(c) => onPatch({ color: c === "#000000" ? undefined : c })} />
          <ColorPick label="Fill" value={box.bg} allowNone onChange={(c) => onPatch({ bg: c })} />
        </>
      )}
      {box && !isText && (
        <div className="segmented" role="group" aria-label="Fit">
          <button className={box.fit !== "contain" ? "on" : ""} onClick={() => onPatch({ fit: "cover" })} title="Fill the box, cropping the edges">
            Fill
          </button>
          <button className={box.fit === "contain" ? "on" : ""} onClick={() => onPatch({ fit: "contain" })} title="Show the whole picture">
            Fit
          </button>
        </div>
      )}
      {box && (
        <>
          <label className="zine-rot" title="Rotation in degrees">
            ↻
            <input type="number" step={1} value={Math.round(box.rot ?? 0)} onChange={(e) => onPatch({ rot: Number(e.target.value) || undefined })} aria-label="Rotation" />°
          </label>
          <span className="zine-sep" />
          <button className="btn small ghost" onClick={() => onRestack("front")} title="Bring to front">
            Front
          </button>
          <button className="btn small ghost" onClick={() => onRestack("back")} title="Send to back">
            Back
          </button>
          <button className="btn small ghost" onClick={onDuplicate} title={`Duplicate (${MOD}D)`}>
            Duplicate
          </button>
          <button className="icon-btn" onClick={onDelete} title="Delete (Delete key)" data-testid="zine-delete">
            <Trash />
          </button>
        </>
      )}
    </div>
  );
}

function ColorPick({ label, value, onChange, allowNone }: { label: string; value: string | undefined; onChange: (c: string | undefined) => void; allowNone?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="zine-color" onMouseLeave={() => setOpen(false)}>
      <button className="icon-btn" onClick={() => setOpen((v) => !v)} title={label} aria-label={label}>
        <span className={value ? "chip" : "chip none"} style={value ? { background: value } : undefined} />
        <small>{label === "Fill" ? "Fill" : "A"}</small>
      </button>
      {open && (
        <div className="menu zine-swatches">
          {allowNone && (
            <button className="chip none" title="None" onClick={() => onChange(undefined)}>
              <span />
            </button>
          )}
          {SWATCHES.map((c) => (
            <button key={c} className="chip" style={{ background: c }} title={c} onClick={() => onChange(c)} />
          ))}
          <input type="color" value={value ?? "#ffffff"} onChange={(e) => onChange(e.target.value)} aria-label={`${label}: any colour`} />
        </div>
      )}
    </div>
  );
}
