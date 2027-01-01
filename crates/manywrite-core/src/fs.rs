//! Plain-file storage. Every write is atomic (temp file + rename) and checked
//! against the content hash the app last saw, so an edit made outside the app
//! is never silently overwritten.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use std::collections::HashSet;

/// FNV-1a 64-bit, hex encoded. Stable across platforms and versions.
pub fn content_hash(bytes: &[u8]) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{h:016x}")
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadResult {
    pub exists: bool,
    pub content: String,
    pub hash: Option<String>,
}

/// Text from a file's bytes. Files are UTF-8, but a text file from an older
/// program may be UTF-16 or Windows-1252; reading it as UTF-8 would turn its
/// accents and curly quotes into "?" marks that the next save makes permanent.
fn decode(bytes: &[u8]) -> String {
    let utf16 = |rest: &[u8], unit: fn([u8; 2]) -> u16| {
        let units: Vec<u16> = rest.as_chunks::<2>().0.iter().map(|c| unit(*c)).collect();
        String::from_utf16_lossy(&units)
    };
    if let Some(rest) = bytes.strip_prefix(b"\xFF\xFE") {
        return utf16(rest, u16::from_le_bytes);
    }
    if let Some(rest) = bytes.strip_prefix(b"\xFE\xFF") {
        return utf16(rest, u16::from_be_bytes);
    }
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    if let Ok(text) = std::str::from_utf8(bytes) {
        return text.to_owned();
    }
    /// What Windows-1252 has at 0x80 to 0x9F, where Latin-1 has control codes.
    const HIGH: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž',
        '\u{8f}', '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}',
        'ž', 'Ÿ',
    ];
    bytes
        .iter()
        .map(|&b| match b {
            0x80..=0x9F => HIGH[(b - 0x80) as usize],
            _ => b as char,
        })
        .collect()
}

pub fn read(path: &Path) -> Result<ReadResult, String> {
    match fs::read(path) {
        Ok(bytes) => {
            let hash = content_hash(&bytes);
            Ok(ReadResult {
                exists: true,
                content: decode(&bytes),
                hash: Some(hash),
            })
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(ReadResult {
            exists: false,
            content: String::new(),
            hash: None,
        }),
        Err(e) => Err(format!("Could not read {}: {e}", path.display())),
    }
}

pub fn hash_of(path: &Path) -> Option<String> {
    fs::read(path).ok().map(|b| content_hash(&b))
}

/// Error prefix the frontend matches to show the conflict banner.
pub const CONFLICT: &str = "CONFLICT";

/// Write `content` atomically.
///
/// `expected`: the hash the caller believes is on disk (`None` = the caller
/// believes the file does not exist). Unless `force` is set, a mismatch is a
/// conflict and nothing is written.
pub fn write(
    path: &Path,
    content: &[u8],
    expected: Option<&str>,
    force: bool,
) -> Result<String, String> {
    if !force {
        let current = hash_of(path);
        if current.as_deref() != expected {
            return Err(format!(
                "{CONFLICT}: {} changed on disk since it was opened.",
                path.display()
            ));
        }
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Could not create {}: {e}", parent.display()))?;
    }
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
    // Its own name each time, and always a new file: never written through a link left under that name.
    static SEQ: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let n = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let tmp = path.with_file_name(format!(".{name}.{}-{n}.mw-tmp", std::process::id()));
    {
        let _ = fs::remove_file(&tmp);
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)
            .map_err(|e| format!("Could not write {}: {e}", tmp.display()))?;
        f.write_all(content)
            .map_err(|e| format!("Could not write {}: {e}", tmp.display()))?;
        f.sync_all().ok();
    }
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Could not save {}: {e}", path.display())
    })?;
    Ok(content_hash(content))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// Path relative to the walked root, with `/` separators.
    pub path: String,
    pub is_dir: bool,
    /// A symbolic link: it may lead anywhere.
    #[serde(skip)]
    pub is_link: bool,
}

