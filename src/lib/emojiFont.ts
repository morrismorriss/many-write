// The emoji and symbol faces the typesetter prints with, loaded into the webview so
// both look on screen the way they will look on the page: emoji in outline, from the
// bundled Noto Emoji, rather than the computer's own colour emoji; letters a writing
// font lacks (Greek, arrows…) from the bundled Cousine.

import { call } from "./backend";

/** The CSS family names; every writing font stack lists them after its own faces. */
const FACES = [
  { css: "MW Emoji", family: "Noto Emoji", bold: false, italic: false },
  ...[false, true].flatMap((bold) => [false, true].map((italic) => ({ css: "MW Symbols", family: "Cousine", bold, italic }))),
];

let loading: Promise<void> | null = null;

/** Load the bundled faces once. A failure leaves the system's fonts in place. */
export function loadEmojiFont(): Promise<void> {
  loading ??= Promise.all(
    FACES.map(async (f) => {
      try {
        const b64 = await call<string>("typst.font", { family: f.family, bold: f.bold, italic: f.italic });
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const face = new FontFace(f.css, bytes, { weight: f.bold ? "700" : "400", style: f.italic ? "italic" : "normal" });
        await face.load();
        document.fonts.add(face);
      } catch {
        /* no bundled face: the system's font is close enough */
      }
    }),
  ).then(() => undefined);
  return loading;
}
