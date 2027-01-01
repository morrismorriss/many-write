// Breaks each part of the window on purpose: the rest must keep working and nothing typed
// may be lost. The breaks are put into the pages the browser loads, not into the app.
// Same environment as smoke.mjs.
import path from "node:path";
import { SHOTS, browser, create, finish, ok, open, read, sleep } from "./helpers.mjs";

const { page, type } = await open();
await browser.contexts()[0].grantPermissions(["clipboard-read", "clipboard-write"]);

/** Make a component throw while `window.broken` is its name. */
async function breakable(file, name, component) {
  await page.route(`**/src/${file}*`, async (route) => {
    const r = await route.fetch();
    const text = await r.text();
    const start = new RegExp(`function ${component}\\(.*\\{\\n`);
    if (!start.test(text)) throw new Error(`${component} was not found in ${file}`);
    await route.fulfill({ response: r, body: text.replace(start, (m) => `${m}if (window.broken === "${name}") throw new Error('Cannot draw "The gull lands" from /home/sam/Secret Play/scene.md');\n`) });
  });
}
await breakable("components/Preview.tsx", "preview", "Preview");
await breakable("components/Binder.tsx", "binder", "Binder");
await breakable("editor/EditorPane.tsx", "editor", "EditorPane");
await breakable("components/Workspace.tsx", "app", "Workspace");

const setBroken = (name) => page.evaluate((n) => void (window.broken = n), name);
const scene = (root) => read(root, "manuscript/01-act-one/01-scene-1.md");
const root = await create(page, "stage-play", "Crash Test");
await page.getByTestId("doc-title").waitFor();
await type("Scene one");
await page.keyboard.press("Enter");

const areas = [
  ["preview", async () => void (await page.getByTestId("doc-title").waitFor())],
  ["binder", async () => void (await page.getByTestId("doc-title").waitFor())],
  ["editor", async () => void (await page.getByTestId("binder-Scene 1").waitFor())],
  ["app", async () => {}],
];
for (const [area, restWorks] of areas) {
  await page.locator('[data-testid="editor"] p').last().click();
  await page.keyboard.press("End");
  await setBroken(area);
  // The very next key draws the window again, so this word is typed just before the crash.
  await type(`Word${area} `);
  const crash = page.getByTestId(`crash-${area}`);
  await crash.waitFor();
  await crash.getByTestId("crash-saved").waitFor();
  ok((await crash.getByTestId("crash-saved").innerText()).startsWith("Everything you typed is saved."), `${area}: says the writing is saved`);
  // An editor that breaks on the first letter takes no more of them.
  const typed = area === "editor" || area === "app" ? "W" : `Word${area}`;
  ok(scene(root).includes(typed), `${area}: what was typed just before is in the file`);
  ok((await page.locator(".crash").count()) === 1, `${area}: only that part stopped`);
  await restWorks();
  await page.screenshot({ path: path.join(SHOTS, `60-crash-${area}.png`) });
  await crash.getByTestId("crash-copy").click();
  await crash.getByText("Copied").waitFor();
  const details = await page.evaluate(() => navigator.clipboard.readText());
  ok(/^Many Write \d+\.\d+\.\d+\nSystem: .+\nWhere: .+\nError: Error: /.test(details), `${area}: the details have the version, system and error`);
  ok(!/gull|sam|Secret|Word|Crash Test|\/(home|src|tmp)/i.test(details.replace(/^System: .*$/m, "")), `${area}: the details hold no writing and no folders (${details.split("\n")[3]})`);
  // Still broken: trying again says so again instead of blanking.
  await crash.getByTestId("crash-retry").click();
  await crash.getByTestId("crash-saved").waitFor();
  await setBroken(null);
  await crash.getByTestId("crash-retry").click();
  await page.getByTestId("editor").waitFor();
  await page.locator(".preview-pane canvas, .preview-pane img, .preview-pane [data-testid=page-label]").first().waitFor();
  ok((await page.locator(".crash").count()) === 0 && (await page.getByTestId("editor").innerText()).includes(typed), `${area}: Try again brings it back with the words in it`);
}

// The editor is broken on one scene only: another one still opens.
await setBroken("editor");
await page.getByTestId("add-in-Manuscript").click().catch(() => {});
await page.getByTestId("crash-editor").waitFor();
await page.getByTestId("crash-editor").getByTestId("crash-projects").click();
await page.getByTestId("new-project").waitFor();
ok(true, "Back to projects leads to the start screen");
await setBroken(null);

// The whole window broken: Back to projects starts again without the project.
await create(page, "stage-play", "Crash Test 2");
await setBroken("app");
await type("x");
await page.getByTestId("crash-app").getByTestId("crash-projects").click();
await page.getByTestId("new-project").waitFor();
ok((await page.locator(".crash").count()) === 0, "Back to projects works when the whole window stopped");
await sleep(200);

await finish();
