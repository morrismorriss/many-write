// Printing. The browser engine inside the app prints whatever is on screen,
// which is the app itself. So the typeset pages are laid out in an element only
// the printer sees (#print-pages; the rules are in styles.css).

import { isTauri } from "./backend";

export interface PrintedPages {
  /** Size of a page in points. */
  width: number;
  height: number;
  svgs: string[];
}

/**
 * Landscape pages (a zine's sheets) turned a quarter, to fill upright paper. The
 * sheet comes out of the printer the same, and nobody has to choose "landscape":
 * WebKit ignores the page's own orientation and would shrink it to fit.
 */
export function upright({ width, height, svgs }: PrintedPages): PrintedPages {
  if (width <= height) return { width, height, svgs };
  const turn = (svg: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${height} ${width}" width="${height}pt" height="${width}pt"><g transform="translate(${height} 0) rotate(90)">${svg
      .replace(/^<\?xml[^>]*\?>\s*/, "")
      .replace(/^<svg[^>]*>/, (tag) => tag.replace(/\s(width|height)="[^"]*"/g, "").replace(/>$/, ` width="${width}" height="${height}">`))}</g></svg>`;
  return { width: height, height: width, svgs: svgs.map(turn) };
}

let cleanUp: (() => void) | null = null;

/** Take the pages of the last print away again. */
export function clearPrintPages() {
  cleanUp?.();
  cleanUp = null;
}

/** Open the system's print dialog for these pages. */
export async function printPages(pages: PrintedPages): Promise<void> {
  const { width, height, svgs } = upright(pages);
  clearPrintPages();
  const urls = svgs.map((svg) => URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })));
  const host = document.createElement("div");
  host.id = "print-pages";
  // WebKit (Mac, Linux) measures a printed page's height wrongly, so there only the width is set.
  if (!/Chrome\//.test(navigator.userAgent)) host.className = "by-width";
  const size = document.createElement("style");
  size.textContent = `@page { size: ${width}pt ${height}pt; margin: 0; }`;
  cleanUp = () => {
    window.removeEventListener("afterprint", clearPrintPages);
    host.remove();
    size.remove();
    urls.forEach((u) => URL.revokeObjectURL(u));
  };
  const images = urls.map((u) => {
    const sheet = document.createElement("div");
    const img = document.createElement("img");
    img.src = u;
    sheet.append(img);
    host.append(sheet);
    return img;
  });
  document.head.append(size);
  document.body.append(host);
  try {
    // A page that is still loading would print blank.
    await Promise.all(images.map((img) => img.decode()));
  } catch (e) {
    clearPrintPages();
    throw new Error("the pages could not be drawn", { cause: e });
  }
  // On a Mac the desktop dialog opens on its own and says nothing when it closes,
  // so there the pages stay (unseen) until the next print or until the project closes.
  const silent = isTauri && /Mac/.test(navigator.platform);
  if (!silent) window.addEventListener("afterprint", clearPrintPages);
  try {
    await window.print();
  } catch (e) {
    clearPrintPages();
    throw e;
  }
}