/// List everything under `root`, skipping hidden files and folders.
pub fn walk(root: &Path) -> Result<Vec<Entry>, String> {
    let mut out = Vec::new();
    fn rec(root: &Path, dir: &Path, out: &mut Vec<Entry>) -> std::io::Result<()> {
        let mut entries: Vec<_> = fs::read_dir(dir)?.filter_map(|e| e.ok()).collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let name = e.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let p = e.path();
            let rel = p
                .strip_prefix(root)
                .unwrap_or(&p)
                .to_string_lossy()
                .replace('\\', "/");
            let kind = e.file_type()?;
            let is_dir = kind.is_dir();
            out.push(Entry { path: rel, is_dir, is_link: kind.is_symlink() });
            if is_dir {
                rec(root, &p, out)?;
            }
        }
        Ok(())
    }
    if root.is_dir() {
        rec(root, root, &mut out).map_err(|e| format!("Could not list {}: {e}", root.display()))?;
    }
    Ok(out)
}

pub fn mkdir(path: &Path) -> Result<(), String> {
    fs::create_dir_all(path).map_err(|e| format!("Could not create {}: {e}", path.display()))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFileInput {
    pub path: String,
    pub content: String,
}

/// What already has the name `path` would get, also when only the capitals differ: Mac and
/// Windows treat those as one file, so a project made on Linux must not rely on them.
pub fn taken(path: &Path) -> Option<String> {
    let name = path.file_name()?.to_string_lossy().to_lowercase();
    if let Some(found) = fs::read_dir(path.parent()?)
        .ok()?
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .find(|n| n.to_lowercase() == name)
    {
        return Some(found);
    }
    // Accents can be stored in two ways; the disk itself knows both.
    path.exists().then(|| path.file_name().unwrap_or_default().to_string_lossy().into_owned())
}

/// Create a new project folder without ever replacing an existing path.
pub fn create_project(
    root: &Path,
    directories: &[String],
    files: &[ProjectFileInput],
) -> Result<(), String> {
    let safe_parts = |rel: &str| -> Result<Vec<String>, String> {
        let parts: Vec<_> = rel.split('/').map(str::to_owned).collect();
        if rel.is_empty()
            || rel.starts_with('/')
            || rel.contains('\\')
            || parts.iter().any(|part| {
                part.is_empty()
                    || part == "."
                    || part == ".."
                    || part.contains(':')
                    || part.contains('\0')
            })
        {
            return Err(format!("Invalid project path: {rel}"));
        }
        Ok(parts)
    };
    let mut names = HashSet::new();
    for dir in directories {
        safe_parts(dir)?;
        if !names.insert(dir.to_lowercase()) {
            return Err(format!("Duplicate project path: {dir}"));
        }
    }
    for file in files {
        let parts = safe_parts(&file.path)?;
        if !matches!(
            parts
                .last()
                .unwrap()
                .rsplit('.')
                .next()
                .unwrap_or("")
                .to_lowercase()
                .as_str(),
            "md" | "json"
        ) {
            return Err(format!("Unsupported project file: {}", file.path));
        }
        if !names.insert(file.path.to_lowercase()) {
            return Err(format!("Duplicate project path: {}", file.path));
        }
    }
    if let Some(name) = taken(root) {
        return Err(format!("Could not create new project folder: there is already a “{name}” here. Choose another name."));
    }
    fs::create_dir(root).map_err(|e| {
        format!(
            "Could not create new project folder {}: {e}",
            root.display()
        )
    })?;
    let result = (|| {
        for dir in directories {
            fs::create_dir_all(root.join(dir))
                .map_err(|e| format!("Could not create {dir}: {e}"))?;
        }
        for file in files {
            let path = root.join(&file.path);
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Could not create {}: {e}", parent.display()))?;
            }
            use std::io::Write;
            let mut out = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&path)
                .map_err(|e| format!("Could not write {}: {e}", path.display()))?;
            out.write_all(file.content.as_bytes())
                .map_err(|e| format!("Could not write {}: {e}", path.display()))?;
        }
        Ok(())
    })();
    if let Err(error) = result {
        return match fs::remove_dir_all(root) {
            Ok(()) => Err(error),
            Err(cleanup) => Err(format!(
                "{error}. The incomplete folder {} could not be removed: {cleanup}",
                root.display()
            )),
        };
    }
    Ok(())
}

