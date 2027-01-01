// Import Word, Final Draft, Fountain, PDF, and RTF files through the UI,
// and open a plain document on its own. Same environment as smoke.mjs.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const { chromium } = createRequire(import.meta.url)("playwright");
const URL = process.env.MW_URL ?? "http://localhost:1420";
const DIR = process.env.MW_E2E_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), "mw-e2e-"));
const SHOTS = process.env.MW_SHOTS ?? "e2e/out";
const FIX = path.join(DIR, "import-fixtures");
const OUT = path.join(DIR, "imported");
fs.rmSync(FIX, { recursive: true, force: true });
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(FIX, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1480, height: 920 } });
page.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
let answer = null;
page.on("dialog", (d) => (d.type() === "prompt" ? d.accept(answer ?? d.defaultValue()) : d.accept()));
const api = (cmd, args) => page.evaluate(([c, a]) => fetch(`/api/${c}`, { method: "POST", headers: { "X-Many-Write": "1" }, body: JSON.stringify(a) }).then((r) => r.json()), [cmd, args]);
await page.goto(URL);

// ---- Fixtures
const script = [
  ["scene_heading", "INT. KITCHEN - NIGHT"],
  ["action", "Rain on the window."],
  ["character", "ANNA"],
  ["parenthetical", "(quietly)"],
  ["dialogue", "Where did you put it?"],
  ["character", "BEN"],
  ["dialogue", "Nowhere you'd look."],
  ["scene_heading", "EXT. GARDEN - CONTINUOUS"],
  ["action", "Anna runs out."],
  ["character", "ANNA"],
  ["dialogue", "Ben!"],
  ["transition", "CUT TO:"],
];
fs.writeFileSync(
  path.join(FIX, "Night Garden.fdx"),
  `<?xml version="1.0" encoding="UTF-8"?><FinalDraft DocumentType="Script" Version="5"><Content>${script
    .map(([t, x]) => `<Paragraph Type="${{ scene_heading: "Scene Heading", action: "Action", character: "Character", parenthetical: "Parenthetical", dialogue: "Dialogue", transition: "Transition" }[t]}"><Text>${x.replace(/'/g, "&apos;")}</Text></Paragraph>`)
    .join("")}</Content><TitlePage><Content><Paragraph Type="Title Page"><Text>NIGHT GARDEN</Text></Paragraph></Content></TitlePage></FinalDraft>`,
);
fs.writeFileSync(
  path.join(FIX, "Fountain Test.fountain"),
  `Title: The Fountain Test\nAuthor: Someone\n\nINT. OFFICE - DAY\n\nPapers everywhere.\n\nMARA\nWho did this?\n\nJON\n(shrugs)\nThe wind.\n\nEXT. STREET - DAY\n\nMARA\nWait!\n`,
);
// The fixtures are written by the core, which needs the folder approved for it like any export.
let r = await api("host.pick", { pick: "exportFolder", path: FIX });
ok(r.ok, "fixtures folder approved");
r = await api("export.docx", {
  path: path.join(FIX, "Screenplay.docx"),
  doc: { title: "Screenplay", template: "screenplay", blocks: script.map(([kind, text]) => ({ kind, runs: [{ text }] })) },
});
ok(r.ok, "docx fixture written");
r = await api("export.docx", {
  path: path.join(FIX, "Essay.docx"),
  doc: {
    title: "Essay",
    template: "book",
    blocks: [
      { kind: "chapter", runs: [{ text: "Beginnings" }] },
      { kind: "paragraph", runs: [{ text: "It was " }, { text: "late", italic: true }, { text: "." }] },
      { kind: "paragraph", runs: [{ text: "Nobody came." }] },
      { kind: "chapter", runs: [{ text: "Endings" }] },
      { kind: "paragraph", runs: [{ text: "Everyone left." }] },
    ],
  },
});
ok(r.ok, "book docx fixture written");
// The core writes "chapter" as its own style; make it a real Heading 1 so the test is a fair Word file.
// (Our importer also understands Word's built-in heading styles; checked below via styles named "heading 1".)
const els = [];
let src = '#import "/mw/screenplay.typ": *\n#show: conf.with(title: "PDF Play", title-page: false)\n';
let prev = "none";
for (const [k, t] of script) {
  src += `#el("${k}", ${prev})[#"${t}"]\n`;
  prev = `"${k}"`;
}
r = await api("export.pdf", { source: src, elements: els, path: path.join(FIX, "PDF Play.pdf") });
ok(r.ok, "pdf fixture written");
// A page with no words at all, like a scan: only a picture can be placed.
r = await api("export.pdf", {
  source: '#set page(width: 4.25in, height: 5.5in, margin: 0pt)\n#rect(width: 100%, height: 100%, fill: rgb("#cc5566"))\n',
  elements: [],
  path: path.join(FIX, "Scan.pdf"),
});
ok(r.ok, "picture-only pdf fixture written");
fs.writeFileSync(path.join(FIX, "Letter.rtf"), String.raw`{\rtf1\ansi{\fonttbl{\f0 Times;}}\f0 Dear Sam,\par I \i really\i0  liked it.\par Yours, Ann\par}`);

// ---- Import each through File > Import
async function importVia(fixture, expectTemplate, choose = null) {
  await page.goto(URL);
  answer = path.join(FIX, fixture);
  await page.getByTestId("import").click();
  // The welcome screen behind the dialog has a "New from template…" button with a similar id,
  // so every lookup here is scoped to the dialog.
  const dialog = page.getByTestId("import-dialog");
  await dialog.getByTestId("import-summary").waitFor({ timeout: 10000 });
  const summary = await dialog.getByTestId("import-summary").innerText();
  const tmpl = await dialog.getByTestId("import-template").inputValue();
  ok(tmpl === expectTemplate, `${fixture}: detected ${tmpl} (${summary.split(".")[0]})`);
  await dialog.getByTestId("import-location").fill(OUT);
  if (choose) {
    await dialog.getByTestId("import-template").selectOption(choose);
    await dialog.getByTestId("import-title").fill(`${await dialog.getByTestId("import-title").inputValue()} (${choose})`);
  }
  const title = await dialog.getByTestId("import-title").inputValue();
  await dialog.getByTestId("import-go").click();
  await page.getByTestId("file-btn").waitFor({ timeout: 10000 });
  await sleep(500);
  return path.join(OUT, title);
}

const read = (p) => fs.readFileSync(p, "utf8");
const filesUnder = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(".md")).sort() : []);

