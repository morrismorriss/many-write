// New from template…: the "Project name" field. Same environment as smoke.mjs.
import fs from "node:fs";
import path from "node:path";
import { DIR, SHOTS, URL, finish, ok, open, read, writeTemplate } from "./helpers.mjs";

const { page, answer } = await open();
const OUT = path.join(DIR, "template-name");
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// Two templates of our own, one a script and one prose, like the ones writers share.
const TEMPLATES = {
  "Screenwriting Structure": ["screenplay", { "01 Opening Images.md": "<!-- GUIDE: Where do we start? -->\n", "02 Inciting Incident.md": "<!-- GUIDE: What changes? -->\n" }],
  "Essay: A Plan?": ["essay", { "01-opening.md": "Opening.\n", "02-ending.md": "Ending.\n" }],
};
const zips = Object.fromEntries(
  Object.entries(TEMPLATES).map(([name, [type, docs]], i) => {
    const file = path.join(OUT, `template-${i}.zip`);
    writeTemplate(file, name, type, docs);
    return [name, file];
  }),
);
const made = () => fs.readdirSync(OUT).filter((f) => !f.endsWith(".zip")).sort();

const dialog = page.getByTestId("template-import-dialog");
const field = page.getByTestId("project-name");
const problem = page.getByTestId("name-problem");
async function start(name) {
  await page.goto(URL);
  answer.path = zips[name];
  await page.getByTestId("import-template").click();
  await field.waitFor();
  await page.getByTestId("template-location").fill(OUT);
}
const opened = async () => {
  await page.getByTestId("file-btn").waitFor();
  return (await page.locator(".project-title").innerText()).trim();
};

// ---- The template's own name, ready to type over
await start("Screenwriting Structure");
ok((await field.inputValue()) === "Screenwriting Structure", "the field starts with the template's name");
await page.goto(URL);
await page.getByTestId("import-template").click();
await field.waitFor();
ok(await field.evaluate((el) => document.activeElement === el && el.selectionStart === 0 && el.selectionEnd === el.value.length), "and it is selected, ready to type over");
await page.screenshot({ path: path.join(SHOTS, "61-template-name.png") });
await page.getByTestId("template-location").fill(OUT);
await page.getByTestId("template-import-go").click();
ok((await opened()) === "Screenwriting Structure" && made().join() === "Screenwriting Structure", "imports under its own name");

// ---- A name of the writer's own, confirmed with Enter
await start("Screenwriting Structure");
await field.fill("  Night Garden  ");
await field.press("Enter");
ok((await opened()) === "Night Garden", "imports under a chosen name with Enter, and the app shows it");
ok(JSON.parse(read(OUT, "Night Garden/project.json")).title === "Night Garden" && read(OUT, "Night Garden/README.md").startsWith("# Night Garden\n"), "the title and the README have the chosen name");
ok(JSON.parse(read(OUT, "Night Garden/template.json")).name === "Screenwriting Structure", "template.json is as it came");

await start("Essay: A Plan?");
ok((await field.inputValue()) === "Essay- A Plan-", "a name that can't be a folder starts cleaned up");
await field.fill("My Essay");
await field.press("Enter");
ok((await opened()) === "My Essay", "the prose template imports under a chosen name too");

// ---- Names that can't be used
await start("Screenwriting Structure");
const before = made().join();
for (const [name, says] of [["", /Type a name/], ["..", /only dots/], ["a/b", /“\/”/], ["What?", /“\?”/], ["con", /Windows keeps/], ["x".repeat(101), /too long/], ["Night Garden", /already a “Night Garden”/]]) {
  await field.fill(name);
  await problem.waitFor();
  await page.waitForFunction((re) => new RegExp(re).test(document.querySelector("[data-testid=name-problem]")?.textContent ?? ""), says.source, { timeout: 3000 }).catch(() => {});
  ok(says.test(await problem.innerText()) && (await page.getByTestId("template-import-go").isDisabled()) && (await field.inputValue()) === name, `“${name.slice(0, 20)}” is refused and left as typed`);
  await field.press("Enter");
}
// Only the capitals differ: one folder on Mac and Windows, so it counts as taken on every system.
await field.fill("NIGHT garden");
await field.press("Enter");
await problem.waitFor();
ok(/already a “Night Garden”/.test(await problem.innerText()) && (await field.inputValue()) === "NIGHT garden", "a name that differs only in capitals is taken");
ok((await dialog.count()) === 1 && made().join() === before, "Enter makes nothing while the name can't be used");
await page.screenshot({ path: path.join(SHOTS, "62-template-name-taken.png") });
await field.fill("Another");
await problem.waitFor({ state: "detached" });
await field.press("Escape");
await dialog.waitFor({ state: "detached" });
ok(made().join() === before, "Esc makes nothing");
await start("Screenwriting Structure");
await dialog.getByText("Cancel").click();
await dialog.waitFor({ state: "detached" });
ok(made().join() === before, "Cancel makes nothing");

await finish();
