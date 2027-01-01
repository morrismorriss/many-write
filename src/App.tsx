import { useCallback, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { ProjectStore } from "./project/store";
import { Welcome } from "./components/Welcome";
import { Workspace } from "./components/Workspace";
import { ThemeBuilder } from "./components/ThemeBuilder";
import { confirmFirst } from "./components/Confirm";
import { appPaths, isTauri, openWindow, permit, pickDone, pickFile, pickFolder } from "./lib/backend";
import { loadEmojiFont } from "./lib/emojiFont";
import { FieldPicker } from "./components/FieldPicker";
import { leaveProject, session } from "./lib/session";
import { ImportDialog } from "./components/ImportDialog";
import { ImportTemplateDialog } from "./components/ImportTemplateDialog";
import { DonateDialog, donateOnLaunch } from "./components/Donate";
import {
  applyTheme,
  BUILT_IN_THEMES,
  DEFAULT_SETTINGS,
  deleteCustomTheme,
  loadCustomThemes,
  loadSettings,
  saveCustomTheme,
  saveSettings,
  saveSettingNow,
  type AppSettings,
  type Theme,
} from "./themes/themes";

export function App() {
  const [settings, setSettingsState] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [custom, setCustom] = useState<Theme[]>([]);
  const [store, setStore] = useState<ProjectStore | null>(() => session.store);
  useEffect(() => {
    session.store = store;
  }, [store]);
  const [error, setError] = useState<string | null>(null);
  const [building, setBuilding] = useState<Theme | null>(null);
  const [themeFolder, setThemeFolder] = useState("");
  const [ready, setReady] = useState(false);
  const [startNew, setStartNew] = useState(false);
  const [importing, setImporting] = useState<string | null>(null);
  const [templatePath, setTemplatePath] = useState<string | null>(null);
  const [donating, setDonating] = useState(false);

  const themes = [...BUILT_IN_THEMES, ...custom];
  const theme = themes.find((t) => t.id === settings.theme) ?? BUILT_IN_THEMES[0];

  // Emoji are drawn by the bundled face, on screen and on the page, so the writer
  // sees the same glyph either way. Loading it can wait; typing does not.
  useEffect(() => {
    void loadEmojiFont();
  }, []);

  useEffect(() => {
    void (async () => {
      const [s, c, paths] = await Promise.all([loadSettings(), loadCustomThemes(), appPaths()]);
      // Count launches of the first window for the occasional donate popup (not windows opened from it).
      const opened = new URLSearchParams(window.location.search).has("project") || new URLSearchParams(window.location.search).has("window");
      // Desktop app only: the browser build is for development and automated tests.
      if (!opened && isTauri) {
        const d = donateOnLaunch(s.donate);
        s.donate = d.next;
        saveSettings(s);
        if (d.show) setDonating(true);
      }
      setSettingsState(s);
      setCustom(c);
      setThemeFolder(`${paths.config}/themes`);
      setReady(true);
      const last = new URLSearchParams(window.location.search).get("project");
      // eslint-disable-next-line react-hooks/immutability -- runs after the first render, when openProject exists
      if (last && !session.store && !session.left) void openProject(last);
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, at launch

  useEffect(() => {
    if (!building) applyTheme(theme);
  }, [theme, building]);

  const setSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettingsState((s) => {
      const next = { ...s, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  /** Put a project (or the start screen) on screen at once, so the closed one can't be typed in. */
  const show = (s: ProjectStore | null) => flushSync(() => setStore(s));

  /** Say what went wrong, where the writer is looking: over the open project, or on the start screen. */
  const report = (e: unknown) => (store ? store.toast((e as Error).message, "error") : setError((e as Error).message));
  /** A dialog's choice, or null if it was cancelled or could not be used. */
  const chosen = (choice: Promise<string | null>) =>
    choice.catch((e) => {
      report(e);
      return null;
    });

  const openProject = async (root: string): Promise<ProjectStore | undefined> => {
    setError(null);
    try {
      // Asked before the open project is closed, so a "no" leaves it as it is.
      await permit("open", root);
    } catch (e) {
      report(e);
      return;
    }
    let opened: ProjectStore | undefined;
    await leaveProject(store, async () => {
      try {
        // A single markdown/text/Fountain file opens on its own; anything else is a project folder.
        opened = /\.(md|markdown|txt|fountain|spmd)$/i.test(root) ? await ProjectStore.openSingle(root) : await ProjectStore.open(root);
        show(opened);
        // A project remembers the theme it was last written in.
        if (opened.data.theme) setSettings({ theme: opened.data.theme });
      } catch (e) {
        show(null);
        setError((e as Error).message);
      }
    });
    return opened;
  };

  /** After "Save as": go on in the copy, with a way back. */
  const openCopy = async (original: ProjectStore, root: string, left: number) => {
    const { root: from, data } = original;
    const copy = await openProject(root);
    if (!copy) return;
    const missing = left ? ` ${left === 1 ? "One linked file" : `${left} linked files`} from outside the project could not be copied.` : "";
    copy.toast(`You are now in the copy, “${copy.data.title}”. “${data.title}” is as you left it.${missing}`, left ? "warn" : "info", {
      label: `Go back to “${data.title}”`,
      run: () => void openProject(from),
    });
  };

  const docsDir = async () => (store ? store.root : (await appPaths()).documents);
  const openDocument = async () => {
    const p = await chosen(pickFile("document", "Open a document", ["md", "markdown", "txt", "fountain"], await docsDir()));
    if (p) void openProject(p);
  };
  const importFile = async () => {
    const p = await chosen(pickFile("import", "Import a document", ["docx", "fdx", "fountain", "pdf", "rtf", "md", "txt"], await docsDir()));
    if (p) setImporting(p);
  };
  const importTemplate = async () => {
    const p = await chosen(pickFile("import", "Import a writing template", ["zip"], await docsDir()));
    if (p) setTemplatePath(p);
  };

  const closeProject = () => leaveProject(store, () => show(null));

  // Save before the window closes.
  useEffect(() => {
    if (!store) return;
    const onUnload = () => void store.flushAll();
    window.addEventListener("beforeunload", onUnload);
    let unlisten: (() => void) | undefined;
    let gone = false;
    if (isTauri) {
      void import("@tauri-apps/api/window").then(({ getCurrentWindow }) =>
        getCurrentWindow()
          .onCloseRequested(async (event) => {
            // A failed save or an unsettled outside edit: don't lose the typing without asking.
            if (!(await store.settle()) && !(await confirmFirst({ title: "Close Many Write without saving?", detail: "Some changes could not be saved and will be lost.", yes: "Close anyway", danger: true }))) event.preventDefault();
          })
          .then((u) => {
            // The effect may have been cleaned up while the listener was being registered.
            if (gone) u();
            else unlisten = u;
          }),
      );
    }
    return () => {
      gone = true;
      window.removeEventListener("beforeunload", onUnload);
      unlisten?.();
    };
  }, [store]);

  const pickTheme = (t: Theme) => {
    setSettings({ theme: t.id });
    if (store) void store.updateMeta({ theme: t.id });
  };

  const saveTheme = async (t: Theme) => {
    const saved = await saveCustomTheme(t);
    setCustom(await loadCustomThemes());
    setBuilding(null);
    pickTheme(saved);
  };

  const deleteTheme = async (t: Theme) => {
    if (!(await confirmFirst({ title: `Delete the theme “${t.name}”?`, detail: "This can’t be undone.", yes: "Delete", danger: true }))) return;
    await deleteCustomTheme(t.id);
    setCustom(await loadCustomThemes());
    if (settings.theme === t.id) pickTheme(BUILT_IN_THEMES[0]);
  };

  if (!ready) return null;

  return (
    <>
      {store ? (
        <Workspace
          key={store.root}
          store={store}
          settings={settings}
          setSettings={setSettings}
          themes={themes}
          theme={theme}
          onPickTheme={pickTheme}
          onBuildTheme={(base) => setBuilding(base)}
          onDeleteTheme={(t) => void deleteTheme(t)}
          onClose={closeProject}
          onNewProject={() => {
            setStartNew(true);
            void closeProject();
          }}
          onOpenFolder={() => void chosen(pickFolder("project", "Open a project folder", store.root.replace(/\/[^/]*$/, ""))).then((r) => { if (r) void openProject(r); })}
          onOpenProject={(r) => void openProject(r)}
          onSavedAs={(r, left) => void openCopy(store, r, left)}
          onImport={() => void importFile()}
          onImportTemplate={() => void importTemplate()}
          onNewWindow={() => void openWindow().catch((e) => store.toast(`Could not open a window: ${(e as Error).message}`, "error"))}
          onOpenInWindow={(r) => void openWindow(r).catch((e) => store.toast(`Could not open a window: ${(e as Error).message}`, "error"))}
          onDonate={() => setDonating(true)}
        />
      ) : (
        <Welcome key={String(startNew)} onOpen={(r) => {
          setStartNew(false);
          void openProject(r);
        }} error={error} startNew={startNew} onOpenDocument={() => void openDocument()} onImport={() => void importFile()} onImportTemplate={() => void importTemplate()} projectsFolder={settings.projectsFolder} onProjectsFolder={(f) => {
          setSettings({ projectsFolder: f });
          void saveSettingNow({ projectsFolder: f }).catch(() => {});
        }} />
      )}
      <FieldPicker />
      {importing && (
        <ImportDialog
          path={importing}
          projectsFolder={settings.projectsFolder}
          onCancel={() => {
            setImporting(null);
            void pickDone();
          }}
          onDone={(root) => {
            setImporting(null);
            void pickDone();
            void openProject(root);
          }}
        />
      )}
      {templatePath && (
        <ImportTemplateDialog
          path={templatePath}
          projectsFolder={settings.projectsFolder}
          onCancel={() => {
            setTemplatePath(null);
            void pickDone();
          }}
          onDone={(root) => {
            setTemplatePath(null);
            void pickDone();
            void openProject(root);
          }}
        />
      )}
      {donating && (
        <DonateDialog
          onClose={() => setDonating(false)}
          onNever={() => {
            setDonating(false);
            setSettings({ donate: { launches: settings.donate?.launches ?? 0, ...settings.donate, never: true } });
          }}
        />
      )}
      {building && (
        <ThemeBuilder
          initial={building}
          themeFolder={themeFolder}
          onSave={(t) => void saveTheme(t)}
          onCancel={() => {
            setBuilding(null);
            applyTheme(theme);
          }}
        />
      )}
    </>
  );
}
