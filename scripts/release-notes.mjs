// Prints the GitHub Release notes for a version: its CHANGELOG.md section,
// with the install notes underneath. Used by .github/workflows/release.yml.
//   node scripts/release-notes.mjs v0.14.0
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const INSTALL_NOTES = "See the README for install notes (the builds are not yet code-signed).";

/** The text under `## [version]`, or null if there is no such section. */
export function changelogSection(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const heading = (line) => /^## \[([^\]]+)\]/.exec(line)?.[1];
  const start = lines.findIndex((line) => heading(line) === version);
  if (start < 0) return null;
  const next = lines.findIndex((line, i) => i > start && /^## /.test(line));
  return lines.slice(start + 1, next < 0 ? undefined : next).join("\n").trim();
}

/** Notes for a tag such as "v0.14.0". A run without a version tag (started by hand) uses "Unreleased". */
export function releaseNotes(changelog, ref) {
  const version = /^v(\d.*)$/.exec(ref)?.[1];
  const section = changelogSection(changelog, version ?? "Unreleased");
  if (version && !section) {
    throw new Error(`CHANGELOG.md has no notes for ${version}. Add a "## [${version}] - YYYY-MM-DD" section, then tag again.`);
  }
  return section ? `${section}\n\n---\n\n${INSTALL_NOTES}` : INSTALL_NOTES;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
    console.log(releaseNotes(changelog, process.argv[2] ?? ""));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
