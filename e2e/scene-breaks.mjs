// Choosing a scene break style by clicking one in the editor, and what Word, EPUB and PDF get.
// Same environment as smoke.mjs.
import fs from "node:fs";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { DIR, SHOTS, create, finish, ok, open, read, sleep } from "./helpers.mjs";

const { page, answer, type } = await open();

/** The files in a .docx or .epub, by name. */
function unzip(file) {
  const b = fs.readFileSync(file);
  const out = {};
  for (let at = 0; b.readUInt32LE(at) === 0x04034b50; ) {
    const size = b.readUInt32LE(at + 18);
    const n = b.readUInt16LE(at + 26);
    const start = at + 30 + n + b.readUInt16LE(at + 28);
    const data = b.subarray(start, start + size);
    out[b.toString("utf8", at + 30, at + 30 + n)] = b.readUInt16LE(at + 8) ? inflateRawSync(data) : data;
    at = start + size;
  }
  return out;
}
async function exportAs(format, file) {
  answer.path = file;
  await page.getByTestId("file-btn").click();
  await page.getByTestId(`file-export-${format}`).click();
  if (format === "pdf") await page.getByTestId("pdf-pages-export").click();
  await page.getByText(/^Exported/).last().waitFor();
  await page.locator(".toast").first().click();
  return fs.readFileSync(file);
}
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 20" width="80" height="20"><path d="M0 10q20 -20 40 0t40 0" fill="none" stroke="black" stroke-width="3"/></svg>';
fs.writeFileSync(path.join(DIR, "wave.svg"), SVG);

for (const [format, kind, file] of [["book", "scene_break", "01-chapter-1.md"], ["article", "scene_break", "01-section-1.md"], ["essay", "scene_break", "01-section-1.md"], ["document", "divider", "01-page-1.md"]]) {
  const root = await create(page, format, `Breaks ${format}`);
  await type("Before.");
  await page.keyboard.press("Enter");
  await type(format === "document" ? "---" : "/break");
  if (format !== "document") await page.keyboard.press("Enter"); // takes the menu's choice
  if (format !== "document") await page.keyboard.press("Enter"); // the line below; "---" starts one itself
  await type("After.");
  const mark = page.locator(`[data-testid="editor"] .el-${kind}`).first();
  const look = () => mark.evaluate((el) => ["::before", "::after"].map((p) => getComputedStyle(el, p)).map((s) => s.content + s.backgroundImage).join());
  await mark.waitFor();
  const menu = page.getByTestId("scene-break-menu");
  await mark.click();
  await menu.waitFor();
  ok((await menu.getByTestId("scene-break").locator("button").count()) === 5, `${format}: clicking a scene break opens five choices`);
  const normal = format === "document" ? "line" : "asterisks";
  ok((await menu.locator("button.on").getAttribute("data-testid")) === `break-${normal}`, `${format}: ${normal} is the one in use`);
  for (const [style, seen] of [["stars", "★"], ["hearts", "♥"], ["line", ""], ["asterisks", "*"]]) {
    await menu.getByTestId(`break-${style}`).click();
    await sleep(50);
    ok((await look()).includes(seen), `${format}: the editor shows ${style} at once`);
    if (style === "stars") await page.screenshot({ path: path.join(SHOTS, `63-breaks-${format}.png`) });
  }
  await menu.getByTestId("break-stars").click();
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  await exportAs("docx", path.join(DIR, `${format}.docx`));
  const word = unzip(path.join(DIR, `${format}.docx`));
  ok(word["word/document.xml"].toString().includes("★"), `${format}: stars in Word`);

  // A picture of the writer's own.
  await mark.click();
  const chooser = page.waitForEvent("filechooser");
  await menu.getByTestId("break-image").click();
  await (await chooser).setFiles(path.join(DIR, "wave.svg"));
  await menu.locator("img.bg-thumb").waitFor();
  await sleep(200);
  const { sceneBreak, sceneBreakImage } = JSON.parse(read(root, "project.json")).settings;
  ok(sceneBreak === "image" && read(root, sceneBreakImage) === SVG, `${format}: the picture is copied into the project`);
  ok((await look()).includes("data:image/svg"), `${format}: the editor shows the picture`);
  await page.keyboard.press("Escape");
  await exportAs("docx", path.join(DIR, `${format}.docx`));
  await exportAs("epub", path.join(DIR, `${format}.epub`));
  const pdf = await exportAs("pdf", path.join(DIR, `${format}.pdf`));
  const docx = unzip(path.join(DIR, `${format}.docx`));
  const epub = unzip(path.join(DIR, `${format}.epub`));
  const png = docx["word/media/scene-break.png"];
  ok(png?.subarray(1, 4).toString() === "PNG" && png.readUInt32BE(16) / png.readUInt32BE(20) === 4, `${format}: Word gets the real picture, in its own shape`);
  ok(epub["OEBPS/scene-break.png"]?.equals(png) && Object.values(epub).some((f) => f.includes('<img src="scene-break.png"')), `${format}: so does the e-book`);
  ok(pdf.subarray(0, 4).toString() === "%PDF" && (await page.getByTestId("orphan-status").count()) === 0, `${format}: and the PDF typesets with it`);
  const md = read(root, "manuscript", file);
  ok(md === `Before.\n\n${format === "document" ? "---" : "* * *"}\n\nAfter.\n`, `${format}: the file does not change (${JSON.stringify(md)})`);

  // The picture's file goes missing: asterisks.
  fs.renameSync(path.join(root, sceneBreakImage), path.join(DIR, `gone-${format}.svg`));
  await page.waitForFunction((k) => ["::before", "::after"].some((p) => getComputedStyle(document.querySelector(`[data-testid="editor"] .el-${k}`), p).content.includes("*")), kind, { timeout: 8000 });
  ok(true, `${format}: asterisks when the picture is missing`);
  fs.renameSync(path.join(DIR, `gone-${format}.svg`), path.join(root, sceneBreakImage));

  // The project settings show and change the same choice.
  await page.getByTestId("file-btn").click();
  await page.getByText("Project settings…").click();
  const dialog = page.getByRole("dialog", { name: "Project settings" });
  ok((await dialog.locator('[data-testid="scene-break"] button.on').getAttribute("data-testid")) === "break-image", `${format}: the project settings show the same style`);
  await dialog.getByTestId("break-remove").click();
  await dialog.getByText("Save", { exact: true }).click();
  await sleep(300);
  const after = JSON.parse(read(root, "project.json")).settings;
  ok(after.sceneBreak === "asterisks" && !after.sceneBreakImage, `${format}: and Remove goes back to asterisks`);
}

await finish();
