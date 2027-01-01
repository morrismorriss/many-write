import { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import Text from "@tiptap/extension-text";
import Bold from "@tiptap/extension-bold";
import Italic from "@tiptap/extension-italic";
import HardBreak from "@tiptap/extension-hard-break";
import { ElementNode, ImageNode, NoteRefNode, ScriptDocument, ScriptKeys, UnderlineMark, blocksToContent, docToBlocks, insertCitation, insertEmoji, insertNoteRef, setLineType, type SearchHighlight } from "./extensions";
import { CitationDialog } from "../components/CitationDialog";
import { NoteDialog } from "../components/NoteDialog";
import { EmojiPopover, type EmojiPoint, type PickerKind } from "../components/EmojiPicker";
import { SceneBreakPopover } from "../components/SceneBreaks";
import { defaultSceneBreak, newId, roleOf } from "../project/model";
import { elementLabel, hasType, type ElementType, type Template } from "../formats/templates";
import { parseInline, serializeRuns, parseDoc, serializeDoc, type Block } from "../formats/markdown";
import { noteEntry } from "../formats/citations";
import type { ProjectStore } from "../project/store";
import { imageUrl, pickImage } from "../lib/backend";
import { ChevronDown } from "../components/icons";
import { sceneBreakText } from "../formats/typst";

/** What the keys do in this format, shown under the editor. */
function editorHint(template: Template): string {
  if (!template.tabCycle.length) return "Type / for blocks · Tab indents";
  const enter = template.emptyCycle.length ? "Enter on an empty line switches type" : "Enter after a heading starts text";
  return `Tab cycles types · ${enter} · / for the menu`;
}

/** The scene break the writer chose, shown in the editor as on the page. Undefined where it has the format's own look. */
function useSceneBreakStyle(store: ProjectStore): React.CSSProperties | undefined {
  const mark = store.sceneBreak();
  const style = mark && (mark.style !== defaultSceneBreak(store.data.template) || store.data.template === "book") ? mark.style : undefined;
  const img = mark?.image;
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the old picture must not show while the new one loads
    setUrl(null);
    if (img) void imageUrl(store.abs(img)).then(setUrl, () => setUrl(null));
  }, [store, img]);
  if (!style) return undefined;
  if (url) return { ["--break-img" as string]: `url("${url}")` };
  return { ["--break" as string]: JSON.stringify(sceneBreakText(style)) };
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = isMac ? "⌘⌥" : "Ctrl+Alt+";

/** The editor extensions every editor in the app shares. */
/** Formats whose manuscript can cite sources with "/cite". */
const CITING = ["essay", "book", "article", "document"];

function extensions(
  store: ProjectStore,
  opts: {
    docId: string;
    template: () => Template;
    names: () => string[];
    search: () => SearchHighlight | null;
    hint?: () => { text: string; type?: ElementType } | null;
    citations?: () => boolean;
    requestCitation?: () => void;
    requestNote?: () => void;
    requestEmoji?: (kind: PickerKind, group?: string) => void;
  },
) {
  return [
    ScriptDocument,
    Text,
    ElementNode,
    NoteRefNode,
    ImageNode.configure({ getRoot: () => store.root, loadUrl: imageUrl }),
    Bold,
    Italic,
    UnderlineMark,
    HardBreak,
    ScriptKeys.configure({
      getTemplate: opts.template,
      getNames: opts.names,
      getSearch: opts.search,
      getHint: opts.hint ?? (() => null),
      notify: (message) => store.toast(message),
      getCitations: () => (opts.citations?.() ? { sources: store.sources, style: store.citationStyle } : null),
      requestCitation: opts.requestCitation,
      requestEmoji: opts.requestEmoji,
      getNotePlacement: () => (opts.citations?.() ? store.notePlacement : null),
      requestNote: opts.requestNote,
      addNote: (id, runs) => store.addNote(opts.docId, id, runs),
      onCite: (id) => store.touchSource(id),
      pickImage: async () => {
        const f = await pickImage();
        if (!f) return null;
        try {
          return await store.addImage(f.name, f);
        } catch (e) {
          store.toast(`Could not add the image: ${(e as Error).message}`, "error");
          return null;
        }
      },
    }),
  ];
}

