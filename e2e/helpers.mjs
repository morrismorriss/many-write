// What the newer end-to-end tests share: a browser page, a project to write in, and a template .zip.
import { createRequire } from "node:module";
import { crc32 } from "node:zlib";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { inflateRawSync } from "node:zlib";

const { chromium } = createRequire(import.meta.url)("playwright");
export const URL = process.env.MW_URL ?? "http://localhost:1420";
export const DIR = process.env.MW_E2E_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), "mw-e2e-"));
export const SHOTS = process.env.MW_SHOTS ?? "e2e/out";
fs.mkdirSync(DIR, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const read = (...parts) => fs.readFileSync(path.join(...parts), "utf8");

let failures = 0;
export const ok = (cond, msg) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`);
  if (!cond) failures++;
};

export const browser = await chromium.launch();

/** A page of the app. `answer.path` is what the next file or folder dialog gets. */
export async function open() {
  const page = await browser.newPage({ viewport: { width: 1480, height: 920 }, deviceScaleFactor: Number(process.env.MW_DPR ?? 1) });
  page.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
  const answer = { path: "" };
  page.on("dialog", (d) => void (d.type() === "prompt" ? d.accept(answer.path) : d.accept()));
  return { page, answer, type: (t) => page.keyboard.type(t, { delay: 3 }), pill: async () => (await page.getByTestId("type-pill").innerText()).trim() };
}

/** Make a new project from the start screen and put the cursor in its first document. */
export async function create(page, template, title, dir = DIR) {
  fs.rmSync(path.join(dir, title), { recursive: true, force: true });
  await page.goto(URL);
  await page.getByTestId("new-project").click();
  await page.getByTestId(`tmpl-${template}`).click();
  await page.getByTestId("new-title").fill(title);
  await page.getByTestId("new-location").fill(dir);
  await page.getByTestId("create-project").click();
  await page.getByTestId("file-btn").waitFor();
  if (template !== "zine") {
    await page.getByTestId("editor").click();
    await page.keyboard.press("Control+End");
  }
  return path.join(dir, title);
}

/** Write a .zip of text files (stored, not compressed): `{ "Folder/file.md": "text" }`. */
export function writeZip(file, entries) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const n = Buffer.from(name);
    const data = Buffer.from(text);
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0);
    head.writeUInt16LE(0x800, 2); // names are UTF-8
    head.writeUInt32LE(crc32(data), 10);
    head.writeUInt32LE(data.length, 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt16LE(n.length, 22);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    const item = Buffer.concat([Buffer.from("PK\x03\x04"), head, n, data]);
    central.push(Buffer.concat([Buffer.from("PK\x01\x02\x14\x00"), head, tail, n]));
    local.push(item);
    offset += item.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(central.length, 4);
  end.writeUInt16LE(central.length, 6);
  end.writeUInt32LE(dir.length, 8);
  end.writeUInt32LE(offset, 12);
  fs.writeFileSync(file, Buffer.concat([...local, dir, Buffer.from("PK\x05\x06"), end]));
}

/** A writing template: `docs` is `{ "01-opening.md": "text" }`. */
export function writeTemplate(file, name, type, docs) {
  const folder = "Template";
  writeZip(file, {
    [`${folder}/template.json`]: JSON.stringify({ name, type, version: 1, order: Object.keys(docs) }),
    ...Object.fromEntries(Object.entries(docs).map(([f, text]) => [`${folder}/${f}`, text])),
  });
}

export async function finish() {
  await browser.close();
  console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
  process.exit(failures ? 1 : 0);
}

/** The files in a .docx or .epub, by name. */
export function unzip(file) {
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
