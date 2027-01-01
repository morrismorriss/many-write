// The project open in this window, kept outside the interface so a crash cannot take it
// (and the typing it holds) away.

import { confirmFirst } from "../components/Confirm";
import type { ProjectStore } from "../project/store";

export const session: {
  store: ProjectStore | null;
  /** The writer went back to the start screen after a crash: don't reopen the window's project. */
  left: boolean;
} = { store: null, left: false };

let leaving = false;

/**
 * Save and close a project, then show what comes `next`. Until that is on screen the old project
 * takes no typing or clicks: it is closed, so nothing more would be saved. False if a save failed
 * and the writer chose to stay, or if the window is already on its way to another project.
 */
export async function leaveProject(store: ProjectStore | null, next: () => Promise<void> | void = () => {}): Promise<boolean> {
  if (leaving) return false;
  leaving = true;
  const app = document.getElementById("root");
  const focused = document.activeElement;
  // A title being typed is saved when its field loses focus.
  if (store && focused instanceof HTMLElement) focused.blur();
  if (store && app) app.inert = true;
  try {
    // The question is outside #root, so it can be answered.
    if (store && !(await store.settle()) && !(await confirmFirst({ title: "Close this project without saving?", detail: "Some changes could not be saved and will be lost.", yes: "Close anyway", danger: true }))) {
      if (app) app.inert = false;
      if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
      return false;
    }
    await store?.close().catch(() => {});
    await next();
    return true;
  } finally {
    leaving = false;
    if (app) app.inert = false;
  }
}
