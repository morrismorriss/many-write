//! One JSON command surface shared by the desktop app (Tauri) and the browser
//! dev server, so both run exactly the same code.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::Deserialize;
use serde_json::{json, Value};

use crate::access::{before_move, Access};
use crate::engine::{ElementSpan, Engine, PageSpan};
use crate::{export, fs, import, zotero};

pub struct Core {
    preview: Mutex<Engine>,
    export: Mutex<Engine>,
    config_dir: PathBuf,
    access: Arc<Access>,
}

fn read_bytes(path: &Path) -> Result<Vec<u8>, String> {
    std::fs::read(path).map_err(|e| format!("Could not read {}: {e}", path.display()))
}

fn arg<T: for<'de> Deserialize<'de>>(args: &Value, key: &str) -> Result<T, String> {
    serde_json::from_value(args.get(key).cloned().unwrap_or(Value::Null))
        .map_err(|e| format!("Bad argument `{key}`: {e}"))
}

fn path_arg(args: &Value, key: &str) -> Result<PathBuf, String> {
    let p: String = arg(args, key)?;
    if p.is_empty() {
        return Err(format!("Missing path `{key}`"));
    }
    Ok(PathBuf::from(p))
}

impl Core {
    pub fn new(config_dir: PathBuf) -> Self {
        let _ = std::fs::create_dir_all(config_dir.join("themes"));
        let access = Arc::new(Access::new(&config_dir));
        Self {
            preview: Mutex::new(Engine::with_access(access.clone())),
            export: Mutex::new(Engine::with_access(access.clone())),
            config_dir,
            access,
        }
    }

    /// What the writer has approved. For the host only: [`Core::call`] can check it but never add to it.
    pub fn access(&self) -> &Access {
        &self.access
    }

    /// A path argument the writer has approved for reading.
    fn readable(&self, args: &Value, key: &str) -> Result<PathBuf, String> {
        let path = path_arg(args, key)?;
        self.access.read(&path)?;
        Ok(path)
    }

    /// A path argument the writer has approved for changing.
    fn writable(&self, args: &Value, key: &str) -> Result<PathBuf, String> {
        let path = path_arg(args, key)?;
        self.access.write(&path)?;
        Ok(path)
    }

    /// Write an export to the place picked for it.
    fn write_export(&self, path: &Path, bytes: &[u8]) -> Result<(), String> {
        self.access.export(path)?;
        fs::write(path, bytes, None, true)?;
        self.access.used(path);
        Ok(())
    }

    pub fn config_dir(&self) -> &Path {
        &self.config_dir
    }

