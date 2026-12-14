// End-to-end check of the projects folder on the home screen: choosing a
// default folder, moving the whole folder with its projects, and moving one
// project from the Recent list. Usage as for smoke.mjs.

import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const { chromium } = createRequire(import.meta.url)("playwright");

const URL = process.env.MW_URL ?? "http://localhost:1420";
const DIR = fs.mkdtempSync(path.join(process.env.MW_E2E_DIR ?? os.tmpdir(), "mw-folder-"));
const SHOTS = process.env.MW_SHOTS ?? "e2e/out";
fs.mkdirSync(SHOTS, { recursive: true });

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1480, height: 920 }, deviceScaleFactor: Number(process.env.MW_DPR ?? 1) });
page.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
let promptAnswer = null;
page.on("dialog", (d) => (d.type() === "prompt" ? d.accept(promptAnswer ?? d.defaultValue()) : d.accept()));
const home = async () => {
  await sleep(700); // settings are saved after a short pause
  await page.goto(`${URL}/?window=1`);
  await page.getByTestId("projects-folder").waitFor();
  await sleep(200);
};

const A = path.join(DIR, "A");
const B = path.join(DIR, "B");
const C = path.join(DIR, "C");

// ---- 1. Choose a default folder from the new-project form
await page.goto(`${URL}/?window=1`);
await page.getByTestId("new-project").click();
await page.getByTestId("new-title").fill("Folder Play");
await page.getByTestId("new-location").fill(A);
await page.getByTestId("make-default-folder").click();
await page.getByTestId("create-project").click();
await page.getByTestId("editor").waitFor();
ok(fs.existsSync(path.join(A, "Folder Play", "project.json")), "project created in the chosen folder");
await home();
ok((await page.getByTestId("projects-folder").innerText()).includes(A), "home screen shows the default projects folder");
await page.getByTestId("new-project").click();
ok((await page.getByTestId("new-location").inputValue()) === A, "new projects start in the default folder");
await page.getByRole("button", { name: "Back" }).click();

// ---- 2. Move the whole folder
promptAnswer = B;
await page.getByTestId("change-projects-folder").click();
await page.getByTestId("folder-choice").waitFor();
await page.screenshot({ path: path.join(SHOTS, "projects-folder-move.png") });
await page.getByTestId("move-folder").click();
await page.getByTestId("welcome-notice").waitFor();
ok(fs.existsSync(path.join(B, "Folder Play", "project.json")), "the whole folder moved with its project");
ok(!fs.existsSync(A), "the old folder is gone");
ok((await page.locator(".recent-meta").first().innerText()).includes(B), "Recent points at the moved project");
await home();
ok((await page.getByTestId("projects-folder").innerText()).includes(B), "the new folder is remembered after a restart");

// ---- 3. A clash moves nothing
fs.mkdirSync(path.join(C, "Folder Play"), { recursive: true });
promptAnswer = C;
await page.getByTestId("change-projects-folder").click();
await page.getByTestId("move-folder").click();
await page.locator(".banner.error").waitFor();
ok(fs.existsSync(path.join(B, "Folder Play", "project.json")), "a name clash leaves everything where it was");
ok((await page.locator(".recent-meta").first().innerText()).includes(B), "after a refused move, Recent still points at the project");
await page.getByRole("button", { name: "Cancel" }).click();
fs.rmSync(C, { recursive: true });

// ---- 4. Move one project from the Recent list, then open it
promptAnswer = C;
await page.locator(".recent-row").first().hover();
await page.getByTestId("move-project").first().click();
await page.getByTestId("welcome-notice").waitFor();
ok(fs.existsSync(path.join(C, "Folder Play", "project.json")), "a single project moved");
ok((await page.getByTestId("projects-folder").innerText()).includes(B), "moving one project keeps the default folder");
await page.screenshot({ path: path.join(SHOTS, "projects-folder.png") });
await page.locator(".recent-open").first().click();
await page.getByTestId("editor").waitFor();
ok(true, "the moved project opens from Recent");

// ---- 5. "Only use it for new projects" leaves projects where they are
fs.mkdirSync(path.join(B, "Another Play"), { recursive: true });
await home();
promptAnswer = path.join(DIR, "D");
await page.getByTestId("change-projects-folder").click();
await page.getByTestId("folder-choice").waitFor();
await page.getByTestId("switch-folder-only").click();
ok(fs.existsSync(path.join(B, "Another Play")) && (await page.getByTestId("projects-folder").innerText()).includes(path.join(DIR, "D")), "switching without moving keeps the old folder");


// ---- 6. An empty folder switches without asking
promptAnswer = path.join(DIR, "E");
await page.getByTestId("change-projects-folder").click();
await page.getByTestId("welcome-notice").waitFor();
ok((await page.getByTestId("folder-choice").count()) === 0 && (await page.getByTestId("projects-folder").innerText()).includes(path.join(DIR, "E")), "an empty projects folder switches without asking");

await browser.close();
fs.rmSync(DIR, { recursive: true, force: true });
console.log(failures ? `\n${failures} failure(s)` : "\nAll passed");
process.exit(failures ? 1 : 0);
