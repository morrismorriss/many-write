// "Save as…" for the whole project, and "Save a copy…" for one scene.
// Same environment as smoke.mjs.
import fs from "node:fs";
import path from "node:path";
import { DIR, SHOTS, create, finish, ok, open, read, sleep } from "./helpers.mjs";

const { page, type } = await open();
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const until = async (check) => {
  for (let i = 0; i < 50 && !(await check()); i++) await sleep(100);
  return !!(await check());
};
/** Every file in a project but its project.json, with its contents. */
const all = (root, skip = ["project.json"]) => Object.fromEntries(fs.readdirSync(root, { recursive: true }).filter((f) => !skip.includes(f) && !f.endsWith(".mw-tmp") && fs.statSync(path.join(root, f)).isFile()).map((f) => [f.split(path.sep).join("/"), fs.readFileSync(path.join(root, f)).toString("base64")]));

const scene = "manuscript/01-act-one/01-scene-1.md";
const d = new Date();
const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
for (const name of [`Copied play ${today}`, "Copied play B"]) fs.rmSync(path.join(DIR, name), { recursive: true, force: true });
const root = await create(page, "stage-play", "Copied play");
fs.mkdirSync(path.join(root, "assets"), { recursive: true });
fs.writeFileSync(path.join(root, "assets/cat.png"), PNG);
fs.mkdirSync(path.join(root, "exports"), { recursive: true });
fs.writeFileSync(path.join(root, "exports/Old.pdf"), "old");
await type("A storm.");
await sleep(1000);
await page.getByTestId("notes").click();
await type("Remember the cat");

// The newest words are not on disk yet when Save as is asked for.
await page.getByTestId("editor").click();
await page.keyboard.press("Control+End");
await type(" Just typed.");
await page.keyboard.press("Control+Shift+S");
const dialog = page.getByRole("dialog", { name: "Save as" });
await dialog.waitFor();
const name = dialog.getByTestId("project-name");
ok((await name.inputValue()) === `Copied play ${today}`, `the name starts as the old one and today's date (${await name.inputValue()})`);
ok((await dialog.getByTestId("save-as-location").inputValue()) === DIR.replace(/\/$/, ""), "and the place as the project's own folder");
await page.screenshot({ path: path.join(SHOTS, "65-save-as.png") });
await name.fill("copied PLAY");
await page.keyboard.press("Enter");
await dialog.getByTestId("name-problem").waitFor();
ok(await dialog.getByTestId("save-copy-go").isDisabled(), "a name that is taken is refused, even in other capitals");
await name.fill("Copied play B");
await page.keyboard.press("Enter");
const toast = page.locator(".toast", { hasText: "You are now in the copy" });
await toast.waitFor();
ok((await toast.innerText()).includes("“Copied play” is as you left it"), "the message says which one is open");
await page.screenshot({ path: path.join(SHOTS, "66-saved-as.png") });
const copy = path.join(DIR, "Copied play B");
const [a, b] = [JSON.parse(read(root, "project.json")), JSON.parse(read(copy, "project.json"))];
ok(b.title === "Copied play B" && a.title === "Copied play" && a.id !== b.id, "the copy has its own title and ID");
const from = all(root);
const old = Object.keys(from).filter((f) => f.startsWith("exports/"));
ok(JSON.stringify(all(copy)) === JSON.stringify(Object.fromEntries(Object.entries(from).filter(([f]) => !f.startsWith("exports/") && !f.startsWith(".trash/")))) && old.length === 1, `it has every file but the old exports (${Object.keys(all(copy)).join(", ")})`);
ok(read(copy, scene).includes("Just typed.") && read(root, scene).includes("Just typed."), "with the words typed just before");

await page.getByTestId("editor").click();
await page.keyboard.press("Control+End");
await type(" Only here.");
ok(await until(() => read(copy, scene).includes("Only here.")), "writing goes on in the copy");
ok(JSON.stringify(all(root)) === JSON.stringify(from), "and the original does not change");
await page.getByTestId("toast-action").click();
// The copy stays on screen until the original has opened. (textContent: this line shows in capitals.)
const back = await until(async () => {
  const text = (await page.getByTestId("editor").textContent().catch(() => null)) ?? "";
  return text.includes("Just typed.") && !text.includes("Only here.");
});
ok(back, "the button in the message goes back to the original");

// One scene: right-click.
await page.getByTestId("binder-Scene 1").click({ button: "right" });
await page.screenshot({ path: path.join(SHOTS, "67-row-menu.png") });
await page.getByTestId("save-copy").click();
const one = page.getByRole("dialog", { name: "Save a copy" });
await one.getByTestId("project-name").fill("Scene 1");
ok(await one.getByTestId("save-copy-go").isDisabled(), "a copy of a scene needs a name of its own");
await one.getByTestId("project-name").fill("Scene 1 quiet");
await page.keyboard.press("Enter");
await page.getByTestId("binder-Scene 1 quiet").waitFor();
ok(await until(() => fs.readdirSync(path.join(root, "manuscript/01-act-one")).join() === "01-scene-1.md,02-scene-1-quiet.md"), "the copy is right below the scene");
ok(read(root, "manuscript/01-act-one/02-scene-1-quiet.md") === read(root, scene), "with the same words");
ok(await page.getByTestId("notes").getByText("Remember the cat").waitFor({ timeout: 4000 }).then(() => true, () => false), "and the same notes");

await finish();
