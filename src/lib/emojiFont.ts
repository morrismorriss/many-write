// The emoji face the typesetter prints with, loaded into the webview so an emoji
// looks on screen the way it will look on the page: drawn in outline, from the
// bundled Noto Emoji, rather than the computer's own colour emoji.

import { call } from "./backend";

/** The CSS family name; every writing font stack lists it after its own faces. */
export const EMOJI_FAMILY = "MW Emoji";

let loading: Promise<void> | null = null;

/** Load the bundled emoji face once. A failure leaves the system's emoji in place. */
export function loadEmojiFont(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    try {
      // document.fonts.check() is true for a family with no faces at all, so look
      // for the face itself.
      const bare = (f: string) => f.replace(/^["']|["']$/g, "");
      if ([...document.fonts].some((f) => bare(f.family) === EMOJI_FAMILY)) return;
      const b64 = await call<string>("typst.font", { family: "Noto Emoji", bold: false, italic: false });
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const face = new FontFace(EMOJI_FAMILY, bytes);
      await face.load();
      document.fonts.add(face);
    } catch {
      /* no bundled face: the system emoji font is close enough */
    }
  })();
  return loading;
}
