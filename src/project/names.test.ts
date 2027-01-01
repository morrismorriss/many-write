import { describe, expect, it } from "vitest";
import { cleanName, nameProblem } from "./names";

describe("project names", () => {
  it("allows ordinary names, with spaces around them ignored", () => {
    for (const name of ["Night Garden", "  Night Garden  ", "Ça ira", "夜の庭", "Act 1. The sea", "Console", "communion", "It’s (almost) over – v2"]) expect(nameProblem(name), name).toBeNull();
  });

  it("refuses names that are empty, dots, or not allowed on Windows or a Mac", () => {
    expect(nameProblem("")).toMatch(/Type a name/);
    expect(nameProblem("   ")).toMatch(/Type a name/);
    for (const name of [".", "..", "a/b", "a\\b", "What?", 'The "End"', "a:b", "a*b", "<a>", "a|b", "a\tb", "Ends.", ".hidden", "con", "NUL.txt", "Com1", "lpt9.old", "aux "]) expect(nameProblem(name), name).toBeTruthy();
    expect(nameProblem("a/b")).toBe("A name can’t have “/” in it.");
  });

  it("refuses names that are too long, counted as the disk does", () => {
    expect(nameProblem("a".repeat(100))).toBeNull();
    expect(nameProblem("a".repeat(101))).toMatch(/too long/);
    expect(nameProblem("夜".repeat(90))).toMatch(/too long/);
  });

  it("suggests a name that works for one that does not", () => {
    expect(cleanName("Night Garden", "Template")).toBe("Night Garden");
    expect(cleanName("What: a play?", "Template")).toBe("What- a play-");
    expect(cleanName("...", "Template")).toBe("Template");
    expect(cleanName("con", "Template")).toBe("con project");
    for (const name of ["a".repeat(300), "夜".repeat(200), "🌊".repeat(90), "NUL.txt", " .x. ", "a/../b", "COM1 ", "\u0000"]) expect(nameProblem(cleanName(name, "Template")), name).toBeNull();
  });
});