interface Props {
  store: ProjectStore;
  docId: string;
  template: Template;
  onCursor: (docId: string, index: number) => void;
  header?: React.ReactNode;
  guides?: string[];
  /** Put the cursor on this line (jump to a layout issue or a search result). */
  focusReq?: { index: number; n: number; from?: number; to?: number } | null;
  search?: SearchHighlight | null;
  spellcheck: boolean;
}

export function EditorPane({ store, docId, template, onCursor, header, guides = [], focusReq, search, spellcheck }: Props) {
  const doc = store.docState(docId)!;
  const templateRef = useRef(template);
  // eslint-disable-next-line react-hooks/refs -- keeps the newest value for the editor's callbacks
  templateRef.current = template;
  const namesRef = useRef<string[]>([]);
  const searchRef = useRef<SearchHighlight | null>(null);
  // eslint-disable-next-line react-hooks/refs -- keeps the newest value for the editor's callbacks
  searchRef.current = search ?? null;
  const [lineType, setType] = useState<ElementType>(template.firstElement);
  const [menuOpen, setMenuOpen] = useState(false);
  const [citing, setCiting] = useState(false);
  const [noteEdit, setNoteEdit] = useState<{ id: string; isNew: boolean } | null>(null);
  const [emojiAt, setEmojiAt] = useState<EmojiPoint | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const citable = () => CITING.includes(templateRef.current.id) && ["manuscript", "archive"].includes(roleOf(store.data, docId) ?? "");
  const extRev = useRef(doc.externalRev);
  const breakStyle = useSceneBreakStyle(store);
  /** The scene break that was clicked: the choices open under it. */
  const [breakAt, setBreakAt] = useState<HTMLElement | null>(null);
  const hint = () => {
    const h = store.hintFor(docId);
    return h && (!h.type || hasType(templateRef.current, h.type)) ? h : h ? { text: h.text } : null;
  };
  /** An empty document starts on the line type its hint is for (a dedication is centred…). */
  const initial = (blocks: Block[]) => {
    const h = hint();
    return blocksToContent(blocks.length || !h?.type ? blocks : [{ type: h.type, runs: [] }], template);
  };

  /** "/emoji" and "/symbol": the picker opens under the caret. */
  const openEmoji = (kind: PickerKind, group?: string) => {
    const view = editorRef.current?.view;
    if (!view) return;
    const c = view.coordsAtPos(view.state.selection.from);
    setEmojiAt({ top: c.bottom + 4, left: c.left, kind, group });
  };

  const editor = useEditor({
    // eslint-disable-next-line react-hooks/refs -- the callbacks only read the refs later, on editor events
    extensions: extensions(store, { docId, template: () => templateRef.current, names: () => namesRef.current, search: () => searchRef.current, hint, citations: citable, requestCitation: () => setCiting(true), requestNote: () => setNoteEdit({ id: newId(), isNew: true }), requestEmoji: openEmoji }),
    // eslint-disable-next-line react-hooks/refs -- reads the template set just above; used once, when the editor is made
    content: initial(doc.blocks),
    autofocus: "end",
    editorProps: {
      attributes: {
        class: `mw-editor mode-${template.mode} tmpl-${template.id}`,
        spellcheck: String(spellcheck),
        "data-testid": "editor",
      },
      handleClickOn: (view, _pos, node, nodePos) => {
        if (node.type.name === "element" && ["scene_break", "divider"].includes(node.attrs.type as string) && store.sceneBreak() && !store.single) {
          const el = view.nodeDOM(nodePos);
          if (el instanceof HTMLElement) setBreakAt(el);
          return false; // the cursor still goes there
        }
        if (node.type.name !== "noteRef") return false;
        setNoteEdit({ id: node.attrs.id as string, isNew: false });
        return true;
      },
    },
    onUpdate: ({ editor }) => {
      store.updateDoc(docId, docToBlocks(editor.state.doc));
    },
    onTransaction: ({ editor }) => {
      const $from = editor.state.selection.$from;
      setType($from.node(1)?.attrs.type ?? template.firstElement);
      onCursor(docId, $from.index(0));
    },
    onCreate: ({ editor }) => {
      const $from = editor.state.selection.$from;
      setType($from.node(1)?.attrs.type ?? template.firstElement);
      onCursor(docId, $from.index(0));
    },
  });

  // Character names for the picker, refreshed as the manuscript changes.
  // eslint-disable-next-line react-hooks/refs -- keeps the newest value for the editor's callbacks
  namesRef.current = template.mode === "script" ? store.characterNames(docId) : [];
  // eslint-disable-next-line react-hooks/refs -- keeps the newest value for the editor's callbacks
  editorRef.current = editor ?? null;

  useEffect(() => {
    editor?.view.dom.setAttribute("spellcheck", String(spellcheck));
  }, [editor, spellcheck]);

  // Redraw search highlights when the search changes.
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta("mw-search", true));
  }, [editor, search]);

  // Reload when the file changed on disk, or after find & replace.
  useEffect(() => {
    if (!editor || doc.externalRev === extRev.current) return;
    extRev.current = doc.externalRev;
    const { from } = editor.state.selection;
    editor.commands.setContent(initial(doc.blocks), { emitUpdate: false });
    const max = editor.state.doc.content.size - 1;
    editor.commands.setTextSelection(Math.max(1, Math.min(from, max)));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `initial` is new on every render; only a change on disk may reload
  }, [editor, doc.externalRev, doc.blocks, template]);

  useEffect(() => {
    if (!editor || !focusReq) return;
    let pos = 1;
    editor.state.doc.forEach((_n, offset, i) => {
      if (i === focusReq.index) pos = offset + 1;
    });
    const from = pos + (focusReq.from ?? 0);
    const to = focusReq.to !== undefined ? pos + focusReq.to : from;
    editor.chain().focus().setTextSelection({ from, to }).scrollIntoView().run();
  }, [editor, focusReq?.n]); // eslint-disable-line react-hooks/exhaustive-deps -- jumps once per request, not when its details change

  const choose = (type: ElementType) => {
    setMenuOpen(false);
    if (!editor) return;
    setLineType(editor.state, editor.view.dispatch, type);
    editor.commands.focus();
  };

  return (
    <div className="editor-wrap">
      <div className="editor-toolbar">
        <div className="type-menu">
          <button className="type-pill" data-testid="type-pill" onClick={() => setMenuOpen((v) => !v)} title="Line type: Tab cycles, Enter moves on, / opens the block menu">
            {elementLabel(template, lineType)} <ChevronDown width={13} height={13} />
          </button>
          {menuOpen && (
            <div className="menu" onMouseLeave={() => setMenuOpen(false)}>
              {template.elements.map((el, i) => (
                <button key={el.type} className={el.type === lineType ? "menu-item active" : "menu-item"} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(el.type)}>
                  <span>{el.label}</span>
                  {i < 9 && <kbd>{MOD}{i + 1}</kbd>}
                </button>
              ))}
              <div className="menu-hint">
                {editorHint(template)}
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="editor-scroll">
        <div className={breakStyle && "--break-img" in breakStyle ? "editor-column break-own break-img" : breakStyle ? "editor-column break-own" : "editor-column"} style={breakStyle}>
          {header}
          <GuideNotes guides={guides} />
          <EditorContent editor={editor} />
        </div>
      </div>
      {citing && (
        <CitationDialog
          style={store.citationStyle}
          fixedStyle={store.data.template === "essay"}
          notes={store.notePlacement}
          onCancel={() => {
            setCiting(false);
            editor?.commands.focus();
          }}
          onDone={(src, page, style) => {
            setCiting(false);
            if (!editor) return;
            if (style === "chicago-notes") {
              const id = newId();
              if (insertNoteRef(editor.view, id)) store.addNote(docId, id, noteEntry(src, page));
            } else {
              insertCitation(editor.view, src, style, page);
            }
            void store.addSource(src, style);
          }}
        />
      )}
      {breakAt && <SceneBreakPopover store={store} at={breakAt} onClose={() => setBreakAt(null)} />}
      {emojiAt && (
        <EmojiPopover
          at={emojiAt}
          onClose={() => {
            setEmojiAt(null);
            editor?.commands.focus();
          }}
          onPick={(emoji) => {
            if (editorRef.current) insertEmoji(editorRef.current.view, emoji);
            setEmojiAt(null);
          }}
        />
      )}
      {noteEdit && (
        <NoteDialog
          title={noteEdit.isNew ? "Add a note" : "Edit the note"}
          initial={noteEdit.isNew ? "" : serializeRuns(store.noteOf(docId, noteEdit.id)?.runs ?? [])}
          onCancel={() => {
            setNoteEdit(null);
            editor?.commands.focus();
          }}
          onSave={(text) => {
            if (noteEdit.isNew && (!editor || !insertNoteRef(editor.view, noteEdit.id))) return;
            store.addNote(docId, noteEdit.id, parseInline(text));
            setNoteEdit(null);
            editor?.commands.focus();
          }}
          onDelete={
            noteEdit.isNew
              ? undefined
              : () => {
                  store.removeNote(docId, noteEdit.id);
                  setNoteEdit(null);
                  editor?.commands.focus();
                }
          }
        />
      )}
    </div>
  );
}

