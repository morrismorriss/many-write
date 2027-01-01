// Typing while one project closes and the next one opens: every word that shows up on screen is saved.
import path from "node:path";
import { DIR, create, finish, ok, open, read } from "./helpers.mjs";

const { page } = await open();
// Slow file access, so there is time to type while it works.
await page.addInitScript(() => {
  const real = window.fetch;
  window.fetch = async (...a) => {
    if (a[1]?.method === "POST") await new Promise((r) => setTimeout(r, window.slow ?? 0));
    return real(...a);
  };
});
const scene = "manuscript/01-chapter-1.md";
await create(page, "book", "Switch one");
await create(page, "book", "Switch two");
const recent = (title) => page.getByText(title, { exact: true }).first();

/** Type numbered words until `there()`, and give the last text of `root`'s project seen on screen. */
async function typeUntil(title, there) {
  let shown = "";
  const end = Date.now() + 20000;
  for (let i = 0; Date.now() < end && !(await there()); i++) {
    await page.keyboard.insertText(` w${i}`);
    const now = await page.evaluate(() => [document.querySelector(".sidebar")?.innerText.split("\n")[0], document.querySelector("[data-testid=editor]")?.textContent]);
    if (now[0] === title && now[1]) shown = now[1];
  }
  return shown.trim();
}
/** Click in the editor and go to the end: a click alone can land in the middle of a word. */
async function toEnd() {
  await page.getByTestId("editor").click();
  await page.keyboard.press("Control+End");
}
const words = (root) => read(root, scene).trim();
const title = () => page.evaluate(() => document.querySelector(".sidebar")?.innerText.split("\n")[0]);

// ---- to another project, and back
for (const [from, to] of [["Switch two", "Switch one"], ["Switch one", "Switch two"]]) {
  await page.evaluate(() => (window.slow = 0));
  await page.getByTestId("file-btn").click();
  await recent(to).waitFor();
  await page.evaluate(() => (window.slow = 60));
  await recent(to).click();
  await page.evaluate(() => document.querySelector("[data-testid=editor]")?.focus());
  const shown = await typeUntil(from, async () => (await title()) === to);
  ok((await title()) === to, `${to} opens`);
  ok(words(path.join(DIR, from)) === shown, `${from}: all that was on screen is saved (${JSON.stringify(shown.slice(-24))} / ${JSON.stringify(words(path.join(DIR, from)).slice(-24))})`);
  await toEnd();
  await page.keyboard.insertText("Here now.");
  ok(await page.getByTestId("editor").getByText("Here now.").waitFor({ timeout: 4000 }).then(() => true, () => false), `and ${to} can be typed in`);
}

// ---- a title still being typed
await page.evaluate(() => (window.slow = 0));
await page.getByTestId("doc-title").fill("Half typed");
await page.getByTestId("file-btn").click();
await recent("Switch one").click();
await page.waitForFunction(() => document.querySelector(".sidebar")?.innerText.startsWith("Switch one"));
ok(read(DIR, "Switch two", "project.json").includes("Half typed"), "a title being typed is saved too");

// ---- a save that fails: asked first, and staying lets the writer go on
await page.route("**/api/fs.write*", (r) => r.abort());
await toEnd();
await page.keyboard.insertText(" Unsaved.");
await page.getByTestId("file-btn").click();
await recent("Switch two").click();
await page.getByTestId("confirm").waitFor();
await page.keyboard.press("Escape");
await page.getByTestId("confirm").waitFor({ state: "detached" });
await page.unroute("**/api/fs.write*");
await toEnd();
await page.keyboard.insertText(" Still here.");
ok((await title()) === "Switch one" && (await page.getByTestId("editor").textContent()).includes("Still here."), "after a failed save, staying goes on as before");

// ---- to the start screen
await page.getByTestId("file-btn").click();
await page.getByText("Close project", { exact: true }).click();
await page.getByTestId("new-project").waitFor();
ok(read(DIR, "Switch one", scene).includes("Unsaved.") && read(DIR, "Switch one", scene).includes("Still here."), "closing saves the words that failed before");
await page.getByTestId("new-project").click();
ok(await page.getByTestId("new-title").fill("Typed").then(() => true), "and the start screen can be used");

await finish();