/// What a copy of a project leaves behind: deleted things and old exports.
const NOT_COPIED: [&str; 2] = [".trash", "exports"];

/// Copy a whole project folder to a new one, with `project` as its project.json. Never
/// replaces or adds to an existing folder; a copy that fails partway is removed again. The
/// project itself is only read. `allowed` says whether a link may be followed; the number of
/// things left out because of it is returned.
pub fn copy_project(from: &Path, to: &Path, project: &str, allowed: &dyn Fn(&Path) -> bool) -> Result<usize, String> {
    if let Some(name) = taken(to) {
        return Err(format!("There is already a “{name}” here. Choose another name."));
    }
    let real = |p: &Path| p.canonicalize().map_err(|e| format!("Could not open {}: {e}", p.display()));
    let source = real(from)?;
    if real(to.parent().ok_or("Choose a folder to save in.")?)?.starts_with(&source) {
        return Err("The copy can’t be inside the project itself. Choose another folder.".into());
    }
    fs::create_dir(to).map_err(|e| format!("Could not create {}: {e}", to.display()))?;
    let mut left = 0;
    let result = copy_dir(&source, to, true, &mut vec![source.clone()], allowed, &mut left).and_then(|()| {
        // Last, so an unfinished copy is never taken for a project.
        write(&to.join("project.json"), project.as_bytes(), None, false).map(|_| ())
    });
    if let Err(error) = result {
        return Err(match fs::remove_dir_all(to) {
            Ok(()) => format!("{error}. Nothing was copied."),
            Err(e) => format!("{error}. The unfinished copy {} could not be removed: {e}", to.display()),
        });
    }
    Ok(left)
}

fn copy_dir(from: &Path, to: &Path, top: bool, inside: &mut Vec<PathBuf>, allowed: &dyn Fn(&Path) -> bool, left: &mut usize) -> Result<(), String> {
    let list = |e: std::io::Error| format!("Could not read {}: {e}", from.display());
    for entry in fs::read_dir(from).map_err(list)? {
        let entry = entry.map_err(list)?;
        let name = entry.file_name();
        if top && (name == "project.json" || NOT_COPIED.iter().any(|n| name == *n)) {
            continue;
        }
        let (path, dest) = (entry.path(), to.join(&name));
        let failed = |e: std::io::Error| format!("Could not copy {}: {e}", path.display());
        let mut kind = entry.file_type().map_err(failed)?;
        if kind.is_symlink() {
            // A link is copied as what it leads to, if the writer approved that and it is there.
            match fs::metadata(&path) {
                Ok(m) if allowed(&path) => kind = m.file_type(),
                _ => {
                    *left += 1;
                    continue;
                }
            }
        }
        if kind.is_dir() {
            let real = path.canonicalize().map_err(failed)?;
            if inside.contains(&real) {
                *left += 1; // a link back to a folder it is in
                continue;
            }
            fs::create_dir(&dest).map_err(failed)?;
            inside.push(real);
            copy_dir(&path, &dest, false, inside, allowed, left)?;
            inside.pop();
        } else if kind.is_file() {
            fs::copy(&path, &dest).map_err(failed)?;
        } else {
            return Err(format!("Could not copy {}: it is not an ordinary file", path.display()));
        }
    }
    Ok(())
}

/// Rename or move. Refuses to replace something that already exists.
pub fn rename(from: &Path, to: &Path) -> Result<(), String> {
    if from == to {
        return Ok(());
    }
    // Case-only renames on case-insensitive file systems: `to` "exists" but is `from`.
    let same_file = to.exists()
        && fs::canonicalize(from).ok().is_some()
        && fs::canonicalize(from).ok() == fs::canonicalize(to).ok();
    if to.exists() && !same_file {
        return Err(format!("{} already exists.", to.display()));
    }
    if let Some(parent) = to.parent() {
        mkdir(parent)?;
    }
    if same_file {
        let tmp = to.with_file_name(format!(".mw-rename-{}", std::process::id()));
        fs::rename(from, &tmp).and_then(|_| fs::rename(&tmp, to))
    } else {
        fs::rename(from, to)
    }
    .map_err(|e| format!("Could not move {} to {}: {e}", from.display(), to.display()))
}