export function GuideNotes({ guides }: { guides: string[] }) {
  const [open, setOpen] = useState(true);
  if (!guides.length) return null;
  return (
    <section className="guide-panel" aria-label="Writing guides" data-testid="guide-panel">
      <div className="guide-head">
        <span>Writing guides</span>
        <button className="guide-toggle" onClick={() => setOpen((value) => !value)} data-testid="toggle-guides">
          {open ? "Hide guides" : "Show guides"}
        </button>
      </div>
      {open && guides.map((guide, i) => <p className="guide-note" key={i}>{guide}</p>)}
    </section>
  );
}

/** A compact Notion-style editor for the notes panel under the binder. */
export function NotesEditor({ store, nodeId, markdown, template, spellcheck, onChange }: { store: ProjectStore; nodeId: string; markdown: string; template: Template; spellcheck: boolean; onChange: (md: string) => void }) {
  const templateRef = useRef(template);
  const last = useRef(markdown);
  const [emojiAt, setEmojiAt] = useState<EmojiPoint | null>(null);
  const editorRef = useRef<Editor | null>(null);
  /** The picker opens under the caret, the only place notes have to hang it from. */
  const openEmoji = (kind: PickerKind, group?: string) => {
    const view = editorRef.current?.view;
    if (!view) return;
    const c = view.coordsAtPos(view.state.selection.from);
    setEmojiAt({ top: c.bottom + 4, left: c.left, kind, group });
  };
  const editor = useEditor({
    // eslint-disable-next-line react-hooks/refs -- the callbacks only read the refs later, on editor events
    extensions: extensions(store, { docId: nodeId, template: () => templateRef.current, names: () => [], search: () => null, requestEmoji: openEmoji }),
    content: blocksToContent(parseDoc(markdown, "notes").blocks, template),
    editorProps: { attributes: { class: "mw-editor mode-notes notes-editor", spellcheck: String(spellcheck), "data-testid": "notes" } },
    onUpdate: ({ editor }) => {
      const md = serializeDoc({ blocks: docToBlocks(editor.state.doc), frontMatter: null }, "notes");
      last.current = md;
      onChange(md);
    },
  });
  // Outside edits to the notes file.
  useEffect(() => {
    if (!editor || markdown === last.current) return;
    last.current = markdown;
    editor.commands.setContent(blocksToContent(parseDoc(markdown, "notes").blocks, template), { emitUpdate: false });
  }, [editor, markdown, template]);
  // eslint-disable-next-line react-hooks/refs -- keeps the newest value for the editor's callbacks
  editorRef.current = editor ?? null;
  void nodeId;
  return (
    <>
      <EditorContent editor={editor} className="notes-scroll" />
      {emojiAt && (
        <EmojiPopover
          at={emojiAt}
          onClose={() => {
            setEmojiAt(null);
            editor?.commands.focus();
          }}
          onPick={(emoji) => {
            if (editorRef.current) insertEmoji(editorRef.current.view, emoji);
            setEmojiAt(null);
          }}
        />
      )}
    </>
  );
}