    /// Run one command. Errors are user-facing strings. A bug or a hostile
    /// file can never crash the app: a panic becomes an error message.
    pub fn call(&self, cmd: &str, args: &Value) -> Result<Value, String> {
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.dispatch(cmd, args)))
            .unwrap_or_else(|p| {
                let why = p
                    .downcast_ref::<String>()
                    .cloned()
                    .or_else(|| p.downcast_ref::<&str>().map(|s| s.to_string()))
                    .unwrap_or_default();
                Err(format!("Many Write hit an internal error ({cmd}): {why}"))
            })
    }

    fn dispatch(&self, cmd: &str, args: &Value) -> Result<Value, String> {
        match cmd {
            "app.paths" => {
                let home = std::env::var("HOME")
                    .or_else(|_| std::env::var("USERPROFILE"))
                    .unwrap_or_default();
                let docs = Path::new(&home).join("Documents");
                Ok(json!({
                    "home": home,
                    "documents": if docs.is_dir() { docs } else { PathBuf::from(&home) },
                    "config": self.config_dir,
                    "sep": std::path::MAIN_SEPARATOR.to_string(),
                }))
            }
            "fs.read" => Ok(serde_json::to_value(fs::read(&self.readable(args, "path")?)?).unwrap()),
            "fs.hashes" => {
                let paths: Vec<String> = arg(args, "paths")?;
                let hashes: Vec<Option<String>> =
                    paths.iter().map(Path::new).map(|p| self.access.read(p).ok().and_then(|_| fs::hash_of(p))).collect();
                Ok(json!(hashes))
            }
            "fs.write" => {
                let path = path_arg(args, "path")?;
                self.access.export(&path)?; // also how scripts and tables are exported
                let content: String = arg(args, "content")?;
                let expected: Option<String> = arg(args, "expectedHash")?;
                let force: Option<bool> = arg(args, "force")?;
                let hash = fs::write(
                    &path,
                    content.as_bytes(),
                    expected.as_deref(),
                    force.unwrap_or(false),
                )?;
                self.access.used(&path);
                Ok(json!({ "hash": hash }))
            }
            "fs.copy" => {
                let from = self.readable(args, "from")?;
                let to = self.writable(args, "to")?;
                fs::write(&to, &read_bytes(&from)?, None, true)?;
                self.access.used(&from);
                self.preview
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .clear_files();
                Ok(Value::Null)
            }
            "fs.writeBase64" => {
                let data: String = arg(args, "data")?;
                let bytes = base64_decode(&data).ok_or("Invalid file data")?;
                fs::write(&self.writable(args, "path")?, &bytes, None, true)?;
                self.preview
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .clear_files();
                Ok(Value::Null)
            }
            "fs.readBase64" => {
                let path = self.readable(args, "path")?;
                let bytes = read_bytes(&path)?;
                self.access.used(&path);
                Ok(json!(base64_encode(&bytes)))
            }
            "fs.exists" => {
                let path = path_arg(args, "path")?;
                self.access.look(&path)?;
                Ok(json!(path.exists()))
            }
            "fs.taken" => {
                let path = path_arg(args, "path")?;
                self.access.look(&path)?;
                Ok(json!(fs::taken(&path)))
            }
            "fs.walk" => {
                let root = self.readable(args, "path")?;
                let mut entries = fs::walk(&root)?;
                // Links that lead out of what the writer approved are left out.
                entries.retain(|e| !e.is_link || self.access.read(&root.join(&e.path)).is_ok());
                Ok(serde_json::to_value(entries).unwrap())
            }
            "fs.mkdir" => fs::mkdir(&self.writable(args, "path")?).map(|_| Value::Null),
            "template.createProject" => {
                let root = self.writable(args, "root")?;
                let directories: Vec<String> = arg(args, "directories")?;
                let files: Vec<fs::ProjectFileInput> = arg(args, "files")?;
                fs::create_project(&root, &directories, &files)?;
                Ok(Value::Null)
            }
            "fs.copyProject" => {
                let from = self.readable(args, "from")?;
                let to = self.writable(args, "to")?;
                let project: String = arg(args, "project")?;
                let left = fs::copy_project(&from, &to, &project, &|p| self.access.read(p).is_ok())?;
                Ok(json!(left))
            }
            "fs.rename" => {
                let (from, to) = (path_arg(args, "from")?, path_arg(args, "to")?);
                self.access.take(&from)?;
                self.access.put(&to)?;
                fs::rename(&from, &to).map(|_| Value::Null)
            }
            "fs.move" => {
                let (from, to) = (path_arg(args, "from")?, path_arg(args, "to")?);
                self.access.take(&from)?;
                self.access.put(&to)?;
                let was = before_move(&from)?;
                let moved = fs::move_path(&from, &to);
                // Even after a move that stopped partway, for whatever did move.
                self.access.moved(&was, &to)?;
                Ok(json!(moved?))
            }
            "fs.trash" => {
                let (path, root) = (path_arg(args, "path")?, path_arg(args, "root")?);
                self.access.take(&path)?;
                self.access.write(&root.join(".trash"))?;
                Ok(json!(fs::trash(&path, &root)?))
            }
            "config.read" => {
                let name: String = arg(args, "name")?;
                Ok(serde_json::to_value(fs::read(&self.access.config_path(&name)?)?).unwrap())
            }
            "config.write" => {
                let name: String = arg(args, "name")?;
                let content: String = arg(args, "content")?;
                fs::write(&self.access.config_path(&name)?, content.as_bytes(), None, true)?;
                Ok(Value::Null)
            }
            "config.list" => {
                let dir: String = arg(args, "dir")?;
                let entries = fs::walk(&self.access.config_path(&dir)?)?;
                Ok(json!(entries
                    .into_iter()
                    .filter(|e| !e.is_dir)
                    .map(|e| e.path)
                    .collect::<Vec<_>>()))
            }
            "config.delete" => {
                let name: String = arg(args, "name")?;
                std::fs::remove_file(self.access.config_path(&name)?).map_err(|e| e.to_string())?;
                Ok(Value::Null)
            }
            "typst.compile" => {
                let source: String = arg(args, "source")?;
                let elements: Vec<ElementSpan> = arg(args, "elements")?;
                let root: Option<String> = arg(args, "root")?;
                let mut engine = self.preview.lock().unwrap_or_else(|e| e.into_inner());
                engine.set_root(root.map(PathBuf::from));
                let report = engine.compile(&source, &elements);
                Ok(serde_json::to_value(report).unwrap())
            }
            // Every page as a picture, for the printer, or only the pages that hold anything of
            // the elements numbered in `only` (an open scene). It has its own engine, so the preview keeps its page.
            "typst.print" => {
                let source: String = arg(args, "source")?;
                let root: Option<String> = arg(args, "root")?;
                let mut engine = self.export.lock().unwrap_or_else(|e| e.into_inner());
                engine.set_root(root.map(PathBuf::from));
                engine.clear_files();
                let elements: Vec<ElementSpan> = arg::<Option<_>>(args, "elements")?.unwrap_or_default();
                let only: Option<Vec<usize>> = arg(args, "only")?;
                let report = engine.compile(&source, &elements);
                if !report.ok {
                    let msg = report.errors.first().map(|e| e.message.clone()).unwrap_or_default();
                    return Err(format!("The document could not be typeset: {msg}"));
                }
                let on_page = |page: usize| {
                    only.as_ref().is_none_or(|only| {
                        only.iter().any(|&i| {
                            let first = report.element_pages.get(i).copied().unwrap_or(0);
                            let last = report.element_last_pages.get(i).copied().unwrap_or(0);
                            first > 0 && (first..=last.max(first)).contains(&page)
                        })
                    })
                };
                let svgs: Vec<String> =
                    (0..engine.page_count()).filter(|i| on_page(i + 1)).filter_map(|i| engine.page_svg(i)).collect();
                Ok(json!({ "width": report.page_width, "height": report.page_height, "svgs": svgs }))
            }
            "typst.font" => {
                let family: String = arg(args, "family")?;
                let bold: bool = arg::<Option<bool>>(args, "bold")?.unwrap_or(false);
                let italic: bool = arg::<Option<bool>>(args, "italic")?.unwrap_or(false);
                let data = crate::engine::font_data(&family, bold, italic)
                    .ok_or_else(|| format!("No bundled font {family}"))?;
                Ok(json!(base64_encode(&data)))
            }
            "typst.page" => {
                let index: usize = arg(args, "index")?;
                let svg = self
                    .preview
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .page_svg(index);
                Ok(json!({ "svg": svg }))
            }
            "typst.pageText" => {
                let index: usize = arg(args, "index")?;
                Ok(json!(self
                    .preview
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .page_text(index)))
            }
            "import.docx" => {
                let path = self.readable(args, "path")?;
                let bytes = read_bytes(&path)?;
                Ok(serde_json::to_value(import::docx(&bytes)?).unwrap())
            }
            "import.pdf" => {
                let path = self.readable(args, "path")?;
                let bytes = read_bytes(&path)?;
                Ok(serde_json::to_value(import::pdf(bytes)?).unwrap())
            }
            "import.pdfPages" => {
                let path = self.readable(args, "path")?;
                let bytes = read_bytes(&path)?;
                Ok(serde_json::to_value(import::pdf_pages(bytes)?).unwrap())
            }
            "import.rtf" => {
                let path = self.readable(args, "path")?;
                let bytes = read_bytes(&path)?;
                Ok(serde_json::to_value(import::rtf(&String::from_utf8_lossy(&bytes))).unwrap())
            }
            "import.template" => {
                let path = self.readable(args, "path")?;
                let bytes = read_bytes(&path)?;
                Ok(serde_json::to_value(import::template_zip(&bytes)?).unwrap())
            }
            "zotero.search" => {
                let query: String = arg(args, "query")?;
                let limit: Option<usize> = arg(args, "limit")?;
                zotero::search(&query, limit.unwrap_or(25))
            }
            "export.pdf" => {
                let source: String = arg(args, "source")?;
                let elements: Vec<ElementSpan> = arg(args, "elements")?;
                let path = path_arg(args, "path")?;
                let root: Option<String> = arg(args, "root")?;
                let mut engine = self.export.lock().unwrap_or_else(|e| e.into_inner());
                engine.set_root(root.map(PathBuf::from));
                engine.clear_files();
                let report = engine.compile(&source, &elements);
                if !report.ok {
                    let msg = report
                        .errors
                        .first()
                        .map(|e| e.message.clone())
                        .unwrap_or_default();
                    return Err(format!("The document could not be typeset: {msg}"));
                }
                // Optional: only these pages (counted from 1, as in the preview).
                let pages: Option<Vec<PageSpan>> = arg(args, "pages")?;
                let (bytes, exported) = engine.pdf_pages(pages.as_deref())?;
                self.write_export(&path, &bytes)?;
                let mut out = serde_json::to_value(report).unwrap();
                out["exportedPages"] = json!(exported);
                Ok(out)
            }
            "export.docx" => {
                let doc: export::ExportDoc = arg(args, "doc")?;
                let bytes = export::docx(&doc)?;
                self.write_export(&path_arg(args, "path")?, &bytes)?;
                Ok(Value::Null)
            }
            "export.epub" => {
                let doc: export::ExportDoc = arg(args, "doc")?;
                let bytes = export::epub(&doc)?;
                self.write_export(&path_arg(args, "path")?, &bytes)?;
                Ok(Value::Null)
            }
            _ => Err(format!("Unknown command: {cmd}")),
        }
    }
}

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn base64_encode(data: &[u8]) -> String {
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let n = (chunk[0] as u32) << 16
            | (*chunk.get(1).unwrap_or(&0) as u32) << 8
            | *chunk.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(B64[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

pub fn base64_decode(s: &str) -> Option<Vec<u8>> {
    let s = s.split_once(',').map_or(
        s,
        |(head, rest)| if head.contains("base64") { rest } else { s },
    );
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let (mut buf, mut bits) = (0u32, 0u32);
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' | b'\n' | b'\r' | b' ' => continue,
            _ => return None,
        } as u32;
        buf = buf << 6 | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
            buf &= (1 << bits) - 1;
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    #[test]
    fn base64_round_trip() {
        for data in [&b""[..], b"a", b"ab", b"abc", b"hello world\x00\xff"] {
            assert_eq!(
                super::base64_decode(&super::base64_encode(data)).unwrap(),
                data
            );
        }
        assert_eq!(super::base64_encode(b"Man"), "TWFu");
    }
}
