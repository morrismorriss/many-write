// Folder access: the page can only reach what was approved, and cannot approve anything itself.
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright");

const URL = process.env.MW_URL ?? "http://localhost:1420";
const DIR = fs.mkdtempSync(path.join(process.env.MW_E2E_DIR ?? os.tmpdir(), "mw-access-"));
// Not inside MW_APPROVED: next to the tests, in the repository.
const PRIVATE = fs.mkdtempSync(path.join(process.cwd(), "e2e", ".private-"));
fs.writeFileSync(path.join(PRIVATE, "secret.md"), "SECRET");

let failures = 0;
const ok = (cond, name) => {
  console.log(`${cond ? "ok  " : "FAIL"} ${name}`);
  if (!cond) failures++;
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1480, height: 920 } });
page.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
let answer = null;
page.on("dialog", (d) => (d.type() === "prompt" ? d.accept(answer ?? d.defaultValue()) : d.accept()));
const api = (cmd, args) =>
  page.evaluate(([c, a]) => fetch(`/api/${c}`, { method: "POST", headers: { "X-Many-Write": "1" }, body: JSON.stringify(a) }).then((r) => r.json()), [cmd, args]);

try {
  await page.goto(`${URL}/?window=1`);
  await page.getByTestId("new-project").waitFor();

  // ---- The page asks for what it was never given
  const secret = path.join(PRIVATE, "secret.md");
  ok(!(await api("fs.read", { path: secret })).ok, "a file outside is not read");
  ok(!(await api("host.pick", { pick: "project", path: PRIVATE })).ok, "the page cannot pick a folder outside");
  ok(!(await api("host.ask", { ask: "open", path: PRIVATE })).ok, "the page cannot allow itself a folder outside");
  ok(!(await api("config.write", { name: "approved.json", content: JSON.stringify({ folders: ["/"] }) })).ok, "the page cannot write the list of approvals");
  ok(!(await api("fs.read", { path: secret })).ok, "after all that, the file is still not read");

  // ---- A typed "Save in" folder that is refused says so, and nothing is made there
  await page.getByTestId("new-project").click();
  await page.getByTestId("new-title").fill("Refused Play");
  await page.getByTestId("new-location").fill(PRIVATE);
  await page.getByTestId("create-project").click();
  await page.locator(".banner.error").waitFor();
  ok(!fs.existsSync(path.join(PRIVATE, "Refused Play")), "no project is made in a refused folder");
  await page.getByTestId("make-default-folder").click();
  await page.waitForTimeout(300);
  ok((await page.locator(".banner.error").count()) === 1, "nor can it become the default folder");

  // ---- One that is allowed works
  await page.getByTestId("new-title").fill("Allowed Play");
  await page.getByTestId("new-location").fill(DIR);
  await page.getByTestId("create-project").click();
  await page.getByTestId("editor").waitFor();
  const root = path.join(DIR, "Allowed Play");
  ok(fs.existsSync(path.join(root, "project.json")), "a project is made in an allowed folder");
  ok(!(await api("fs.walk", { path: DIR })).ok, "only the new project is approved, not the folder around it");

  // ---- A project holding a link that leads outside still opens, without the linked file
  fs.symlinkSync(secret, path.join(root, "manuscript", "99-linked.md"));
  await page.goto(`${URL}/?project=${encodeURIComponent(root)}`);
  await page.getByTestId("editor").waitFor();
  ok(!fs.readFileSync(path.join(root, "project.json"), "utf8").includes("99-linked"), "a link that leads outside is not added to the binder");
  ok(!(await api("fs.read", { path: path.join(root, "manuscript", "99-linked.md") })).ok, "nor can it be read");

  // ---- Opening a refused project says so and keeps the start screen
  await page.goto(`${URL}/?project=${encodeURIComponent(PRIVATE)}`);
  await page.locator(".banner.error").waitFor();
  ok((await page.getByTestId("editor").count()) === 0, "a refused project does not open");
  ok(fs.readdirSync(PRIVATE).join() === "secret.md" && fs.readFileSync(secret, "utf8") === "SECRET", "the private folder is untouched");
} finally {
  await browser.close();
  fs.rmSync(DIR, { recursive: true, force: true });
  fs.rmSync(PRIVATE, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failure(s)` : "\nAll passed");
process.exit(failures ? 1 : 0);
