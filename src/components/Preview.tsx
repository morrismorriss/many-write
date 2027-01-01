import { useEffect, useMemo, useRef, useState } from "react";
import { call } from "../lib/backend";
import { generateTypst, elementId } from "../formats/typst";
import { generateZineTypst, impose, zineLayout } from "../formats/zine";
import type { ProjectStore } from "../project/store";
import type { Theme } from "../themes/themes";
import { useStore } from "../lib/useStore";
import { ChevronLeft, ChevronRight, Printer, Warning } from "./icons";
import { StatsPanel } from "./Widgets";
import { ExportMenu } from "./Menus";
import { printProject } from "./PrintDialog";
import { MOD_KEY } from "../lib/keys";
import { Popover } from "./Popover";

export interface CompileReport {
  ok: boolean;
  pageCount: number;
  pageWidth: number;
  pageHeight: number;
  errors: { message: string }[];
  warnings: { message: string }[];
  elementPages: number[];
  elementLastPages: number[];
  /** Baseline of each element's first line on its first page, in points from the top (0 = none). */
  elementTops?: number[];
  /** Baseline of each element's last line on its last page. */
  elementBottoms?: number[];
  issues: { id: string; kind: string; page: number; problem: string; message: string }[];
  compileMs: number;
}

interface Props {
  store: ProjectStore;
  theme: Theme;
  cursor: { docId: string; index: number } | null;
  /** Show the page the cursor is on as you write. */
  follow: boolean;
  onJump: (elementId: string) => void;
  onReport?: (r: CompileReport, ids: string[]) => void;
}

const DEBOUNCE_MS = 250;

