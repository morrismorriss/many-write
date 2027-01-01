import { describe, expect, it } from "vitest";
import { version } from "../../package.json";
import { cleanMessage, crashDetails } from "./crash";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";

describe("the error details a writer can copy", () => {
  it("has the version, the system and the error, with places in the code but no folders", () => {
    const e = new TypeError("Cannot read properties of undefined");
    e.stack = "TypeError: Cannot read properties of undefined\n    at draw (http://localhost:1420/src/components/Preview.tsx?t=1:10:5)\n    at C:\\Users\\Sam\\app\\index-a1.js:2:30\nrun@tauri://localhost/assets/index-b2.js:3:4";
    const text = crashDetails(e, "preview", [], UA);
    expect(text).toBe(
      [`Many Write ${version}`, "System: Macintosh; Intel Mac OS X 10_15_7", "Where: preview", "Error: TypeError: Cannot read properties of undefined", "  draw (Preview.tsx:10:5)", "  (index-a1.js:2:30)", "  run (index-b2.js:3:4)"].join("\n"),
    );
  });

  it("never holds a folder or file name", () => {
    for (const path of ["/Users/sam/My Secret Play/scene.md", "C:\\Users\\Sam\\My Secret Play\\scene.md", "\\\\server\\My Secret Play", "file:///home/sam/My Secret Play", "~/My Secret Play"]) {
      expect(cleanMessage(`Could not open ${path}`, [])).toBe("Could not open [path]");
    }
  });

  it("never holds the writing", () => {
    expect(cleanMessage('Invalid content for node doc: <paragraph("The sea goes out")>', [])).not.toMatch(/sea/);
    expect(cleanMessage("Unexpected “Anna” here", [])).not.toMatch(/Anna/);
    expect(cleanMessage("Bad line: The sea goes out tonight", ["…when the sea, goes out again."])).not.toMatch(/sea/);
    expect(cleanMessage("No character called Anna", ["Anna"])).not.toMatch(/Anna/);
    expect(cleanMessage("Cannot read properties of undefined", ["The sea goes out"])).toBe("Cannot read properties of undefined");
  });
});
