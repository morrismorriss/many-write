import { afterEach, describe, expect, it, vi } from "vitest";
import capability from "../../src-tauri/capabilities/default.json";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

async function load(window: object) {
  vi.resetModules();
  vi.stubGlobal("window", window);
  return (await import("./backend")).confirmFirst;
}
afterEach(() => {
  vi.unstubAllGlobals();
  invoke.mockReset();
});

describe("confirmFirst", () => {
  it("waits for the system message in the desktop app", async () => {
    // What the dialog plugin puts in place of window.confirm: a promise, which is always truthy.
    const confirm = vi.fn(async () => false);
    const confirmFirst = await load({ __TAURI_INTERNALS__: {}, confirm });
    invoke.mockResolvedValueOnce("Cancel").mockResolvedValueOnce("Ok");
    expect(await confirmFirst("Delete?")).toBe(false);
    expect(await confirmFirst("Delete?")).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("takes a question that could not be shown as a no", async () => {
    const confirmFirst = await load({ __TAURI_INTERNALS__: {} });
    invoke.mockRejectedValueOnce("dialog.message not allowed");
    expect(await confirmFirst("Delete?")).toBe(false);
  });

  it("may show the system message", () => {
    expect(capability.permissions).toContain("dialog:allow-message");
  });

  it("uses the browser's own question in a browser", async () => {
    const confirmFirst = await load({ confirm: () => false });
    expect(await confirmFirst("Delete?")).toBe(false);
  });
});