/// Move a file or a whole folder to `to`, even onto another drive.
///
/// If `to` is a folder that already exists, the contents of `from` are moved
/// into it, provided none of their names are already taken there (nothing is
/// ever overwritten), and the emptied `from` folder is removed. Returns the
/// number of top-level entries moved.
pub fn move_path(from: &Path, to: &Path) -> Result<usize, String> {
    if !from.exists() {
        return Err(format!("{} does not exist.", from.display()));
    }
    let canon_from =
        fs::canonicalize(from).map_err(|e| format!("Could not read {}: {e}", from.display()))?;
    // The nearest existing ancestor of `to`, so a folder inside `from` is caught even if not created yet.
    let mut probe = to.to_path_buf();
    let canon_to = loop {
        if let Ok(c) = fs::canonicalize(&probe) {
            let rest = to.strip_prefix(&probe).unwrap_or(Path::new(""));
            break c.join(rest);
        }
        if !probe.pop() {
            break to.to_path_buf();
        }
    };
    if canon_to == canon_from {
        return Ok(0);
    }
    if canon_from.is_dir() && canon_to.starts_with(&canon_from) {
        return Err(format!("{} cannot be moved into itself.", from.display()));
    }
    if from.is_dir() && to.is_dir() {
        let children: Vec<PathBuf> = fs::read_dir(from)
            .map_err(|e| format!("Could not list {}: {e}", from.display()))?
            .filter_map(|e| e.ok().map(|e| e.path()))
            .collect();
        // Folder settings the system leaves everywhere (Finder, Explorer) are not worth a clash: the destination's own are kept.
        let junk = |n: &std::ffi::OsStr| {
            matches!(n.to_str(), Some(".DS_Store" | "Thumbs.db" | "desktop.ini"))
        };
        let taken: Vec<String> = children
            .iter()
            .filter_map(|c| c.file_name())
            .filter(|n| !junk(n) && to.join(n).exists())
            .map(|n| n.to_string_lossy().into_owned())
            .collect();
        if !taken.is_empty() {
            return Err(format!(
                "{} already has {}. Nothing was moved.",
                to.display(),
                taken.join(", ")
            ));
        }
        let mut moved: Vec<String> = Vec::new();
        for c in &children {
            let name = c.file_name().unwrap_or_default();
            let dest = to.join(name);
            if junk(name) && dest.exists() {
                let _ = fs::remove_file(c);
                continue;
            }
            if let Err(e) = move_one(c, &dest) {
                return Err(if moved.is_empty() {
                    e
                } else {
                    format!("{e}. Already moved: {}.", moved.join(", "))
                });
            }
            moved.push(name.to_string_lossy().into_owned());
        }
        let _ = fs::remove_dir(from);
        return Ok(moved.len());
    }
    if to.exists() {
        return Err(format!("{} already exists.", to.display()));
    }
    move_one(from, to)?;
    Ok(1)
}

