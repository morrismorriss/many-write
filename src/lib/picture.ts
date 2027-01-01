// A picture as Word and e-book readers can all show it: a PNG with its size.

/** Tall enough to print sharply at the height of a line. */
const MAX_HEIGHT = 300;

export async function asPng(url: string): Promise<{ data: string; width: number; height: number }> {
  const img = new Image();
  img.src = url;
  await img.decode();
  // A drawing (SVG) may not say its size.
  const w = img.naturalWidth || 300;
  const h = img.naturalHeight || 150;
  const scale = /^data:image\/svg/.test(url) ? MAX_HEIGHT / h : Math.min(1, MAX_HEIGHT / h);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { data: canvas.toDataURL("image/png").split(",")[1], width: canvas.width, height: canvas.height };
}