export function Preview({ store, theme, cursor, follow, onJump, onReport }: Props) {
  const version = useStore(store);
  const [report, setReport] = useState<CompileReport | null>(null);
  const [ids, setIds] = useState<string[]>([]);
  const [gen, setGen] = useState(0);
  const [page, setPage] = useState(0);
  const [svgUrl, setSvgUrl] = useState<string | null>(null);
  const [issuesOpen, setIssuesOpen] = useState(false);
  const [foldOpen, setFoldOpen] = useState(false);
  /** Zines: show the printed sheets (as they go through the printer), or each page on its own. */
  const [zineView, setZineView] = useState<"sheets" | "pages">("sheets");
  const zine = store.template.mode === "zine";
  /** The view the shown report was typeset for (the toggle can be ahead of it while it typesets). */
  const [shownView, setShownView] = useState<"sheets" | "pages">("sheets");
  const foldRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const pending = useRef(false);
  const latest = useRef<() => Promise<void>>(async () => {});

  const matchTheme = theme.previewMatchesTheme;
  const fills = useMemo(
    () => (matchTheme ? { pageFill: theme.colors.background, textFill: theme.colors.text } : {}),
    [matchTheme, theme.colors.background, theme.colors.text],
  );

  // Compile (debounced, one at a time; the newest request wins).
  // eslint-disable-next-line react-hooks/refs -- always holds the newest render's version; only called from timers
  latest.current = async () => {
    if (busy.current) {
      pending.current = true;
      return;
    }
    busy.current = true;
    try {
      const g = zine
        ? generateZineTypst(store.data.title, store.data.settings.zineLayout, store.zinePages(), { sheets: zineView === "sheets", guides: store.data.settings.zineGuides !== false })
        : generateTypst(store.template, store.meta(), store.manuscriptItems(), { ...fills, production: store.productionOptions() });
      const r = await call<CompileReport>("typst.compile", { source: g.source, elements: g.elements, root: store.root });
      setReport(r);
      setShownView(zineView);
      onReport?.(r, g.elements.map((e) => e.id));
      if (r.ok) {
        // eslint-disable-next-line react-hooks/immutability -- the store is a shared object, not React state
        store.lastTypeset = { report: r, ids: g.elements.map((e) => e.id) };
        setIds(g.elements.map((e) => e.id));
        setGen((x) => x + 1);
      }
    } catch (e) {
      setReport({ ok: false, pageCount: 0, pageWidth: 0, pageHeight: 0, errors: [{ message: String(e) }], warnings: [], elementPages: [], elementLastPages: [], elementTops: [], elementBottoms: [], issues: [], compileMs: 0 });
    } finally {
      busy.current = false;
      if (pending.current) {
        pending.current = false;
        void latest.current();
      }
    }
  };

  useEffect(() => {
    const t = window.setTimeout(() => void latest.current(), DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [version, fills, zineView]);

  // Zines: show the page being edited, or the side of the sheet it is printed on.
  useEffect(() => {
    if (!zine || !store.selectedId) return;
    const pages = store.zinePages();
    const i = pages.findIndex((p) => p.id === store.selectedId);
    if (i < 0) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the preview follows the page being edited
    if (zineView === "pages") return setPage(i);
    const side = impose(zineLayout(store.data.settings.zineLayout), pages.length).findIndex((s) => s.slots.some((slot) => slot.page === i));
    if (side >= 0) setPage(side);
  }, [zine, store.selectedId, zineView, store.data.settings.zineLayout]); // eslint-disable-line react-hooks/exhaustive-deps -- only when another page or layout is chosen, so browsing the preview is not undone

  const pageCount = report?.ok ? report.pageCount : (report?.pageCount ?? 0);
  const clampedPage = Math.min(page, Math.max(0, (report?.pageCount ?? 1) - 1));

  // Follow the cursor: show the page holding the line being edited.
  useEffect(() => {
    if (!follow || !cursor || !report?.ok || !ids.length) return;
    let best = -1;
    for (let i = 0; i < ids.length; i++) {
      const [doc, idx] = ids[i].split("#");
      if (doc !== cursor.docId) continue;
      if (Number(idx) <= cursor.index || best < 0) best = i;
      if (Number(idx) >= cursor.index) break;
    }
    const p = best >= 0 ? report.elementPages[best] : 0;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the preview follows the cursor
    if (p > 0) setPage(p - 1);
  }, [cursor?.docId, cursor?.index, follow, gen]); // eslint-disable-line react-hooks/exhaustive-deps -- `gen` changes with every new report

  // Render the current page to SVG.
  useEffect(() => {
    if (!gen) return;
    let cancelled = false;
    let url: string | null = null;
    void call<{ svg: string | null }>("typst.page", { index: clampedPage }).then((r) => {
      if (cancelled || !r.svg) return;
      url = URL.createObjectURL(new Blob([r.svg], { type: "image/svg+xml" }));
      setSvgUrl(url);
    });
    return () => {
      cancelled = true;
      if (url) window.setTimeout(() => URL.revokeObjectURL(url!), 1000);
    };
  }, [gen, clampedPage]);

  const issues = report?.issues ?? [];
  const go = (p: number) => setPage(Math.max(0, Math.min(pageCount - 1, p)));

  return (
    <div className="preview" data-testid="preview">
      <div className="preview-bar">
        <div className="pager">
          <button className="icon-btn" onClick={() => go(clampedPage - 1)} disabled={clampedPage <= 0} aria-label="Previous page">
            <ChevronLeft />
          </button>
          <span className="page-label" data-testid="page-label">
            {zine && shownView === "sheets" ? sheetLabel(clampedPage, pageCount, zineLayout(store.data.settings.zineLayout).duplex) : `Page ${pageCount ? clampedPage + 1 : 0} of ${pageCount}`}
          </span>
          <button className="icon-btn" onClick={() => go(clampedPage + 1)} disabled={clampedPage >= pageCount - 1} aria-label="Next page">
            <ChevronRight />
          </button>

        </div>
        {zine && (
          <div className="segmented zine-view" role="group" aria-label="Show" ref={foldRef}>
            <button className={zineView === "sheets" ? "on" : ""} onClick={() => setZineView("sheets")} title="The sheets as they are printed" data-testid="zine-view-sheets">
              Sheets
            </button>
            <button className={zineView === "pages" ? "on" : ""} onClick={() => setZineView("pages")} title="Each page on its own, in reading order" data-testid="zine-view-pages">
              Pages
            </button>
            <button onClick={() => setFoldOpen((v) => !v)} title="How to print, cut and fold it" aria-label="How to print, cut and fold it" data-testid="zine-how">
              ?
            </button>
            {foldOpen && (
              <Popover anchor={foldRef} align="left" className="zine-steps" onMouseLeave={() => setFoldOpen(false)}>
                <strong>{zineLayout(store.data.settings.zineLayout).name}</strong>
                <ol>
                  {zineLayout(store.data.settings.zineLayout).steps.map((t, k) => (
                    <li key={k}>{t}</li>
                  ))}
                </ol>
              </Popover>
            )}
          </div>
        )}
        <div className="layout-status" ref={statusRef}>
          {store.inProduction && <span className="status prod" title="Page numbers are locked">Locked</span>}
          {report && !report.ok ? (
            <span className="status warn" title={report.errors.map((e) => e.message).join("\n")}>
              <Warning /> Typesetting error
            </span>
          ) : issues.length === 0 ? null : (
            <button className="status warn" data-testid="orphan-status" onClick={() => setIssuesOpen((v) => !v)}>
              <Warning /> {issues.length} layout {issues.length === 1 ? "issue" : "issues"}
            </button>
          )}
          <StatsPanel store={store} report={report} ids={ids} />
          <button className="btn ghost small" onClick={() => void printProject(store)} title={`Print the typeset pages (${MOD_KEY}P)`} data-testid="print-btn">
            <Printer /> Print
          </button>
          <ExportMenu store={store} onJump={onJump} />
          {issuesOpen && issues.length > 0 && (
            <Popover anchor={statusRef} align="right" className="issues" onMouseLeave={() => setIssuesOpen(false)}>
              {issues.map((i, k) => (
                <button key={k} className="menu-item" onClick={() => { setPage(i.page - 1); onJump(i.id); setIssuesOpen(false); }}>
                  {i.message}
                </button>
              ))}
            </Popover>
          )}
        </div>
      </div>
      <div className="preview-scroll">
        {svgUrl ? (
          <img className={matchTheme ? "page themed" : "page"} src={svgUrl} alt={`Page ${clampedPage + 1}`} style={report?.pageWidth ? { aspectRatio: `${report.pageWidth} / ${report.pageHeight}` } : undefined} />
        ) : (
          <div className="page placeholder">Typesetting…</div>
        )}
        {report && !report.ok && <div className="preview-error">{report.errors[0]?.message}</div>}
      </div>
    </div>
  );
}

/** "Sheet 2, back" for a duplex zine; "Sheet 1" for one printed on one side. */
function sheetLabel(index: number, count: number, duplex: boolean): string {
  if (!count) return "Sheet 0";
  if (!duplex) return `Sheet ${index + 1} of ${count}`;
  return `Sheet ${Math.floor(index / 2) + 1} of ${count / 2}, ${index % 2 ? "back" : "front"}`;
}

export { elementId };