/// Rename, or copy then delete when the rename crosses drives.
fn move_one(from: &Path, to: &Path) -> Result<(), String> {
    if let Some(parent) = to.parent() {
        mkdir(parent)?;
    }
    if fs::rename(from, to).is_ok() {
        return Ok(());
    }
    fn copy_all(from: &Path, to: &Path) -> std::io::Result<()> {
        let kind = fs::symlink_metadata(from)?.file_type();
        if kind.is_symlink() {
            // The link itself, never a copy of what it leads to.
            let target = fs::read_link(from)?;
            #[cfg(unix)]
            return std::os::unix::fs::symlink(target, to);
            #[cfg(windows)]
            return if from.is_dir() {
                std::os::windows::fs::symlink_dir(target, to)
            } else {
                std::os::windows::fs::symlink_file(target, to)
            };
        }
        if kind.is_dir() {
            fs::create_dir_all(to)?;
            for e in fs::read_dir(from)? {
                let e = e?;
                copy_all(&e.path(), &to.join(e.file_name()))?;
            }
            Ok(())
        } else {
            fs::copy(from, to).map(|_| ())
        }
    }
    if let Err(e) = copy_all(from, to) {
        // Leave the original untouched and clear away the partial copy.
        let _ = if to.is_dir() {
            fs::remove_dir_all(to)
        } else {
            fs::remove_file(to)
        };
        return Err(format!(
            "Could not move {} to {}: {e}",
            from.display(),
            to.display()
        ));
    }
    if from.is_dir() {
        fs::remove_dir_all(from)
    } else {
        fs::remove_file(from)
    }
    .map_err(|e| {
        format!(
            "Copied {} to {}, but could not remove the original: {e}",
            from.display(),
            to.display()
        )
    })
}

