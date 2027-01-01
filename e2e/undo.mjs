// Undo and redo: typing, adding, deleting, renaming and archiving, against the
// real UI and the real core (via the dev server). Same environment as smoke.mjs:
//   cargo run -p manywrite-devserver & npx vite & node e2e/undo.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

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
const waitForFile = async (p) => {
  for (let i = 0; i < 50; i++) {
    if (fs.existsSync(p)) return true;
    await sleep(100);
  }
  return fs.existsSync(p);
};
const title = "Undo Book";
const root = path.join(DIR, title);
fs.rmSync(root, { recursive: true, force: true });
const md = (rel) => path.join(root, rel);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1480, height: 920 } });
page.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
page.on("dialog", (d) => d.accept());

const editorText = () => page.getByTestId("editor").innerText();
const undoBtn = page.getByTestId("undo");
const redoBtn = page.getByTestId("redo");

await page.goto(URL);
await page.getByTestId("new-project").click();
await page.getByTestId("tmpl-book").click();
await page.getByTestId("new-title").fill(title);
await page.getByTestId("new-location").fill(DIR);
await page.getByTestId("create-project").click();
await page.getByTestId("editor").waitFor();

ok(await undoBtn.isDisabled(), "undo starts disabled in a new project");
ok(await redoBtn.isDisabled(), "redo starts disabled too");

// ---- Typing, Ctrl+Z, and the same through the buttons.
await page.getByTestId("editor").click();
await page.keyboard.type("First line.", { delay: 5 });
await sleep(1500);
ok(fs.readFileSync(md("manuscript/01-chapter-1.md"), "utf8").includes("First line."), "the typing is saved before undo");
await page.keyboard.press("Control+z");
await sleep(1500);
ok(!(await editorText()).includes("First line."), "Ctrl+Z takes back the typing");
ok(!fs.readFileSync(md("manuscript/01-chapter-1.md"), "utf8").includes("First line."), "the file is saved without the typing");
ok(await redoBtn.isEnabled(), "redo becomes available");

await page.keyboard.type("Second line.", { delay: 5 });
await sleep(1200);
await undoBtn.click();
await sleep(1500);
ok(!(await editorText()).includes("Second line."), "the Undo button takes back typing as well");
await redoBtn.click();
await sleep(1500);
ok((await editorText()).includes("Second line."), "the Redo button puts the typing back");
ok(fs.readFileSync(md("manuscript/01-chapter-1.md"), "utf8").includes("Second line."), "redo is saved too");

// ---- Add a chapter, then undo and redo it.
await page.getByTestId("add-doc-manuscript").click();
await page.getByTestId("binder-Chapter 2").waitFor();
const second = md("manuscript/02-chapter-2.md");
ok(await waitForFile(second), "Chapter 2 has a file");
await undoBtn.click();
await sleep(1200);
ok(!fs.existsSync(second), "undo removes the new chapter's file");
ok((await page.getByTestId("binder-Chapter 2").count()) === 0, "undo removes the new chapter from the binder");
await redoBtn.click();
await sleep(1200);
ok(fs.existsSync(second), "redo brings the new chapter back");
ok((await page.getByTestId("binder-Chapter 2").count()) === 1, "redo puts it back in the binder");

// ---- Deleting a chapter brings it back, with its text.
await page.getByTestId("binder-Chapter 2").click();
await page.getByTestId("editor").click();
await page.keyboard.type("Delete me.", { delay: 5 });
await sleep(1500);
const trashChapter = () => page.getByTestId("binder-Chapter 2").getByTitle("Move to trash").click();
const question = page.getByTestId("confirm");
for (const [how, no] of [
  ["Cancel", () => page.getByTestId("confirm-no").click()],
  ["Esc", () => page.keyboard.press("Escape")],
  ["Enter, with Cancel in focus,", () => page.keyboard.press("Enter")],
  ["a click outside", () => page.mouse.click(5, 5)],
]) {
  await trashChapter();
  await question.waitFor();
  ok(fs.existsSync(second), "nothing is deleted while the question is open");
  await no();
  await question.waitFor({ state: "detached" });
  await sleep(300);
  ok(fs.existsSync(second) && (await page.getByTestId("binder-Chapter 2").count()) === 1, `${how} keeps the chapter`);
}
await trashChapter();
await question.waitFor();
await page.keyboard.press("Control+z");
await page.keyboard.type("x");
await page.screenshot({ path: path.join(SHOTS, "confirm.png") });
await page.getByTestId("confirm-yes").click();
await sleep(1200);
ok(!fs.existsSync(second), "the chapter's file is moved to .trash");
ok((await page.getByTestId("binder-Chapter 2").count()) === 0, "the chapter leaves the binder");
ok(await undoBtn.isEnabled(), "undo is available after a delete");
await undoBtn.click();
await sleep(1800);
ok(fs.existsSync(second), "undo puts the chapter's file back");
ok((await page.getByTestId("binder-Chapter 2").count()) === 1, "undo puts the chapter back in the binder");
ok(fs.readFileSync(second, "utf8").includes("Delete me."), "the chapter's text came back with it");
ok((await page.getByTestId("doc-title").inputValue()) === "Chapter 2", "undo reopens the restored chapter");

// ---- Rename, undo, redo.
await page.getByTestId("doc-title").fill("Renamed Chapter");
await page.getByTestId("doc-title").press("Enter");
await sleep(800);
ok((await page.getByTestId("binder-Renamed Chapter").count()) === 1, "the rename shows in the binder");
ok(fs.existsSync(md("manuscript/02-renamed-chapter.md")), "the file was renamed");
await undoBtn.click();
await sleep(1200);
ok((await page.getByTestId("binder-Chapter 2").count()) === 1, "undo restores the old title");
ok(fs.existsSync(second), "undo restores the old file name");

// ---- Archive, undo (a move between binder sections).
await page.getByTestId("binder-Chapter 2").click();
await page.getByTestId("archive-Chapter 2").click();
await sleep(1200);
ok(!fs.existsSync(second), "archiving moves the file out of the manuscript folder");
await undoBtn.click();
await sleep(1200);
ok(fs.existsSync(second), "undo moves it back to the manuscript folder");
ok((await page.getByTestId("binder-Chapter 2").count()) === 1, "undo puts it back under the manuscript");

// ---- The history clears when a file changes outside the app.
await page.getByTestId("binder-Chapter 1").click();
await page.getByTestId("editor").click();
await page.keyboard.type("Outside edit next.", { delay: 5 });
await sleep(1500);
fs.writeFileSync(md("manuscript/01-chapter-1.md"), "Changed by another program.\n");
await sleep(2600);
ok((await page.getByTestId("editor").innerText()).includes("Changed by another program."), "an outside edit is reloaded");
ok(await undoBtn.isDisabled(), "outside edits clear the undo history instead of overwriting them");

await page.screenshot({ path: path.join(SHOTS, "undo.png"), fullPage: false });
await browser.close();
console.log(failures ? `\n${failures} failure(s)` : "\nAll undo checks passed");
process.exit(failures ? 1 : 0);
