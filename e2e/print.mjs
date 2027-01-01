// Printing: only the typeset pages reach the printer, never the app around them.
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright");

const URL = process.env.MW_URL ?? "http://localhost:1420";
const DIR = process.env.MW_E2E_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), "mw-e2e-"));
fs.mkdirSync(DIR, { recursive: true });
const SHOTS = process.env.MW_SHOTS ?? path.join(DIR, "shots");
fs.mkdirSync(SHOTS, { recursive: true });
let failures = 0;
const ok = (c, msg) => {
  console.log(c ? "PASS " : "FAIL ", msg);
  if (!c) failures++;
};
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 780 } });
const answer = { path: "" };
page.on("dialog", (d) => (d.type() === "prompt" ? d.accept(answer.path) : d.accept()));
// The print dialog itself cannot be driven from a test, so note the call and print to a PDF instead.
await page.addInitScript(() => {
  window.prints = 0;
  window.print = () => void window.prints++;
});
const api = (cmd, args) =>
  page.evaluate(([c, a]) => fetch(`/api/${c}`, { method: "POST", headers: { "X-Many-Write": "1" }, body: JSON.stringify(a) }).then((r) => r.json()).then((j) => j.value), [cmd, args]);

async function newProject(template, title) {
  await page.goto(URL);
  await page.getByTestId("new-project").click();
  await page.getByTestId(`tmpl-${template}`).click();
  await page.getByTestId("new-title").fill(title);
  await page.getByTestId("new-location").fill(DIR);
  await page.getByTestId("create-project").click();
  await page.locator('[data-testid="editor"], [data-testid="zine-page"]').first().waitFor({ timeout: 15000 });
}

/** What the printer gets: each page's size in points, and whether any of the app shows. */
async function printed(name, margin) {
  await page.emulateMedia({ media: "print" });
  const app = await page.locator(".workspace").isVisible();
  await page.emulateMedia({ media: null });
  const file = path.join(DIR, `${name}.pdf`);
  await page.pdf({ path: file, preferCSSPageSize: !margin, ...(margin ? { format: "Letter", margin: { top: margin, bottom: margin, left: margin, right: margin } } : {}) });
  await api("host.pick", { pick: "import", path: file });
  const pages = await api("import.pdfPages", { path: file });
  return { pages, sizes: pages.map((p) => `${Math.round(p.width)}x${Math.round(p.height)}`), app };
}
/** Print from the window that asks what to print. */
const go = async (what) => {
  await page.getByTestId("print-dialog").waitFor();
  if (what) await page.getByTestId(what).click();
  await page.getByTestId("print-go").click();
};
/** Export the PDF, and give the pages it has. */
async function exported(name) {
  const file = path.join(DIR, `${name}-export.pdf`);
  answer.path = file;
  await page.getByTestId("file-btn").click();
  await page.getByTestId("file-export-pdf").click();
  if (!name.startsWith("zine")) await page.getByTestId("pdf-pages-export").click();
  await page.getByText(/^Exported/).last().waitFor();
  await page.locator(".toast").first().click();
  await api("host.pick", { pick: "import", path: file });
  return api("import.pdfPages", { path: file });
}
/** The biggest share of a page's dots that differ between two sets of pages, and whether every corner is white. */
const compare = (a, b) =>
  page.evaluate(
    async ([a, b]) => {
      const W = 850;
      const draw = async (p) => {
        const img = new Image();
        img.src = URL.createObjectURL(new Blob([p.svg], { type: "image/svg+xml" }));
        await img.decode();
        const c = new OffscreenCanvas(W, Math.round((W * img.naturalHeight) / img.naturalWidth));
        const g = c.getContext("2d");
        g.fillStyle = "#fff";
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        return g.getImageData(0, 0, c.width, c.height);
      };
      let worst = 0;
      let ink = 1;
      let white = true;
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if (!a[i] || !b[i]) return { worst: 1, ink: 0, white };
        const [x, y] = [await draw(a[i]), await draw(b[i])];
        let off = 0;
        let dark = 0;
        const grey = (d, at) => (at < 0 || at >= d.data.length ? 255 : d.data[at]);
        for (let n = 0; n < x.data.length; n += 4) {
          if (x.data[n] < 128) dark++;
          // A dot counts as different when nothing like it is within one dot of the same place.
          const near = [0, 4, -4, 4 * W, -4 * W, 4 * W + 4, 4 * W - 4, -4 * W + 4, -4 * W - 4].some((o) => Math.abs(grey(y, n + o) - x.data[n]) < 90);
          if (!near) off++;
        }
        worst = Math.max(worst, off / (x.data.length / 4));
        ink = Math.min(ink, dark);
        white &&= x.data[0] === 255 && y.data[0] === 255;
      }
      return { worst, ink, white };
    },
    [a, b],
  );
