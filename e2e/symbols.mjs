// The Greek letters and symbols picker: from the "/" menu, in titles and names, in a zine, and into every export.
// Same environment as smoke.mjs.
import fs from "node:fs";
import path from "node:path";
import { DIR, SHOTS, create, finish, ok, open, read, sleep, unzip } from "./helpers.mjs";

const { page, answer, type } = await open();
const picker = page.getByTestId("emoji-picker");
/** Type a command, search by name and press Enter, all from the keyboard. */
async function pick(command, name) {
  await type(command);
  await sleep(100);
  if (!(await picker.isVisible())) await page.keyboard.press("Enter");
  await picker.waitFor({ timeout: 5000 });
  await type(name);
  await page.keyboard.press("Enter");
  await picker.waitFor({ state: "detached" });
}
async function exportAs(format, file) {
  answer.path = file;
  await page.getByTestId("file-btn").click();
  await page.getByTestId(`file-export-${format}`).click();
  await page.getByText(/^Exported/).last().waitFor();
  await page.locator(".toast").first().click();
  return unzip(file);
}
const until = async (check) => {
  // A file can be renamed between finding it and reading it: look again.
  const now = () => {
    try {
      return check();
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      return false;
    }
  };
  for (let i = 0; i < 40 && !now(); i++) await sleep(100);
  return now();
};

// ---- a stage play: dialogue, a character's name, the title
let root = await create(page, "stage-play", "Symbols play");
ok(await page.evaluate(() => [...document.fonts].filter((f) => f.family.includes("MW Symbols") && f.status === "loaded").length === 4), "the backup font is loaded into the editor");
/** The first page in a folder. While a save is under way there is a temporary file (.mw-tmp) beside it. */
const firstPage = (dir) => fs.readdirSync(path.join(root, dir)).find((f) => !f.endsWith(".mw-tmp"));
/** The scene's file, whatever it is called by now. */
const script = () => read(root, "manuscript/01-act-one", firstPage("manuscript/01-act-one"));
const line = () => page.getByTestId("type-pill").innerText();
for (let i = 0; i < 6 && !/Character/.test(await line()); i++) await page.keyboard.press("Tab");
ok(/Character/.test(await line()), "on a character line");
await type("Zo");
await pick("/accent", "e acute");
await page.keyboard.press("Enter");
await type("It costs ");
await pick("/symbol", "euro");
await type("5 and ");
await pick("/greek", "alpha");
await type(" is first");
ok(await until(() => script().includes("It costs €5 and α is first")), `symbols land at the cursor and are saved (${JSON.stringify(script())})`);
ok(/ZOÉ|Zoé/.test(script()), "and in a character's name");
await page.keyboard.press("Control+z");
await sleep(1200);
ok(!script().includes("is first"), "undo works after a symbol");
await page.keyboard.press("Control+Shift+z");
ok(await until(() => script().includes("α is first")), "and so does redo");

// Recent first, arrow keys, switching to emoji, Escape.
await page.keyboard.press("Control+End");
await type(" /symbol");
await page.keyboard.press("Enter");
await picker.waitFor();
ok((await picker.getByTestId("emoji-item").first().innerText()) === "α", "the last one used comes first");
await page.screenshot({ path: path.join(SHOTS, "64-symbols.png") });
await page.keyboard.press("ArrowDown");
await page.keyboard.press("ArrowRight");
await page.keyboard.press("Enter");
await picker.waitFor({ state: "detached" });
ok(await until(() => script().includes("α is first €")), "the arrow keys and Enter choose one");
await type(" /greek");
await page.keyboard.press("Enter");
await picker.waitFor();
await picker.getByTestId("picker-emoji").click();
await type("pizza");
ok((await picker.getByTestId("emoji-item").first().innerText()) === "🍕", "the same picker has the emoji");
await page.keyboard.press("Escape");
await picker.waitFor({ state: "detached" });
await sleep(150); // the cursor comes back on the next frame
await type("end");
ok(await until(() => /€ +end/.test(script())), "Escape goes back to the writing");

const title = page.getByTestId("doc-title");
await title.click();
await page.keyboard.press("End");
await type(" ");
await pick("/symbol", "omega");
ok((await title.inputValue()) === "Scene 1 ω", `a title takes a symbol (${await title.inputValue()})`);
await page.keyboard.press("Enter");
ok(await until(() => JSON.stringify(JSON.parse(read(root, "project.json"))).includes("Scene 1 ω")), "and is saved with it");

// Renaming in the binder: the name is not saved while the picker is open.
await page.locator(".row-title", { hasText: "Scene 1 ω" }).dblclick();
await page.locator("input.rename").waitFor();
await page.keyboard.press("End");
await type(" ");
await pick("/greek", "beta");
ok((await page.locator("input.rename").inputValue()) === "Scene 1 ω β", "renaming in the binder takes one too");
await page.keyboard.press("Enter");
ok(await until(() => read(root, "project.json").includes("Scene 1 ω β")), "and saves the whole name");
await page.getByTestId("file-btn").click();
await page.getByText("Project settings…").click();
const dialog = page.getByRole("dialog", { name: "Project settings" });
await dialog.locator("input").first().click();
await page.keyboard.press("End");
await type("/symbol");
await picker.waitFor();
await page.keyboard.press("Escape");
await picker.waitFor({ state: "detached" });
ok((await dialog.isVisible()) && (await dialog.locator("input").first().inputValue()) === "Symbols play", "Escape closes the picker, not the dialog under it");
await dialog.getByText("Cancel", { exact: true }).click();

// Opened again, and exported.
await page.reload();
await page.getByText("Symbols play").first().click();
await page.getByTestId("editor").waitFor();
ok(await page.getByTestId("editor").getByText("€5 and α is first €").waitFor({ timeout: 5000 }).then(() => true, () => false), "symbols are there when the project is opened again");

// ---- a book, with every symbol there is, into Word and EPUB
const all = JSON.parse(fs.readFileSync(new URL("../src/components/symbols.json", import.meta.url), "utf8")).map((s) => s.c);
await page.goto(page.url().split("?")[0]);
root = await create(page, "book", "Symbols book");
await page.keyboard.insertText(all.join(" "));
await until(() => read(root, "manuscript/01-chapter-1.md").includes("←"));
const word = (await exportAs("docx", path.join(DIR, "symbols.docx")))["word/document.xml"].toString();
ok(all.every((c) => word.includes(c)), "every symbol is in the Word file");
const book = Object.entries(await exportAs("epub", path.join(DIR, "symbols.epub"))).filter(([n]) => n.endsWith(".xhtml")).map(([, f]) => f.toString()).join("");
ok(all.every((c) => book.includes(c)), "and in the e-book");

// ---- a zine box
await page.goto(page.url().split("?")[0]);
root = await create(page, "zine", "Symbols zine");
await page.getByTestId("zine-page").first().dblclick();
await page.getByTestId("zine-textarea").click();
await type("Hot: 40");
await pick("/symbol", "degree");
await type("C ");
await pick("/greek", "lambda");
const zine = firstPage("manuscript");
ok(await until(() => read(root, "manuscript", zine).includes("40°C λ")), "a zine box takes symbols at the caret");

await finish();
