// Zines: make one, put text and a picture on a page, drag and resize them,
// and export the print PDF. Same environment as smoke.mjs.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";

const { chromium } = createRequire(import.meta.url)("playwright");
const URL = process.env.MW_URL ?? "http://localhost:1420";
const DIR = process.env.MW_E2E_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), "mw-e2e-"));
const SHOTS = process.env.MW_SHOTS ?? "e2e/out";
fs.mkdirSync(SHOTS, { recursive: true });

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A small solid-colour PNG, 200 × 120. */
function png(w, h, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const x of buf) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([r, g, b], y * (w * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1480, height: 920 }, deviceScaleFactor: Number(process.env.MW_DPR ?? 1) });
page.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
let answer = "";
page.on("dialog", (d) => void d.accept(answer));

const title = "Test Zine";
const root = path.join(DIR, title);
fs.rmSync(root, { recursive: true, force: true });
await page.goto(URL);
await page.getByTestId("new-project").click();
await page.getByTestId("tmpl-zine").click();
await page.getByTestId("new-zine-quarter").click();
await page.getByTestId("new-title").fill(title);
await page.getByTestId("new-location").fill(DIR);
await page.getByTestId("create-project").click();
await page.getByTestId("zine-editor").waitFor();

const files = fs.readdirSync(path.join(root, "manuscript")).sort();
ok(files.length === 8 && files[0] === "01-front-cover.md" && files[7] === "08-back-cover.md", `a new zine has 8 pages (${files.join(", ")})`);
const cover = fs.readFileSync(path.join(root, "manuscript/01-front-cover.md"), "utf8");
ok(/^<!-- zine text .*size=30 .*-->\n\*\*Test Zine\*\*\n$/.test(cover), "the cover starts with the title, in bold");
ok((await page.getByTestId("zine-page-label").innerText()).startsWith("Front cover"), "the page label names the cover");

// Type in a new text box.
await page.getByTestId("zine-add-text").click();
await page.getByTestId("zine-textarea").waitFor();
await page.keyboard.type("Hello from the kitchen", { delay: 3 });
await page.getByTestId("zine-page").click({ position: { x: 5, y: 5 } });
await sleep(1600);
let md = fs.readFileSync(path.join(root, "manuscript/01-front-cover.md"), "utf8");
ok(md.includes("x=15 y=29 w=70 h=22 size=12 font=serif align=left -->\nHello from the kitchen"), "a new text box is saved with its place");
ok((await page.getByTestId("zine-box-1").innerText()) === "Hello from the kitchen", "the words show once when typing ends");

// Drag it 60px right and 80px down.
const box = page.getByTestId("zine-box-1");
const b = await box.boundingBox();
const pg = await page.getByTestId("zine-page").boundingBox();
await page.mouse.move(b.x + 20, b.y + 10);
await page.mouse.down();
await page.mouse.move(b.x + 50, b.y + 50, { steps: 4 });
await page.mouse.move(b.x + 80, b.y + 90, { steps: 4 });
await page.mouse.up();
await sleep(1600);
md = fs.readFileSync(path.join(root, "manuscript/01-front-cover.md"), "utf8");
const m = md.match(/zine text x=([\d.]+) y=([\d.]+) w=70 h=22 size=12/);
const ex = 15 + (60 / pg.width) * 100;
const ey = 29 + (80 / pg.height) * 100;
ok(m && Math.abs(Number(m[1]) - ex) < 0.6 && Math.abs(Number(m[2]) - ey) < 0.6, `dragging moves the box (x=${m?.[1]} ≈ ${ex.toFixed(1)}, y=${m?.[2]} ≈ ${ey.toFixed(1)})`);

// Make it bigger, and bold every word from the toolbar (the box is selected, not being typed in).
await page.getByTestId("zine-size").selectOption("18");
await page.getByTestId("zine-bold").click();
await sleep(1600);
md = fs.readFileSync(path.join(root, "manuscript/01-front-cover.md"), "utf8");
ok(/size=18 font=serif align=left -->\n\*\*Hello from the kitchen\*\*\n/.test(md), "size, and bold on the whole box, are saved");

// Undo takes the bold back off.
await page.getByTestId("zine-page").focus();
await page.keyboard.press("Control+z");
await sleep(1600);
md = fs.readFileSync(path.join(root, "manuscript/01-front-cover.md"), "utf8");
ok(/size=18 font=serif align=left -->\nHello from the kitchen\n/.test(md), "undo takes back the last change");

// Mark single words while typing: select "kitchen" and press Ctrl+B, then "from" and underline it from the toolbar.
await page.getByTestId("zine-box-1").dblclick();
await page.getByTestId("zine-textarea").waitFor();
await page.keyboard.press("End");
for (let i = 0; i < 7; i++) await page.keyboard.press("Shift+ArrowLeft");
await page.keyboard.press("Control+b");
ok(await page.getByTestId("zine-bold").evaluate((b) => b.classList.contains("on")), "the toolbar shows the selected word is bold");
await page.keyboard.press("Home");
for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight");
for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowRight");
await page.getByTestId("zine-underline").click();
await page.keyboard.press("End");
await page.keyboard.press("Enter");
// Typing on after a bold word carries on in bold, as in any word processor: turn it off first.
await page.keyboard.press("Control+b");
await page.keyboard.type("second line", { delay: 3 });
await page.getByTestId("zine-page").click({ position: { x: 5, y: 5 } });
await sleep(1600);
md = fs.readFileSync(path.join(root, "manuscript/01-front-cover.md"), "utf8");
ok(md.includes("-->\nHello _from_ the **kitchen**\nsecond line\n"), `only the selected words are marked (${JSON.stringify(md.split("-->").pop())})`);
ok((await page.getByTestId("zine-box-1").innerText()) === "Hello from the kitchen\nsecond line", "after editing again, the words still show once");
await page.screenshot({ path: path.join(SHOTS, "73-zine-marks.png") });

