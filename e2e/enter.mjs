// The Enter key on headings, in a new project of every format and in projects made
// from a template. Same environment as smoke.mjs.
import path from "node:path";
import fs from "node:fs";
import { DIR, URL, create, finish, ok, open, sleep, writeTemplate } from "./helpers.mjs";

const { page, answer, type, pill } = await open();
/** The editor learns where the browser moved the cursor a moment later, so give it that moment. */
const press = async (key) => {
  await page.keyboard.press(key);
  if (/^(Arrow|Home|End)/.test(key)) await sleep(60);
};
/** The lines in the editor as [type, text]. */
const lines = () => page.$$eval('[data-testid="editor"] p.el', (ps) => ps.map((p) => [p.dataset.type, p.textContent]));

/** Each heading of a format, and the "/" menu words that make it. */
const FORMATS = {
  "stage-play": { text: "direction", headings: { scene_heading: "scene heading" } },
  screenplay: { text: "action", headings: { scene_heading: "scene heading" } },
  book: { text: "paragraph", headings: { title: "heading 1", heading: "heading 2", subheading: "heading 3" } },
  article: { text: "paragraph", headings: { title: "heading 1", heading: "heading 2", subheading: "heading 3" } },
  essay: { text: "paragraph", headings: { heading: "heading 2", subheading: "heading 3" } },
  document: { text: "paragraph", headings: { title: "heading 1", heading: "heading 2", subheading: "heading 3" } },
};
const MARKS = { title: "# ", heading: "## ", subheading: "### ", scene_heading: "## " };

async function check(where, { text, headings }) {
  for (const kind of Object.keys(headings)) {
    const fresh = async () => {
      await press("Control+a");
      await press("Delete");
      if ((await lines())[0][0] !== kind) await type(MARKS[kind]);
      await type("Morning light");
    };
    const expect = async (want, what) => {
      const got = await lines();
      ok(JSON.stringify(got) === JSON.stringify(want), `${where}, ${kind}: ${what}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` (${JSON.stringify(got)})`}`);
    };
    await fresh();
    const first = (await lines())[0];
    if (first[0] !== kind) {
      ok(false, `${where}: could not make a ${kind} (${first})`);
      continue;
    }
    const title = first[1];
    await press("Enter");
    await expect([[kind, title], [text, ""]], "Enter at the end starts text");
    await fresh();
    for (let i = 0; i < 5; i++) await press("ArrowLeft");
    await press("Enter");
    await expect([[kind, title.slice(0, 8)], [text, title.slice(8)]], "Enter in the middle leaves the rest as text");
    await fresh();
    await press("Home");
    await press("Enter");
    await expect([[text, ""], [kind, title]], "Enter at the start opens a line of text above");
  }
}

for (const [format, want] of Object.entries(FORMATS)) {
  await create(page, format, `Enter ${format}`);
  await check(`new ${format}`, want);
}

// A poem has one title, on its first line, and a new poem starts on it.
{
  const root = await create(page, "poem", "Enter poem");
  await press("Control+a");
  await type("Low Tide");
  await press("Home");
  await press("Enter");
  ok(JSON.stringify(await lines()) === '[["line",""],["title","Low Tide"]]', "new poem: Enter at the start of the title opens a line above");
  await press("End");
  await press("Enter");
  ok((await pill()) === "Line", "new poem: Enter at the end of the title starts a line");
  await type("The sea goes out");
  await sleep(2400);
  const md = fs.readFileSync(path.join(root, "manuscript/01-poem-1.md"), "utf8");
  ok(md === "# Low Tide\n\nThe sea goes out\n", `new poem: the title stays the title in the file (${JSON.stringify(md)})`);
}

// The same in projects made from a template.
for (const format of ["stage-play", "screenplay", "book"]) {
  const name = `Enter from template ${format}`;
  fs.rmSync(path.join(DIR, name), { recursive: true, force: true });
  answer.path = path.join(DIR, `${format}.zip`);
  writeTemplate(answer.path, name, format, { "01-opening.md": "## Opening\n\n<!-- GUIDE: Begin here. -->\n", "02-ending.md": "Ending.\n" });
  await page.goto(URL);
  await page.getByTestId("import-template").click();
  await page.getByTestId("template-location").fill(DIR);
  await page.getByTestId("template-import-go").click();
  await page.getByTestId("editor").click();
  await check(`${format} from a template`, FORMATS[format]);
}

// Scripts: the empty line still cycles through the types, without getting stuck.
await create(page, "stage-play", "Enter cycle");
await press("Control+a");
await press("Delete");
const seen = [];
for (let i = 0; i < 4; i++) {
  await press("Enter");
  seen.push(await pill());
}
ok(new Set(seen).size === 4 && (await lines()).length === 1, `stage play: Enter on an empty line goes round the types (${seen.join(", ")})`);

await finish();