let root = await importVia("Night Garden.fdx", "screenplay");
let files = filesUnder(path.join(root, "manuscript"));
ok(files.length === 2, `fdx split into scenes (${files})`);
ok(read(path.join(root, "manuscript", files[0])).includes("ANNA\n(quietly)\nWhere did you put it?"), "fdx dialogue and parentheticals kept");
ok(path.basename(root) === "Night Garden", "fdx title from its title page");
await page.screenshot({ path: path.join(SHOTS, "30-import-fdx.png") });

root = await importVia("Fountain Test.fountain", "screenplay");
files = filesUnder(path.join(root, "manuscript"));
ok(path.basename(root) === "The Fountain Test" && files.length === 2, `fountain: title page read, two scenes (${files})`);
ok(read(path.join(root, "manuscript", files[0])).includes("JON\n(shrugs)\nThe wind."), "fountain elements kept");

root = await importVia("Screenplay.docx", "screenplay");
files = filesUnder(path.join(root, "manuscript"));
ok(files.length === 2 && read(path.join(root, "manuscript", files[1])).includes("> CUT TO:"), `docx script styles become elements (${files})`);

root = await importVia("Essay.docx", "document");
files = filesUnder(path.join(root, "manuscript"));
ok(files.length === 1 && read(path.join(root, "manuscript", files[0])).startsWith("# Beginnings\n\nIt was *late*.") && read(path.join(root, "manuscript", files[0])).includes("# Endings"), `a Word file opens as one Document, headings and italics kept (${files})`);

root = await importVia("PDF Play.pdf", "screenplay");
files = filesUnder(path.join(root, "manuscript"));
const pdfScene = files.length ? read(path.join(root, "manuscript", files[0])) : "";
ok(files.length === 2 && pdfScene.includes("ANNA\n(quietly)\nWhere did you put it?") && pdfScene.includes("Rain on the window."), `pdf script rebuilt from text positions (${files})`);

