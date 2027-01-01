//! Which files Many Write may touch: only what the writer chose.
//!
//! Every path the web side sends is checked here. Folders and documents are
//! approved by the host (the desktop app's system dialogs, or the dev server's
//! start-up setting), never by the web side: no command of [`crate::Core::call`]
//! can add an approval. Approvals are kept in the settings folder, in a file the
//! web side can neither read nor write.
//!
//! Paths are compared after `..` and symbolic links are resolved, including for
//! files that do not exist yet, so neither can lead out of an approved folder.

use std::ffi::OsString;
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The approvals, in the settings folder.
const FILE: &str = "approved.json";

/// What the web side can ask a system dialog for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Pick {
    /// A project folder to open. Remembered.
    Project,
    /// The folder new projects go in. Remembered, with everything in it.
    ProjectsFolder,
    /// A single document to open and edit. Remembered.
    Document,
    /// A folder to create one new project in. Only the project is remembered.
    SaveIn,
    /// A folder to move one project or document into. Only its new place is remembered.
    MoveTo,
    /// A file to read, until the import is over.
    Import,
    /// A picture to read once.
    Picture,
    /// A file to write once.
    Export,
    /// A folder to write several exports in, until they are done.
    ExportFolder,
}

/// What the web side wants to do with a path that no dialog gave it (typed, or from a list).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Ask {
    /// Open this project folder or document.
    Open,
    /// Create a project in this (new) folder.
    Create,
    /// Use this as the folder new projects go in.
    ProjectsFolder,
}