// A new font: the poster face, which has one style.
await page.getByTestId("zine-box-1").click();
await page.getByTestId("zine-font").selectOption("poster");
await sleep(1600);
md = fs.readFileSync(path.join(root, "manuscript/01-front-cover.md"), "utf8");
ok(/size=18 font=poster align=left -->/.test(md), "the font is saved");
ok((await page.getByTestId("zine-bold").getAttribute("title")).includes("Bebas Neue has no bold style"), "the toolbar says a one-style font prints bold as regular");

// Drop a picture on the back cover.
await page.getByRole("button", { name: "Next page" }).first().click();
await page.getByText("Page 2 · 2 of 8").waitFor();
for (let i = 0; i < 6; i++) await page.getByRole("button", { name: "Next page" }).first().click();
await page.getByText("Back cover · 8 of 8").waitFor();
const b64 = png(200, 120, [224, 36, 94]).toString("base64");
const target = await page.getByTestId("zine-page").boundingBox();
const dt = await page.evaluateHandle((data) => {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const t = new DataTransfer();
  t.items.add(new File([bytes], "red square.png", { type: "image/png" }));
  return t;
}, b64);
const at = { clientX: target.x + target.width / 2, clientY: target.y + target.height / 2 };
await page.getByTestId("zine-page").dispatchEvent("dragover", { dataTransfer: dt, ...at });
await page.getByTestId("zine-page").dispatchEvent("drop", { dataTransfer: dt, ...at });
await page.getByTestId("zine-box-0").locator("img").waitFor();
await sleep(1600);
md = fs.readFileSync(path.join(root, "manuscript/08-back-cover.md"), "utf8");
const img = md.match(/^<!-- zine image x=20 y=([\d.]+) w=60 h=([\d.]+) fit=cover -->\n!\[\]\((assets\/red-square-[0-9a-f]{6}\.png)\)\n$/);
ok(!!img && fs.existsSync(path.join(root, img[3])), `a dropped picture is copied into assets and placed (${JSON.stringify(md)})`);
// 200 × 120 on a 4.25 × 5.5 page: 60% wide is 2.55in, so 1.53in tall, 27.8% of the page.
ok(img && Math.abs(Number(img[2]) - 27.8) < 0.2, "the picture keeps its shape");

// Resize from the bottom-right corner: a picture keeps its shape.
await page.getByTestId("zine-box-0").click();
const h = await page.locator(".zine-handle.se").boundingBox();
await page.mouse.move(h.x + 5, h.y + 5);
await page.mouse.down();
await page.mouse.move(h.x + 45, h.y + 5, { steps: 5 });
await page.mouse.up();
await sleep(1600);
md = fs.readFileSync(path.join(root, "manuscript/08-back-cover.md"), "utf8");
const r = md.match(/w=([\d.]+) h=([\d.]+)/);
ok(r && Number(r[1]) > 65 && Math.abs(Number(r[1]) / Number(r[2]) - 60 / 27.8) < 0.05, `resizing a picture keeps its shape (w=${r?.[1]} h=${r?.[2]})`);

// The preview shows the printed sheets.
await page.getByText(/Sheet 1 of 1, (front|back)/).waitFor({ timeout: 10000 });
await sleep(800);
await page.screenshot({ path: path.join(SHOTS, "70-zine-back-cover.png") });
await page.getByTestId("zine-view-pages").click();
await page.getByText("Page 8 of 8").waitFor({ timeout: 10000 });
ok(true, "the preview can show each page on its own");
await page.getByTestId("zine-view-sheets").click();

// Back to the cover; delete a box with the keyboard.
for (let i = 0; i < 7; i++) await page.getByRole("button", { name: "Previous page" }).first().click();
await page.getByText("Front cover · 1 of 8").waitFor();
await page.screenshot({ path: path.join(SHOTS, "71-zine-cover.png") });

// Export the print PDF.
answer = path.join(root, "exports", "print.pdf");
await page.getByTestId("export-btn").click();
await page.getByTestId("export-zine-sheets").click();
await page.getByText(/Exported 1 sheet to/).waitFor({ timeout: 20000 });
const pdf = fs.readFileSync(answer, "latin1");
ok((pdf.match(/\/Type\s*\/Page\b/g) ?? []).length === 2, "the print PDF is one sheet, both sides");
ok(/\/MediaBox\s*\[\s*0 0 612 792\s*\]/.test(pdf), "the sheets are US letter");

// Switch to a one-sheet mini zine: one side of one sheet, top row upside down.
await page.getByTestId("file-btn").click();
await page.getByText("Project settings…").click();
await page.getByTestId("zine-layout-mini").click();
await page.getByRole("button", { name: "Save" }).click();
await page.getByText("Sheet 1 of 1", { exact: true }).waitFor({ timeout: 10000 });
ok(true, "a mini zine prints on one side of one sheet");
answer = path.join(root, "exports", "mini.pdf");
await page.getByTestId("export-btn").click();
await page.getByTestId("export-zine-sheets").click();
await page.getByText(/Exported 1 sheet to .*mini\.pdf/).waitFor({ timeout: 20000 });
const mini = fs.readFileSync(answer, "latin1");
ok((mini.match(/\/Type\s*\/Page\b/g) ?? []).length === 1 && /\/MediaBox\s*\[\s*0 0 792 612\s*\]/.test(mini), "the mini zine PDF is one landscape letter page");
await sleep(500);
await page.screenshot({ path: path.join(SHOTS, "72-zine-mini.png") });

await browser.close();
if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
