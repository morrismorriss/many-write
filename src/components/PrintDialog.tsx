// Printing: what to print, then the system's own print window. The pages are the ones the PDF export makes.

import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { generateTypst } from "../formats/typst";
import { generateZineTypst, zineLayout } from "../formats/zine";
import { call } from "../lib/backend";
import { printPages, type PrintedPages } from "../lib/print";
import { roleOf, walkNodes, type BinderNode } from "../project/model";
import type { ProjectStore } from "../project/store";
import { exportProject } from "./Menus";

/** The open scene, chapter or page, if it is one that prints. */
function openPart(store: ProjectStore): BinderNode | null {
  const node = store.selectedId ? store.node(store.selectedId) : null;
  const role = node && roleOf(store.data, node.id);
  if (store.single || store.template.mode === "zine" || !node || node.role || !["manuscript", "front", "back"].includes(role ?? "")) return null;
  return node;
}

/** Every page (a zine: its sheets), or only the pages `part` is on, numbered as in the whole. */
async function typesetPages(store: ProjectStore, part: BinderNode | null): Promise<PrintedPages> {
  const { settings, title } = store.data;
  if (store.template.mode === "zine") {
    const g = generateZineTypst(title, zineLayout(settings.zineLayout).id, store.zinePages(), { sheets: true, guides: settings.zineGuides !== false });
    return call<PrintedPages>("typst.print", { source: g.source, root: store.root });
  }
  await store.checkBreakPicture();
  const g = generateTypst(store.template, store.meta(), store.manuscriptItems(), { production: store.productionOptions() });
  if (!part) return call<PrintedPages>("typst.print", { source: g.source, root: store.root });
  const ids = new Set<string>();
  walkNodes([part], (n) => void ids.add(n.id));
  const only = g.elements.flatMap((e, i) => (ids.has(e.id.split("#")[0]) ? [i] : []));
  const pages = await call<PrintedPages>("typst.print", { source: g.source, root: store.root, elements: g.elements, only });
  if (!pages.svgs.length) throw new Error(`there is nothing written in “${part.title}” yet`);
  return pages;
}

let printing = false;

/** Ask what to print, then print it. */
export async function printProject(store: ProjectStore) {
  if (printing) return;
  printing = true;
  try {
    const part = openPart(store);
    const choice = await askWhat(store, part);
    if (!choice) return;
    await store.flushAll();
    await printPages(await typesetPages(store, choice === "part" ? part : null));
  } catch (e) {
    store.toast(`Could not print: ${(e as Error).message ?? String(e)}. You can save a PDF and print that instead.`, "error", { label: "Export PDF…", run: () => void exportProject(store, "pdf") });
  } finally {
    printing = false;
  }
}

type Choice = "all" | "part";

function askWhat(store: ProjectStore, part: BinderNode | null): Promise<Choice | null> {
  return new Promise((resolve) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const done = (choice: Choice | null) => {
      root.unmount();
      host.remove();
      resolve(choice);
    };
    root.render(<PrintDialog store={store} part={part} onDone={done} />);
  });
}

function PrintDialog({ store, part, onDone }: { store: ProjectStore; part: BinderNode | null; onDone: (choice: Choice | null) => void }) {
  const [choice, setChoice] = useState<Choice>("all");
  const go = useRef<HTMLButtonElement>(null);
  useEffect(() => go.current?.focus(), []);
  const zine = store.template.mode === "zine" ? zineLayout(store.data.settings.zineLayout) : null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onDone(null)}>
      <form
        className="modal small"
        role="dialog"
        aria-label="Print"
        data-testid="print-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          onDone(choice);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") onDone(null);
        }}
      >
        <div className="modal-head">
          <h2>Print</h2>
        </div>
        {part && (
          <div className="segmented" data-testid="print-what">
            <button type="button" className={choice === "all" ? "on" : ""} aria-pressed={choice === "all"} onClick={() => setChoice("all")} data-testid="print-all">
              Everything
            </button>
            <button type="button" className={choice === "part" ? "on" : ""} aria-pressed={choice === "part"} onClick={() => setChoice("part")} data-testid="print-part">
              Only “{part.title}”
            </button>
          </div>
        )}
        {zine ? (
          <p className="small-text" data-testid="print-flip">
            <strong>{zine.duplex ? `Print on both sides and flip on the ${zine.sheet.w > zine.sheet.h ? "short" : "long"} edge.` : "Print on one side only."}</strong> The pages come out as folding sheets, on US letter paper. Choose actual size (100%), not “fit to page”.
          </p>
        ) : (
          <p className="muted small-text">
            {choice === "part" ? "Prints the pages it is on, with the same page numbers as the whole project." : "The same pages as the PDF."} Choose actual size (100%) in the next window.
          </p>
        )}
        <div className="modal-foot">
          <button type="button" className="btn ghost" onClick={() => onDone(null)}>
            Cancel
          </button>
          <button ref={go} type="submit" className="btn primary" data-testid="print-go">
            Print…
          </button>
        </div>
      </form>
    </div>
  );
}