/// Approvals that are kept between launches. Resolved paths.
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Approved {
    /// Everything inside is allowed. Several at once: projects, the projects folder, later a shared workspace.
    folders: Vec<PathBuf>,
    /// Single documents, with the `assets` folder beside them for their pictures.
    documents: Vec<PathBuf>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Grant {
    window: String,
    pick: Pick,
    path: PathBuf,
}

#[derive(Default)]
struct State {
    approved: Approved,
    /// For one action. In one window, a new choice replaces the last of its kind.
    grants: Vec<Grant>,
}

pub struct Access {
    config_dir: PathBuf,
    /// The same folder, resolved, to compare with.
    config_real: PathBuf,
    home: Option<PathBuf>,
    /// Where projects go until the writer chooses a folder (Documents/Many Write).
    default_folder: Option<PathBuf>,
    state: Mutex<State>,
}

/// `path` with `..` and symbolic links resolved. The part that does not exist yet
/// is added as written, and may hold only plain names.
pub fn resolve(path: &Path) -> Result<PathBuf, String> {
    let refuse = || format!("{} is not a path Many Write can use.", path.display());
    if !path.is_absolute() {
        return Err(refuse());
    }
    let mut probe = path.to_path_buf();
    let mut rest: Vec<OsString> = Vec::new();
    loop {
        if let Ok(real) = probe.canonicalize() {
            return Ok(rest.iter().rev().fold(real, |p, name| p.join(name)));
        }
        // A link that leads nowhere: what it would create could be anywhere.
        if probe.symlink_metadata().is_ok_and(|m| m.file_type().is_symlink()) {
            return Err(refuse());
        }
        match probe.components().next_back() {
            Some(Component::Normal(name)) => rest.push(name.to_owned()),
            _ => return Err(refuse()),
        }
        if !probe.pop() {
            return Err(refuse());
        }
    }
}

/// Like [`resolve`], but for the item itself when it is a link (to move or delete the link, not its target).
fn resolve_item(path: &Path) -> Result<PathBuf, String> {
    match (path.parent(), path.components().next_back()) {
        (Some(parent), Some(Component::Normal(name))) => Ok(resolve(parent)?.join(name)),
        _ => Err(format!("{} is not a path Many Write can use.", path.display())),
    }
}

impl Access {
    pub fn new(config_dir: &Path) -> Self {
        let home = std::env::var_os("HOME")
            .or_else(|| std::env::var_os("USERPROFILE"))
            .map(PathBuf::from)
            .filter(|h| h.is_absolute());
        Self::with_home(config_dir, home)
    }

    pub fn with_home(config_dir: &Path, home: Option<PathBuf>) -> Self {
        let config_dir = std::path::absolute(config_dir).unwrap_or_else(|_| config_dir.to_path_buf());
        let config_real = resolve(&config_dir).unwrap_or_else(|_| config_dir.clone());
        let default_folder = home.as_ref().and_then(|h| {
            let docs = h.join("Documents");
            resolve(&if docs.is_dir() { docs } else { h.clone() }.join("Many Write")).ok()
        });
        let home = home.map(|h| resolve(&h).unwrap_or(h));
        let access = Self { config_dir, config_real, home, default_folder, state: Mutex::default() };
        access.load();
        access
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Read the approvals. On the first launch of a version that has them, approve the
    /// projects already in use (the projects folder and the recent list), so they still open.
    fn load(&self) {
        let file = self.config_dir.join(FILE);
        if file.exists() {
            // A damaged file approves nothing: each project is then asked about when it is opened.
            let approved = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok());
            self.state().approved = approved.unwrap_or_default();
            return;
        }
        let json = |name: &str| -> Value {
            std::fs::read(self.config_dir.join(name))
                .ok()
                .and_then(|b| serde_json::from_slice(&b).ok())
                .unwrap_or(Value::Null)
        };
        let mut state = self.state();
        // Anything as broad as the home folder is left out, to be asked about when it is opened.
        let usable = |v: &Value| v.as_str().and_then(|p| resolve(Path::new(p)).ok()).filter(|p| !self.is_broad(p));
        state.approved.folders.extend(usable(&json("settings.json")["projectsFolder"]));
        for entry in json("recent.json").as_array().into_iter().flatten() {
            let Some(path) = usable(&entry["root"]) else { continue };
            let single = entry["single"].as_bool().unwrap_or(false);
            let list = if single { &mut state.approved.documents } else { &mut state.approved.folders };
            if !list.contains(&path) {
                list.push(path);
            }
        }
        // If this cannot be saved, the same is done at the next launch.
        let _ = self.save(&state);
    }

    fn save(&self, state: &State) -> Result<(), String> {
        let json = serde_json::to_vec_pretty(&state.approved).map_err(|e| e.to_string())?;
        crate::fs::write(&self.config_dir.join(FILE), &json, None, true).map(|_| ())
    }

    /// A whole drive, the home folder, or a folder that holds it.
    fn is_broad(&self, path: &Path) -> bool {
        path.parent().is_none() || self.home.as_ref().is_some_and(|h| h.starts_with(path))
    }

    fn remember(&self, path: PathBuf, document: bool) -> Result<(), String> {
        let mut state = self.state();
        let list = if document { &mut state.approved.documents } else { &mut state.approved.folders };
        if list.contains(&path) {
            return Ok(());
        }
        list.push(path);
        self.save(&state)
    }

    // ------------------------------------------- called by the host only

    /// The writer chose `path` in a system dialog, for `pick`.
    pub fn picked(&self, window: &str, pick: Pick, path: &Path) -> Result<(), String> {
        let path = resolve(path)?;
        match pick {
            Pick::Project | Pick::ProjectsFolder => self.remember(path, false),
            Pick::Document => self.remember(path, true),
            _ => {
                let mut state = self.state();
                state.grants.retain(|g| g.window != window || g.pick != pick);
                state.grants.push(Grant { window: window.to_string(), pick, path });
                Ok(())
            }
        }
    }

    /// The (resolved) path to ask the writer about before `path` is used for `ask`.
    /// None: nothing to ask, and whatever needs remembering has been.
    pub fn must_ask(&self, ask: Ask, path: &Path) -> Result<Option<PathBuf>, String> {
        let real = resolve(path)?;
        if self.approved(&real) {
            return Ok(None);
        }
        // A folder chosen for one new project allows that project, not what is already there.
        if ask == Ask::Create && is_free(&real) {
            let parent = real.parent().map(Path::to_path_buf);
            let chosen = self.state().grants.iter().any(|g| g.pick == Pick::SaveIn && Some(&g.path) == parent.as_ref());
            if chosen {
                self.remember(real, false)?;
                return Ok(None);
            }
        }
        Ok(Some(real))
    }

    /// The writer said yes to the question [`Access::must_ask`] called for.
    pub fn allow(&self, ask: Ask, path: &Path) -> Result<(), String> {
        let path = resolve(path)?;
        let document = ask == Ask::Open && path.is_file();
        self.remember(path, document)
    }

    /// The import or export a window was given a path for is over.
    pub fn done(&self, window: &str) {
        self.state().grants.retain(|g| g.window != window);
    }

    // --------------------------------------------------- checks

    fn in_config(&self, real: &Path) -> bool {
        real.starts_with(&self.config_real)
    }

    /// Is this (resolved) path in an approved folder, or an approved document?
    fn approved(&self, real: &Path) -> bool {
        if self.in_config(real) {
            return false; // only through the config commands, whatever folder it is in
        }
        let state = self.state();
        state.approved.folders.iter().chain(&self.default_folder).any(|f| real.starts_with(f))
            || state.approved.documents.iter().any(|d| real == d || d.parent().is_some_and(|dir| real.starts_with(dir.join("assets"))))
    }

    fn refused(path: &Path) -> String {
        format!("Many Write does not have your permission to use {}. Open it from the start screen, or choose it in a dialog.", path.display())
    }

    fn granted(&self, real: &Path, allows: impl Fn(&Grant, &Path) -> bool) -> bool {
        !self.in_config(real) && self.state().grants.iter().any(|g| allows(g, real))
    }

    /// May `path` be read?
    pub fn read(&self, path: &Path) -> Result<(), String> {
        let real = resolve(path)?;
        let chosen = |g: &Grant, p: &Path| matches!(g.pick, Pick::Import | Pick::Picture) && g.path == p;
        if self.approved(&real) || self.granted(&real, chosen) {
            return Ok(());
        }
        Err(Self::refused(path))
    }

    /// May `path` be made or changed?
    pub fn write(&self, path: &Path) -> Result<(), String> {
        let real = resolve(path)?;
        if self.approved(&real) {
            return Ok(());
        }
        Err(Self::refused(path))
    }

    /// May an export be written to `path`?
    pub fn export(&self, path: &Path) -> Result<(), String> {
        let real = resolve(path)?;
        let chosen = |g: &Grant, p: &Path| match g.pick {
            Pick::Export => g.path == p,
            Pick::ExportFolder => p.parent() == Some(&g.path),
            _ => false,
        };
        if self.approved(&real) || self.granted(&real, chosen) {
            return Ok(());
        }
        Err(Self::refused(path))
    }

    /// May the web side know whether `path` exists? Also where something is about to be moved.
    pub fn look(&self, path: &Path) -> Result<(), String> {
        let real = resolve(path)?;
        let chosen = |g: &Grant, p: &Path| matches!(g.pick, Pick::MoveTo | Pick::SaveIn) && p.parent() == Some(&g.path);
        if self.approved(&real) || self.granted(&real, chosen) {
            return Ok(());
        }
        Err(Self::refused(path))
    }

    /// May the item at `path` be moved, renamed or deleted? A link is the link itself, not what it leads to.
    pub fn take(&self, path: &Path) -> Result<(), String> {
        let item = resolve_item(path)?;
        // A project opened through a link to its folder can still be moved.
        let a_project = || resolve(path).is_ok_and(|real| self.state().approved.folders.contains(&real));
        // Never the settings folder, nor a folder that holds it.
        if !self.in_config(&item) && !self.config_real.starts_with(&item) && (self.approved(&item) || a_project()) {
            return Ok(());
        }
        Err(Self::refused(path))
    }

    /// May something be moved to `path`?
    pub fn put(&self, path: &Path) -> Result<(), String> {
        let real = resolve(path)?;
        let chosen = |g: &Grant, p: &Path| g.pick == Pick::MoveTo && p.parent() == Some(&g.path);
        if self.approved(&real) || self.granted(&real, chosen) {
            return Ok(());
        }
        Err(Self::refused(path))
    }

    /// `path` was read or written: a choice made for one use is now used up.
    pub fn used(&self, path: &Path) {
        if let Ok(real) = resolve(path) {
            self.state().grants.retain(|g| !(matches!(g.pick, Pick::Picture | Pick::Export) && g.path == real));
        }
    }

    /// `from` (resolved before the move) is now at `to`: approvals follow it.
    pub fn moved(&self, from: &Path, to: &Path) -> Result<(), String> {
        let to = resolve(to)?;
        let covered = self.approved(&to);
        let mut state = self.state();
        state.grants.retain(|g| g.pick != Pick::MoveTo);
        let follow = |list: &mut Vec<PathBuf>| {
            let mut any = false;
            for p in list.iter_mut() {
                // Only what really left: a move that stopped partway leaves the rest where it was.
                let Ok(rest) = p.strip_prefix(from) else { continue };
                let next = if rest.as_os_str().is_empty() { to.clone() } else { to.join(rest) };
                if !p.exists() && next.exists() {
                    *p = next;
                    any = true;
                }
            }
            let mut seen = std::collections::HashSet::new();
            list.retain(|p| seen.insert(p.clone()));
            any
        };
        let folders = follow(&mut state.approved.folders);
        let documents = follow(&mut state.approved.documents);
        let arrived = to.exists() && !from.exists();
        let listed = state.approved.folders.contains(&to) || state.approved.documents.contains(&to);
        // Out of an approved folder, to a place of its own.
        if arrived && !covered && !listed {
            if to.is_file() {
                state.approved.documents.push(to);
            } else {
                state.approved.folders.push(to);
            }
        } else if !folders && !documents {
            return Ok(());
        }
        self.save(&state)
    }

    /// A file in the settings folder that the web side may use: the settings, the recent
    /// list and themes. Not the approvals, and nothing a link leads to elsewhere.
    pub fn config_path(&self, name: &str) -> Result<PathBuf, String> {
        let invalid = || "Invalid config path".to_string();
        let plain = !name.contains(['\\', ':', '\0'])
            && name.split('/').all(|part| !part.is_empty() && !part.ends_with(['.', ' ']));
        let known = matches!(name, "settings.json" | "recent.json" | "themes") || name.starts_with("themes/");
        if !plain || !known {
            return Err(invalid());
        }
        let path = self.config_dir.join(name);
        if !resolve(&path)?.starts_with(&self.config_real) {
            return Err(invalid());
        }
        Ok(path)
    }
}

/// Nothing there yet, or an empty folder.
fn is_free(path: &Path) -> bool {
    !path.exists() || std::fs::read_dir(path).is_ok_and(|mut entries| entries.next().is_none())
}

/// The path `from` had before a move, for [`Access::moved`].
pub fn before_move(from: &Path) -> Result<PathBuf, String> {
    resolve_item(from)
}
