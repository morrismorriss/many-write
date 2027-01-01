import { expect, it } from "vitest";
import { toExportDoc } from "./exporters";
import { parseDoc } from "./markdown";
import { TEMPLATES } from "./templates";
import { generateTypst, type ManuscriptItem, type ProjectMeta } from "./typst";

const meta = { title: "Chat", author: "", titlePage: false } as ProjectMeta;
const chat = "> [!text-left|Sam] Who's in?\n\n> [!text-right] Me\n";

it.each(["book", "article", "document"] as const)("a group chat's names reach the page and the exports of a %s", (id) => {
  const t = TEMPLATES[id];
  const item = { kind: "doc", id: "a", title: "One", blocks: parseDoc(chat, t.mode).blocks } as ManuscriptItem;
  const texts = toExportDoc(t, meta, [item], "x").blocks.filter((b) => b.kind.startsWith("text_"));
  expect(texts.map((b) => b.runs.map((r) => r.text).join(""))).toEqual(["Sam: Who's in?", "Me"]);
  expect(texts[0].runs[0].bold).toBe(true);
  const { source } = generateTypst(t, meta, [item]);
  expect(source).toMatch(/#el\("text_left", [^)]*sender: "Sam"\)/);
  expect(source).not.toMatch(/#el\("text_right", [^)]*sender:/);
});
