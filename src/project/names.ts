// Names a writer types for a project's folder. They must work on Mac, Windows and
// Linux, so a project can be moved or synced between them.

const MAX_CHARS = 100;
/** File systems count bytes, and letters outside English take several. */
const MAX_BYTES = 240;
// eslint-disable-next-line no-control-regex -- file names cannot hold control characters
const BAD = /[<>:"/\\|?*\x00-\x1f]/;
/** Windows keeps these for devices, whatever follows a dot. */
const RESERVED = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])\s*(?:\.|$)/i;

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** What is wrong with a name, in words for the writer, or null if it can be used. Spaces around it don't count. */
export function nameProblem(typed: string): string | null {
  const name = typed.trim();
  if (!name) return "Type a name for the project.";
  if (name === "." || name === "..") return "A name can’t be only dots.";
  const bad = name.match(BAD)?.[0];
  if (bad) return bad < " " ? "A name must be one line, without tabs." : `A name can’t have “${bad}” in it.`;
  if (name.startsWith(".")) return "A name can’t start with a dot: the folder would be hidden.";
  if (name.endsWith(".")) return "A name can’t end with a dot: Windows doesn’t allow it.";
  if (RESERVED.test(name)) return `Windows keeps the name “${name.split(".")[0].trim()}” for itself. Choose another.`;
  if (name.length > MAX_CHARS || bytes(name) > MAX_BYTES) return `That name is too long. Use ${MAX_CHARS} letters or fewer.`;
  return null;
}

/** The nearest name that can be used: what the name field starts with, never a change to what was typed. */
export function cleanName(name: string, fallback: string): string {
  let safe = [...name.replace(new RegExp(BAD, "g"), "-").trim().replace(/^\.+\s*/, "")].slice(0, MAX_CHARS).join("").slice(0, MAX_CHARS);
  while (bytes(safe) > MAX_BYTES) safe = [...safe].slice(0, -1).join("");
  safe = safe.replace(/[. ]+$/, "");
  if (RESERVED.test(safe)) safe = safe.replace(/^[^.\s]+/, "$& project");
  return nameProblem(safe) ? fallback : safe;
}
