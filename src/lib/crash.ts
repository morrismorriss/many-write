// What the writer can copy when part of the app stops working: the app's version,
// the system and the error, with none of their words and no folder names in it.
// Nothing is sent anywhere; it only goes on the clipboard when they ask.

import { version } from "../../package.json";

/** The system, from what the webview says about itself. */
export function systemName(userAgent: string): string {
  return userAgent.match(/\(([^)]*)\)/)?.[1] ?? "unknown";
}

const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * An error's message without anything the writer wrote. Quoted parts and paths go;
 * if what is left still shares words in a row with the project, the whole message goes.
 */
export function cleanMessage(message: string, writing: string[]): string {
  const text = message
    .split("\n")[0]
    .replace(/(?:[a-z][a-z0-9+.-]*:\/\/|[A-Za-z]:[\\/]|\\\\|~?\/)[^"'`“”<>()]*/gi, "[path]")
    .replace(/"[^"]*"?|`[^`]*`?|“[^”]*”?|<[^>]*>?|(?<![\p{L}])'[^']*'?/gu, "[…]")
    .slice(0, 300);
  const said = words(text);
  const own = ` ${writing.flatMap(words).join(" ")} `;
  const short = new Set(writing.map((w) => words(w).join(" ")).filter((w) => w && w.split(" ").length < 3));
  const shared = said.some((_, i) => i + 3 <= said.length && own.includes(` ${said.slice(i, i + 3).join(" ")} `));
  const named = said.some((w, i) => short.has(w) || short.has(`${w} ${said[i + 1] ?? ""}`));
  return shared || named ? "(left out: it held words from the project)" : text;
}

/** Where in the app's own code it happened: function names and places, without folders. */
function places(stack: string | undefined): string[] {
  return (stack ?? "")
    .split("\n")
    .map((line) => {
      const at = line.match(/([^/\\\s()@]+?)(?:\?[^:)]*)?:(\d+):(\d+)\)?\s*$/);
      if (!at) return null;
      const fn = line.match(/^\s*(?:at\s+)?([\w$.]+)\s*[(@]/)?.[1];
      return `  ${fn ? `${fn} ` : ""}(${at[1]}:${at[2]}:${at[3]})`;
    })
    .filter((x): x is string => !!x)
    .slice(0, 12);
}

/** The text that "Copy error details" copies. `writing` is everything in the project that must stay out of it. */
export function crashDetails(error: Error, area: string, writing: string[], userAgent = navigator.userAgent): string {
  return [`Many Write ${version}`, `System: ${systemName(userAgent)}`, `Where: ${area}`, `Error: ${/^\w+$/.test(error.name) ? error.name : "Error"}: ${cleanMessage(error.message, writing)}`, ...places(error.stack)].join("\n");
}
