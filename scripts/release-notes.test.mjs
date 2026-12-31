import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INSTALL_NOTES, changelogSection, releaseNotes } from "./release-notes.mjs";

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const sample = `# Changelog

## [Unreleased]

### Added

- Next thing.

## [1.1.0] - 2026-02-01

### Fixed

- A bug.

## [1.1.0-beta] - 2026-01-15

- Early look.

## [1.0.0] - 2026-01-01

- First.
`;

describe("release notes", () => {
  it("uses only that version's section, with the install notes underneath", () => {
    expect(releaseNotes(sample, "v1.1.0")).toBe(`### Fixed\n\n- A bug.\n\n---\n\n${INSTALL_NOTES}`);
  });

  it("reads the last section and Windows line endings", () => {
    expect(changelogSection(sample.replace(/\n/g, "\r\n"), "1.0.0")).toBe("- First.");
  });

  it("stops the release when the version has no notes", () => {
    expect(() => releaseNotes(sample, "v2.0.0")).toThrow(/no notes for 2\.0\.0/);
    expect(() => releaseNotes("## [2.0.0] - 2026-03-01\n\n## [1.0.0]\n- First.", "v2.0.0")).toThrow(/no notes/);
  });

  it("uses Unreleased for a run started by hand", () => {
    expect(releaseNotes(sample, "main")).toContain("- Next thing.");
    expect(releaseNotes("# Changelog", "main")).toBe(INSTALL_NOTES);
  });

  it("CHANGELOG.md has notes for the current version", () => {
    const { version } = JSON.parse(read("package.json"));
    expect(changelogSection(read("CHANGELOG.md"), version)).toBeTruthy();
  });
});