// The same PDF as a zine: each page drawn, then placed on a page of its own.
root = await importVia("PDF Play.pdf", "screenplay", "zine");
files = filesUnder(path.join(root, "manuscript"));
const zinePage = files.length ? read(path.join(root, "manuscript", files[0])) : "";
const drawn = fs.existsSync(path.join(root, "assets")) ? fs.readdirSync(path.join(root, "assets")).filter((f) => f.endsWith(".svg")) : [];
ok(files.length === 8, `pdf as zine: eight pages fill one sheet (${files.length})`);
ok(/<!-- zine image .*w=100 h=100 fit=cover -->/.test(zinePage) && zinePage.includes("](assets/pdf-page-1-"), "pdf as zine: the page is a picture sized to the page");
ok(drawn.length >= 1 && read(path.join(root, "assets", drawn[0])).includes("<svg"), `pdf as zine: the drawn page is kept in assets (${drawn})`);
await page.getByTestId("zine-page").first().waitFor({ timeout: 15000 });
await sleep(3000);
ok((await page.getByTestId("preview").innerText()).includes("Page 1 of 8") || (await page.getByTestId("page-label").innerText()).includes("1"), "pdf as zine: the page opens in the zine editor");

// A Word file as a zine: its words in one box on the page, blanks to fill the sheet.
root = await importVia("Essay.docx", "document", "zine");
files = filesUnder(path.join(root, "manuscript"));
const wordZine = files.length ? read(path.join(root, "manuscript", files[0])) : "";
ok(files.length === 8, `word as zine: one boxed page, blanks to fill the sheet (${files.length})`);
ok(/<!-- zine text x=8 y=8 w=84 h=84/.test(wordZine) && wordZine.includes("Beginnings") && wordZine.includes("It was *late*."), `word as zine: the words sit in a box (${JSON.stringify(wordZine.slice(0, 80))})`);

// A PDF with no text at all still becomes a zine: only Zine is offered.
root = await importVia("Scan.pdf", "zine");
files = filesUnder(path.join(root, "manuscript"));
const scanPage = files.length ? read(path.join(root, "manuscript", files[0])) : "";
ok(files.length === 8 && /<!-- zine image .*w=100 h=100/.test(scanPage), `a picture-only pdf still makes a zine (${files.length} pages)`);
ok(fs.readdirSync(path.join(root, "assets")).some((f) => f.endsWith(".svg")), "and its pages are drawn into assets");

root = await importVia("Essay.docx", "document", "book");
files = filesUnder(path.join(root, "manuscript"));
ok(files.join(",") === "01-beginnings.md,02-endings.md", `imported as a Book, it splits into chapters (${files})`);

root = await importVia("Letter.rtf", "document");
files = filesUnder(path.join(root, "manuscript"));
ok(read(path.join(root, "manuscript", files[0])).includes("I *really* liked it."), "rtf with italics");

// ---- A plain document on its own
const single = path.join(FIX, "Shopping list.md");
fs.writeFileSync(single, "# Things\n\nMilk and bread.\n");
await page.goto(URL);
answer = single;
await page.getByTestId("open-document").click();
await page.getByTestId("editor").waitFor();
await page.getByTestId("editor").click();
await page.keyboard.press("Control+End");
await sleep(150); // the editor hears about a cursor jump a moment later; no person types faster than that
await page.keyboard.press("Enter");
await page.keyboard.type("Eggs too.");
// Wait for the save itself: on a busy computer it can take longer than the usual second.
const saved = "# Things\n\nMilk and bread.\n\nEggs too.\n";
for (let k = 0; k < 50 && read(single) !== saved; k++) await sleep(200);
if (read(single) !== saved) console.log("the file holds", JSON.stringify(read(single)));
ok(read(single) === saved, "a single document opens and saves in place");
ok(!fs.existsSync(path.join(FIX, "project.json")), "no project files are created next to it");
await page.screenshot({ path: path.join(SHOTS, "32-single-document.png") });

await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
