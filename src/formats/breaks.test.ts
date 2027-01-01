// Scene break styles in what is typeset and exported, and in the project they are kept in.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TEMPLATES, type TemplateId } from "./templates";
import { generateTypst, type ManuscriptItem } from "./typst";
import { toExportDoc } from "./exporters";
import type { SceneBreakStyle } from "../project/model";
import { createProject, ProjectStore } from "../project/store";
import { files, resetFs } from "../project/fakeBackend";

vi.mock("../lib/backend", async () => await import("../project/fakeBackend"));

const p = (type: string, text = "") => ({ type: type as never, runs: text ? [{ text }] : [] });
const items = (kind: string): ManuscriptItem[] => [{ kind: "doc", id: "d", title: "One", blocks: [p("paragraph", "Before."), p(kind), p("paragraph", "After.")] }];
const FORMATS: [TemplateId, string][] = [["book", "scene_break"], ["article", "scene_break"], ["essay", "scene_break"], ["document", "divider"]];

beforeEach(() => {
  resetFs();
  vi.stubGlobal("window", { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (id: unknown) => clearTimeout(id as number), setInterval: () => 0, clearInterval: () => {} });
});

async function project(format: TemplateId, settings?: { sceneBreak?: SceneBreakStyle; sceneBreakImage?: string }) {
  const store = await ProjectStore.open(await createProject("/projects", `Breaks ${format}`, format, ""));
  if (settings) await store.updateMeta({ settings });
  return store;
}

describe.each(FORMATS)("scene breaks in a %s", (format, kind) => {
  const t = TEMPLATES[format];

  it("look as they always did until another style is chosen", async () => {
    const store = await project(format);
    const source = generateTypst(t, store.meta(), items(kind)).source;
    if (format === "book") expect(source).toContain('scene-break: "asterisks"');
    else expect(source).not.toContain("scene-break:");
    expect(store.data.settings.sceneBreak).toBeUndefined();
  });

  it.each(["asterisks", "stars", "line", "hearts"] as const)("are drawn as %s on the page, and named for Word and EPUB", async (style) => {
    const store = await project(format, { sceneBreak: style });
    if (style !== (format === "document" ? "line" : "asterisks")) expect(generateTypst(t, store.meta(), items(kind)).source).toContain(`scene-break: "${style}"`);
    const mark = toExportDoc(t, store.meta(), items(kind), "x").blocks.find((b) => b.kind === "scene_break");
    expect(mark?.mark).toBe(style === "asterisks" ? undefined : style);
  });

  it("use the writer's picture, or asterisks once its file is missing", async () => {
    files.set(`/projects/Breaks ${format}/assets/wave.png`, "PNG");
    const store = await project(format, { sceneBreak: "image", sceneBreakImage: "assets/wave.png" });
    expect(generateTypst(t, store.meta(), items(kind)).source).toContain('scene-break-image: "/assets/wave.png"');
    files.delete(`/projects/Breaks ${format}/assets/wave.png`);
    await store.poll();
    expect(store.sceneBreak()).toEqual({ style: "asterisks" });
    expect(generateTypst(t, store.meta(), items(kind)).source).not.toContain("wave.png");
    await store.close();
    // And when the project is opened without it.
    const again = await ProjectStore.open(`/projects/Breaks ${format}`);
    expect(again.sceneBreak()).toEqual({ style: "asterisks" });
    expect(again.data.settings.sceneBreak).toBe("image"); // the choice is kept, for when the file is back
  });
});

it("plays, screenplays and poems have no scene break style", async () => {
  for (const format of ["stage-play", "screenplay", "poem"] as const) {
    const store = await project(format, { sceneBreak: "stars" });
    expect(store.sceneBreak()).toBeUndefined();
    expect(generateTypst(TEMPLATES[format], store.meta(), []).source).not.toContain("scene-break");
  }
});