const same = async (name, pages) => {
  const pdf = await exported(name);
  const diff = await compare(pages, pdf);
  ok(pages.length === pdf.length && diff.worst < 0.0005, `${name}: the ${pages.length} printed pages are the PDF's ${pdf.length} (largest difference ${(diff.worst * 100).toFixed(3)}%)`);
  ok(diff.white, `${name}: on white paper`);
};
const asked = (n) => page.waitForFunction((k) => window.prints >= k, n, { timeout: 15000 }).then(() => true, () => false);

await newProject("stage-play", "Print me");
await page.getByTestId("editor").click();
await page.keyboard.type("A bare room.");
await page.keyboard.press("Control+p");
await go();
ok(await asked(1), "Ctrl+P opens the print dialog");
ok((await page.locator("#print-pages").count()) === 1 && !(await page.locator("#print-pages").isVisible()), "nothing of it shows on screen");
let out = await printed("play");
ok(!out.app, "the app is not on the printed page");
ok(out.sizes.join() === "612x792,612x792", `the title page and the scene print on two letter pages (${out.sizes})`);
// The browser says "afterprint" once a PDF is made, like a closed print dialog.
ok((await page.locator("#print-pages").count()) === 0, "the pages are cleared away after printing");

await page.keyboard.press("Control+p");
await go();
ok(await asked(2), "it can print again");
out = await printed("play-margins", "0.5in");
ok(out.sizes.length === 2, `a printer's own margins do not add pages (${out.sizes.length})`);

await page.getByTestId("print-btn").click();
await go();
ok(await asked(3), "the Print button opens the print dialog");
await page.getByTestId("file-btn").click();
await page.getByTestId("file-print").click();
await go();
ok(await asked(4), "File › Print opens the print dialog");

await page.getByTestId("export-btn").click();
await page.getByTestId("export-print").click();
await page.keyboard.press("Enter");
ok(await asked(5), "Export › Print does too, and Enter is enough");
await same("play", (await printed("play-again")).pages);
await page.keyboard.press("Control+p");
await page.getByTestId("print-dialog").waitFor();
await page.screenshot({ path: path.join(SHOTS, "68-print.png") });
await page.keyboard.press("Escape");
await page.getByTestId("print-dialog").waitFor({ state: "detached" });
ok((await page.evaluate(() => window.prints)) === 5, "Escape prints nothing");

// A dark theme, and only the open chapter of a book.
await newProject("book", "Print book");
await page.evaluate(() => (document.documentElement.style.background = "#000"));
await page.getByTestId("editor").click();
await page.keyboard.insertText("The first chapter has a few words of its own.");
await page.getByTestId("add-doc-manuscript").click();
await page.getByTestId("binder-Chapter 2").waitFor();
// It is in the binder a moment before it opens; typing sooner would go into the first chapter.
await page.waitForFunction(() => document.querySelector("[data-testid=doc-title]")?.value === "Chapter 2");
await page.getByTestId("editor").click();
await page.keyboard.insertText("The second chapter, typed a moment before printing.");
await page.keyboard.press("Control+p");
await go();
ok(await asked(1), "a book prints");
const whole = (await printed("book")).pages;
await same("book", whole);
await page.keyboard.press("Control+p");
await go("print-part");
ok(await asked(2), "only the open chapter can be printed");
out = await printed("book-chapter");
const part = await compare(out.pages, whole.slice(-out.pages.length));
ok(out.pages.length < whole.length && part.worst < 0.0005, `it is the chapter's own page of the book (${out.pages.length} of ${whole.length})`);

// Printing that fails offers a PDF.
await page.evaluate(() => (window.print = () => Promise.reject(new Error("no printer was found"))));
await page.keyboard.press("Control+p");
await go();
const failed = page.locator(".toast.error");
await failed.waitFor();
ok((await failed.innerText()).includes("no printer was found"), "when printing fails it says so");
ok((await page.locator("#print-pages").count()) === 0, "and leaves no pages behind");
await page.getByTestId("toast-action").click();
ok(await page.getByTestId("pdf-pages-dialog").waitFor().then(() => true), "and offers the PDF export");

await newProject("zine", "Print zine");
await page.getByTestId("zine-page").first().dblclick();
await page.getByTestId("zine-textarea").fill("COVER WORDS");
await page.keyboard.press("Escape");
await page.keyboard.press("Control+p");
await page.getByTestId("print-dialog").waitFor();
ok((await page.getByTestId("print-flip").innerText()).includes("flip on the long edge"), "a zine says which edge to flip on");
await go();
ok(await asked(1), "a zine prints too");
out = await printed("zine");
ok(out.sizes.length === 2 && out.sizes.every((s) => s === "612x792"), `as whole letter sheets, ready to fold (${out.sizes})`);
await same("zine", out.pages);

await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll print checks passed");
process.exit(failures ? 1 : 0);
