// Many Write desktop shell. All real work happens in `manywrite_core`; this
// file only connects it to the window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "linux")]
mod linux_graphics;

use std::path::{Path, PathBuf};
use std::sync::Arc;

use manywrite_core::access::{Ask, Pick};
use manywrite_core::Core;
use serde_json::Value;
use tauri::Manager;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

/// The one command the UI calls. Runs off the main thread so typesetting a
/// long script never freezes the window.
#[tauri::command]
async fn mw_call(core: tauri::State<'_, Arc<Core>>, cmd: String, args: Value) -> Result<Value, String> {
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || core.call(&cmd, &args))
        .await
        .map_err(|e| e.to_string())?
}

/// Ask for a file or folder in a system dialog and approve what the writer chose.
/// This and [`mw_ask`] are the only ways to approve anything: the web side can ask, not answer.
#[tauri::command]
async fn mw_pick(
    window: tauri::WebviewWindow,
    core: tauri::State<'_, Arc<Core>>,
    pick: Pick,
    title: String,
    default_path: Option<String>,
    extensions: Vec<String>,
) -> Result<Option<String>, String> {
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = window.dialog().file().set_title(title);
        // On Linux only the save dialog belongs to its window, as in the dialog plugin's own commands.
        if cfg!(not(target_os = "linux")) || pick == Pick::Export {
            dialog = dialog.set_parent(&window);
        }
        if let Some(path) = default_path.filter(|p| !p.is_empty()) {
            // Windows needs its own separators here.
            let path: PathBuf = Path::new(&path).components().collect();
            if path.is_dir() {
                dialog = dialog.set_directory(path);
            } else if let (Some(dir), Some(name)) = (path.parent(), path.file_name()) {
                dialog = dialog.set_directory(dir).set_file_name(name.to_string_lossy());
            }
        }
        if !extensions.is_empty() {
            let list: Vec<&str> = extensions.iter().map(String::as_str).collect();
            let name = match pick {
                Pick::Picture => "Images".to_string(),
                Pick::Export => list[0].to_uppercase(),
                _ => "Documents".to_string(),
            };
            dialog = dialog.add_filter(name, &list);
        }
        let chosen = match pick {
            Pick::Document | Pick::Import | Pick::Picture => dialog.blocking_pick_file(),
            Pick::Export => dialog.blocking_save_file(),
            Pick::Project | Pick::ProjectsFolder | Pick::SaveIn | Pick::MoveTo | Pick::ExportFolder => dialog.blocking_pick_folder(),
        };
        let Some(chosen) = chosen else { return Ok(None) };
        let path = chosen.into_path().map_err(|e| e.to_string())?;
        core.access().picked(window.label(), pick, &path)?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// May the web side use this path, which no dialog gave it (typed, or from the recent list)?
/// If it is not approved yet, a system message asks the writer.
#[tauri::command]
async fn mw_ask(window: tauri::WebviewWindow, core: tauri::State<'_, Arc<Core>>, ask: Ask, path: String) -> Result<bool, String> {
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(real) = core.access().must_ask(ask, Path::new(&path))? else { return Ok(true) };
        // The real place, after links: that is what gets approved. Without Windows' "\\?\" prefix.
        let shown: String = real.to_string_lossy().chars().filter(|c| !c.is_control()).collect();
        let shown = shown.strip_prefix(r"\\?\").unwrap_or(&shown);
        let what = match ask {
            Ask::Open if real.is_file() => "open and save this file",
            Ask::Open => "open and save files in this folder",
            Ask::Create => "create a project in this folder",
            Ask::ProjectsFolder => "keep your projects in this folder",
        };
        let yes = window
            .dialog()
            .message(format!("Allow Many Write to {what}?\n\n{shown}\n\nMany Write only uses files and folders you have chosen. It will remember this one."))
            .title("Many Write")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom("Allow".into(), "Don't Allow".into()))
            .parent(&window)
            .blocking_show();
        if yes {
            core.access().allow(ask, &real)?;
        }
        Ok(yes)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The import or export this window picked a file for is over.
#[tauri::command]
fn mw_done(window: tauri::WebviewWindow, core: tauri::State<'_, Arc<Core>>) {
    core.access().done(window.label());
}

/// Open a web address (a link clicked in the editor) in the default browser.
/// Only http and https addresses are opened.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) || url.chars().any(|c| c.is_control() || c == '"') {
        return Err("only http and https links can be opened".into());
    }
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = std::process::Command::new("open");
        c.arg(&url);
        c
    };
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = std::process::Command::new("rundll32");
        c.args(["url.dll,FileProtocolHandler", url.as_str()]);
        c
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(&url);
        c
    };
    #[cfg(target_os = "linux")]
    linux_graphics::leave_out_of(&mut cmd);
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// macOS and Windows webviews check spelling on their own. WebKitGTK (Linux)
/// needs it switched on, with the system language's dictionary.
#[cfg(target_os = "linux")]
fn enable_spellcheck(app: &tauri::App) {
    use webkit2gtk::{WebContextExt, WebViewExt};
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.with_webview(|wv| {
            if let Some(ctx) = wv.inner().context() {
                let lang = std::env::var("LANG").ok().and_then(|l| l.split('.').next().map(str::to_string)).filter(|l| !l.is_empty() && l != "C");
                ctx.set_spell_checking_languages(&[lang.as_deref().unwrap_or("en_US")]);
                ctx.set_spell_checking_enabled(true);
            }
        });
    }
}

#[cfg(not(target_os = "linux"))]
fn enable_spellcheck(_app: &tauri::App) {}

fn main() {
    // Before anything else, while this is the only thread.
    #[cfg(target_os = "linux")]
    linux_graphics::apply();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let config = app.path().app_config_dir().expect("no config directory");
            app.manage(Arc::new(Core::new(config)));
            enable_spellcheck(app);
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                window.state::<Arc<Core>>().access().done(window.label());
            }
        })
        .invoke_handler(tauri::generate_handler![mw_call, mw_pick, mw_ask, mw_done, open_url])
        .run(tauri::generate_context!())
        .expect("error while running Many Write");
}