/// Move a file or folder into `<project>/.trash/` instead of deleting it.
pub fn trash(path: &Path, project_root: &Path) -> Result<PathBuf, String> {
    let trash = project_root.join(".trash");
    mkdir(&trash)?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    // Two items with one name can be deleted in the same second.
    let mut dest = trash.join(format!("{stamp}-{name}"));
    let mut n = 2;
    while dest.exists() {
        dest = trash.join(format!("{stamp}-{n}-{name}"));
        n += 1;
    }
    rename(path, &dest)?;
    Ok(dest)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("mw-move-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn project_to_copy(name: &str) -> (PathBuf, PathBuf) {
        let dir = std::env::temp_dir().join(format!("mw-copy-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let from = dir.join("Play");
        for (path, text) in [("project.json", "{\"id\":\"old\"}"), ("manuscript/01-act/01-scene.md", "Words"), ("notes/scene.md", "Note"), ("assets/a.png", "PNG"), ("assets/exports/kept.png", "PNG"), (".trash/gone.md", "Gone"), ("exports/Play.pdf", "PDF")] {
            fs::create_dir_all(from.join(path).parent().unwrap()).unwrap();
            fs::write(from.join(path), text).unwrap();
        }
        fs::create_dir_all(from.join("research")).unwrap();
        (dir, from)
    }

    fn all_files(root: &Path) -> Vec<(String, Vec<u8>)> {
        let mut out = Vec::new();
        for e in fs::read_dir(root).unwrap().flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if e.path().is_dir() {
                out.push((format!("{name}/"), Vec::new()));
                out.extend(all_files(&e.path()).into_iter().map(|(n, d)| (format!("{name}/{n}"), d)));
            } else if e.path().is_file() {
                out.push((name, fs::read(e.path()).unwrap()));
            }
        }
        out.sort();
        out
    }

    #[test]
    fn copies_a_whole_project_and_leaves_it_alone() {
        let (dir, from) = project_to_copy("whole");
        let before = all_files(&from);
        let to = dir.join("Play 2");
        assert_eq!(copy_project(&from, &to, "{\"id\":\"new\"}", &|_| false).unwrap(), 0);
        assert_eq!(all_files(&from), before);
        let copy = all_files(&to);
        let get = |n: &str| copy.iter().find(|(name, _)| name == n).map(|(_, d)| String::from_utf8_lossy(d).into_owned());
        assert_eq!(get("project.json").as_deref(), Some("{\"id\":\"new\"}"));
        for (n, d) in &before {
            let left_out = n.starts_with(".trash") || n.starts_with("exports") || n == "project.json";
            assert_eq!(copy.iter().any(|(m, e)| m == n && e == d), !left_out, "{n}");
        }
        fs::write(to.join("manuscript/01-act/01-scene.md"), "Changed").unwrap();
        assert_eq!(all_files(&from), before);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_copy_never_goes_over_or_into_something() {
        let (dir, from) = project_to_copy("taken");
        fs::create_dir_all(dir.join("Other")).unwrap();
        fs::write(dir.join("Other/mine.md"), "Mine").unwrap();
        for name in ["Other", "OTHER", "Play"] {
            assert!(copy_project(&from, &dir.join(name), "{}", &|_| true).unwrap_err().contains("Choose another name"), "{name}");
        }
        assert_eq!(all_files(&dir.join("Other")), vec![("mine.md".to_string(), b"Mine".to_vec())]);
        assert!(copy_project(&from, &from.join("research/Copy"), "{}", &|_| true).unwrap_err().contains("inside the project"));
        assert!(!from.join("research/Copy").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_copy_that_fails_is_removed_and_links_are_checked() {
        use std::os::unix::{fs::symlink, net::UnixListener};
        let (dir, from) = project_to_copy("fails");
        fs::write(dir.join("outside.txt"), "Secret").unwrap();
        symlink(dir.join("outside.txt"), from.join("research/link.txt")).unwrap();
        symlink(&from, from.join("research/loop")).unwrap();
        // Not approved: left out. Approved: its contents are copied. A loop never is.
        assert_eq!(copy_project(&from, &dir.join("No"), "{}", &|_| false).unwrap(), 2);
        assert!(!dir.join("No/research/link.txt").exists());
        assert_eq!(copy_project(&from, &dir.join("Yes"), "{}", &|_| true).unwrap(), 1);
        assert!(!dir.join("Yes/research/link.txt").is_symlink());
        assert_eq!(fs::read_to_string(dir.join("Yes/research/link.txt")).unwrap(), "Secret");
        let _socket = UnixListener::bind(from.join("zz.sock")).unwrap();
        let error = copy_project(&from, &dir.join("Half"), "{}", &|_| true).unwrap_err();
        assert!(error.contains("zz.sock") && error.contains("Nothing was copied"), "{error}");
        assert!(!dir.join("Half").exists() && from.join("manuscript/01-act/01-scene.md").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn moves_a_whole_folder_to_a_new_place() {
        let d = tmp("whole");
        let from = d.join("Many Write");
        fs::create_dir_all(from.join("My Play/manuscript")).unwrap();
        fs::write(from.join("My Play/project.json"), "{}").unwrap();
        let to = d.join("Elsewhere/Many Write");
        assert_eq!(move_path(&from, &to).unwrap(), 1);
        assert!(!from.exists());
        assert_eq!(
            fs::read_to_string(to.join("My Play/project.json")).unwrap(),
            "{}"
        );
    }

    #[test]
    fn creates_a_project_only_when_the_destination_does_not_exist() {
        let d = tmp("create-project");
        let root = d.join("Novel");
        create_project(
            &root,
            &["manuscript".into()],
            &[ProjectFileInput { path: "project.json".into(), content: "original".into() }],
        )
        .unwrap();
        assert_eq!(fs::read_to_string(root.join("project.json")).unwrap(), "original");
        let error = create_project(
            &root,
            &[],
            &[ProjectFileInput { path: "project.json".into(), content: "replacement".into() }],
        )
        .unwrap_err();
        assert!(error.contains("Could not create new project folder"));
        assert_eq!(fs::read_to_string(root.join("project.json")).unwrap(), "original");
    }

    #[test]
    fn a_name_that_differs_only_in_capitals_is_taken() {
        let d = tmp("taken");
        fs::create_dir_all(d.join("Night Garden")).unwrap();
        fs::write(d.join("Night Garden/note.md"), "keep").unwrap();
        assert_eq!(taken(&d.join("night garden")).as_deref(), Some("Night Garden"));
        assert_eq!(taken(&d.join("Night Gardens")), None);
        assert_eq!(taken(&d.join("No such folder/Night Garden")), None);
        let error = create_project(&d.join("NIGHT GARDEN"), &[], &[]).unwrap_err();
        assert!(error.contains("already a “Night Garden”"), "{error}");
        assert_eq!(fs::read_to_string(d.join("Night Garden/note.md")).unwrap(), "keep");
        assert_eq!(fs::read_dir(&d).unwrap().count(), 1);
    }

    #[test]
    fn merges_into_an_existing_folder_without_overwriting() {
        let d = tmp("merge");
        let from = d.join("old");
        let to = d.join("new");
        fs::create_dir_all(from.join("A")).unwrap();
        fs::create_dir_all(from.join("B")).unwrap();
        fs::create_dir_all(to.join("C")).unwrap();
        assert_eq!(move_path(&from, &to).unwrap(), 2);
        assert!(to.join("A").is_dir() && to.join("B").is_dir() && to.join("C").is_dir());
        assert!(!from.exists());

        // A clash moves nothing at all.
        fs::create_dir_all(from.join("A")).unwrap();
        fs::create_dir_all(from.join("D")).unwrap();
        let err = move_path(&from, &to).unwrap_err();
        assert!(err.contains("already has A"), "{err}");
        assert!(from.join("A").is_dir() && from.join("D").is_dir() && !to.join("D").exists());
    }

    #[test]
    fn finder_and_explorer_files_do_not_block_a_merge() {
        let d = tmp("junk");
        let (from, to) = (d.join("old"), d.join("new"));
        fs::create_dir_all(from.join("Play")).unwrap();
        fs::create_dir_all(&to).unwrap();
        for f in [".DS_Store", "Thumbs.db", "desktop.ini"] {
            fs::write(from.join(f), "old").unwrap();
            fs::write(to.join(f), "new").unwrap();
        }
        assert_eq!(move_path(&from, &to).unwrap(), 1);
        assert!(to.join("Play").is_dir() && !from.exists());
        assert_eq!(fs::read_to_string(to.join(".DS_Store")).unwrap(), "new");
    }

    #[test]
    fn refuses_to_move_a_folder_into_itself() {
        let d = tmp("self");
        let from = d.join("p");
        fs::create_dir_all(&from).unwrap();
        assert!(move_path(&from, &from.join("inner")).is_err());
        assert_eq!(move_path(&from, &from).unwrap(), 0);
        assert!(from.is_dir());
    }

    #[test]
    fn copy_fallback_moves_nested_files() {
        let d = tmp("copy");
        let from = d.join("src");
        fs::create_dir_all(from.join("a/b")).unwrap();
        fs::write(from.join("a/b/c.md"), "hi").unwrap();
        let to = d.join("dst");
        move_one(&from, &to).unwrap();
        assert_eq!(fs::read_to_string(to.join("a/b/c.md")).unwrap(), "hi");
    }

    #[test]
    fn two_items_with_one_name_can_go_to_the_trash_together() {
        let d = tmp("trash-twice");
        let mut kept = Vec::new();
        for text in ["one", "two", "three"] {
            fs::write(d.join("01-scene.md"), text).unwrap();
            kept.push(trash(&d.join("01-scene.md"), &d).unwrap());
        }
        let texts: Vec<_> = kept.iter().map(|p| fs::read_to_string(p).unwrap()).collect();
        assert_eq!(texts, ["one", "two", "three"]);
    }

    #[test]
    fn reads_text_files_from_older_programs() {
        let d = tmp("encodings");
        let cases: [(&str, &[u8], &str); 6] = [
            ("utf8", "caf\u{e9} \u{1f600}".as_bytes(), "caf\u{e9} \u{1f600}"),
            ("bom", b"\xEF\xBB\xBF# Hi", "# Hi"),
            ("windows", b"caf\xE9 \x93hi\x94 \x97 \x80", "caf\u{e9} \u{201c}hi\u{201d} \u{2014} \u{20ac}"),
            ("utf16le", b"\xFF\xFEh\0\xE9\0", "h\u{e9}"),
            ("utf16be", b"\xFE\xFF\0h\0\xE9", "h\u{e9}"),
            ("empty", b"", ""),
        ];
        for (name, bytes, text) in cases {
            fs::write(d.join(name), bytes).unwrap();
            let r = read(&d.join(name)).unwrap();
            assert_eq!(r.content, text, "{name}");
            // The hash is of the file itself, so saving still notices outside edits.
            assert_eq!(r.hash, hash_of(&d.join(name)), "{name}");
        }
    }
}
