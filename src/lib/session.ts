// The project open in this window, kept outside the interface so a crash cannot take it
// (and the typing it holds) away.

import { confirmFirst } from "../components/Confirm";
import type { ProjectStore } from "../project/store";

export const session: {
  store: ProjectStore | null;
  /** The writer went back to the start screen after a crash: don't reopen the window's project. */
  left: boolean;
} = { store: null, left: false };

/** Save and close a project. False if a save failed and the writer chose to stay. */
export async function leaveProject(store: ProjectStore | null): Promise<boolean> {
  if (!store) return true;
  await store.flushAll().catch(() => {});
  if (store.isDirty() && !(await confirmFirst({ title: "Close this project without saving?", detail: "Some changes could not be saved and will be lost.", yes: "Close anyway", danger: true }))) return false;
  await store.close().catch(() => {});
  return true;
}
