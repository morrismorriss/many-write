// Making a project from a template under a name the writer chose.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { files, resetFs } from "./fakeBackend";
import { createFromTemplate, parseTemplateFiles, suggestedName } from "./templates";

vi.mock("../lib/backend", async () => await import("./fakeBackend"));

const template = (name: string) => {
  const manifest = JSON.stringify({ name, type: "screenplay", version: 1, order: ["01-opening.md"] });
  return parseTemplateFiles([
    { path: "T/template.json", content: manifest },
    { path: "T/01-opening.md", content: "Opening." },
  ]);
};

beforeEach(resetFs);

describe("naming a project made from a template", () => {
  it("uses the chosen name for the folder, the title and the README, and leaves template.json alone", async () => {
    const t = template("Screenwriting Structure");
    const root = await createFromTemplate("/projects", t, "  Night Garden ");
    expect(root).toBe("/projects/Night Garden");
    expect(JSON.parse(files.get(`${root}/project.json`)!).title).toBe("Night Garden");
    expect(files.get(`${root}/README.md`)).toMatch(/^# Night Garden\n/);
    expect(JSON.parse(files.get(`${root}/template.json`)!).name).toBe("Screenwriting Structure");
  });

  it("starts with the template's own name, or one that works if it cannot name a folder", () => {
    expect(suggestedName(template("Screenwriting Structure"))).toBe("Screenwriting Structure");
    expect(suggestedName(template("What now? 1/2"))).toBe("What now- 1-2");
  });

  it("makes nothing under a name that cannot be used", async () => {
    await expect(createFromTemplate("/projects", template("T"), " ")).rejects.toThrow(/Type a name/);
    await expect(createFromTemplate("/projects", template("T"), "a/b")).rejects.toThrow(/can’t have/);
    expect(files.size).toBe(0);
  });
});
