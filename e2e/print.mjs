// Printing: only the typeset pages reach the printer, never the app around them.
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright");

const URL = process.env.MW_URL ?? "http://localhost:1420";
const DIR = process.env.MW_E2E_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), "mw-e2e-"));
fs.mkdirSync(DIR, { recursive: true });
let failures = 0;
const ok = (c, msg) => {
  console.log(c ? "PASS " : "FAIL ", msg);
  if (!c) failures++;
};
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 780 } });
page.on("dialog", (d) => d.accept());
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
  return { sizes: pages.map((p) => `${Math.round(p.width)}x${Math.round(p.height)}`), app };
}
const asked = (n) => page.waitForFunction((k) => window.prints >= k, n, { timeout: 15000 }).then(() => true, () => false);

await newProject("stage-play", "Print me");
await page.getByTestId("editor").click();
await page.keyboard.type("A bare room.");
await page.keyboard.press("Control+p");
ok(await asked(1), "Ctrl+P opens the print dialog");
ok((await page.locator("#print-pages").count()) === 1 && !(await page.locator("#print-pages").isVisible()), "nothing of it shows on screen");
let out = await printed("play");
ok(!out.app, "the app is not on the printed page");
ok(out.sizes.join() === "612x792,612x792", `the title page and the scene print on two letter pages (${out.sizes})`);
// The browser says "afterprint" once a PDF is made, like a closed print dialog.
ok((await page.locator("#print-pages").count()) === 0, "the pages are cleared away after printing");

await page.keyboard.press("Control+p");
ok(await asked(2), "it can print again");
out = await printed("play-margins", "0.5in");
ok(out.sizes.length === 2, `a printer's own margins do not add pages (${out.sizes.length})`);

await page.getByTestId("print-btn").click();
ok(await asked(3), "the Print button opens the print dialog");
await page.getByTestId("file-btn").click();
await page.getByTestId("file-print").click();
ok(await asked(4), "File › Print opens the print dialog");

await newProject("zine", "Print zine");
await page.keyboard.press("Control+p");
ok(await asked(1), "a zine prints too");
out = await printed("zine");
ok(out.sizes.length === 2 && out.sizes.every((s) => s === "612x792"), `as whole letter sheets, ready to fold (${out.sizes})`);

await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll print checks passed");
process.exit(failures ? 1 : 0);
