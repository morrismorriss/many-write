import { describe, expect, it } from "vitest";
import { parseTemplateFiles } from "./templates";

const files = [
  { path: "My Template/template.json", content: JSON.stringify({ name: "My Template", type: "document", version: 1, order: ["02-ending.md", "01-opening.md"] }) },
  { path: "My Template/01-opening.md", content: "<!-- GUIDE: Begin here. -->\n\nOpening." },
  { path: "My Template/02-ending.md", content: "Ending." },
];

describe("template import validation", () => {
  it("accepts the supplied Screenwriting Structure sample layout", () => {
    const order = [
      "01 Opening Images.md",
      "02 Inciting Incident.md",
      "03 Reluctance.md",
      "04 Attack.md",
      "05 Friends, Enemies, Tests.md",
      "06 Midpoint Reversal.md",
      "07 Bad Guys Closing In.md",
      "08 Dark Night of the Soul.md",
      "09 Apotheosis.md",
      "10 Crisis.md",
      "11 Climax.md",
      "12 Resolution.md",
      "13 Elixir of Life.md",
    ];
    const sample = [
      {
        path: "Screenwriting Structure/template.json",
        content: JSON.stringify({ name: "Screenwriting Structure", type: "screenplay", version: 1, order }),
      },
      ...order.map((file, index) => ({
        path: `Screenwriting Structure/${file}`,
        content: `# ${file.replace(/^\d+\s+/, "").replace(/\.md$/, "")}\n\n<!-- GUIDE: Guidance ${index + 1}. -->`,
      })),
    ];

    const template = parseTemplateFiles(sample);
    expect(template.name).toBe("Screenwriting Structure");
    expect(template.type).toBe("screenplay");
    expect(template.documents.map((doc) => doc.file)).toEqual(order);
    expect(template.documents[0].title).toBe("Opening Images");
    expect(template.documents[12].title).toBe("Elixir of Life");
  });

  it("uses the manifest order and preserves document contents", () => {
    const template = parseTemplateFiles(files);
    expect(template.type).toBe("document");
    expect(template.documents.map((doc) => doc.file)).toEqual(["02-ending.md", "01-opening.md"]);
    expect(template.documents[1].content).toContain("<!-- GUIDE:");
  });

  it("rejects unknown versions, unsafe paths, and incomplete order lists", () => {
    expect(() => parseTemplateFiles([{ ...files[0], content: JSON.stringify({ name: "Bad", type: "document", version: 2, order: [] }) }, ...files.slice(1)])).toThrow(/version 2 is not supported/);
    expect(() => parseTemplateFiles([{ ...files[0], path: "../template.json" }, ...files.slice(1)])).toThrow(/unsafe or nested path/);
    expect(() => parseTemplateFiles([{ ...files[0], content: JSON.stringify({ name: "Bad", type: "document", version: 1, order: ["01-opening.md"] }) }, ...files.slice(1)])).toThrow(/order must list every/);
  });
});
