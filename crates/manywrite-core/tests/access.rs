//! Many Write only touches files and folders the writer chose.
use std::path::{Path, PathBuf};

use manywrite_core::access::{Access, Ask, Pick};
use manywrite_core::Core;
use serde_json::{json, Value};

const W: &str = "main";

struct Setup {
    dir: PathBuf,
    core: Core,
}

/// A core with one approved project (`dir/project`) and a folder nobody approved (`dir/private`).
fn setup(name: &str) -> Setup {
    let dir = tmp(name);
    for d in ["project/manuscript", "private"] {
        std::fs::create_dir_all(dir.join(d)).unwrap();
    }
    std::fs::write(dir.join("project/project.json"), "{}").unwrap();
    std::fs::write(dir.join("project/manuscript/01.md"), "Hello").unwrap();
    std::fs::write(dir.join("private/secret.md"), "SECRET").unwrap();
    let core = Core::new(dir.join("config"));
    core.access().picked(W, Pick::Project, &dir.join("project")).unwrap();
    Setup { dir, core }
}

fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("mw-access-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// Every command that takes a path, aimed at `outside`; `inside` is an approved folder.
fn attacks(outside: &Path, inside: &Path) -> Vec<(&'static str, Value)> {
    let doc = json!({ "title": "T", "template": "book", "blocks": [] });
    let ok = inside.join("manuscript/01.md");
    vec![
        ("fs.read", json!({ "path": outside })),
        ("fs.readBase64", json!({ "path": outside })),
        ("fs.exists", json!({ "path": outside })),
        ("fs.walk", json!({ "path": outside })),
        ("fs.write", json!({ "path": outside, "content": "x", "expectedHash": null, "force": true })),
        ("fs.writeBase64", json!({ "path": outside, "data": "eA==" })),
        ("fs.mkdir", json!({ "path": outside })),
        ("fs.copy", json!({ "from": outside, "to": inside.join("copy.md") })),
        ("fs.copy", json!({ "from": ok, "to": outside })),
        ("fs.rename", json!({ "from": outside, "to": inside.join("r.md") })),
        ("fs.rename", json!({ "from": ok, "to": outside })),
        ("fs.move", json!({ "from": outside, "to": inside.join("m.md") })),
        ("fs.move", json!({ "from": ok, "to": outside })),
        ("fs.trash", json!({ "path": outside, "root": inside })),
        ("fs.trash", json!({ "path": ok, "root": outside })),
        ("template.createProject", json!({ "root": outside, "directories": [], "files": [] })),
        ("import.docx", json!({ "path": outside })),
        ("import.pdf", json!({ "path": outside })),
        ("import.pdfPages", json!({ "path": outside })),
        ("import.rtf", json!({ "path": outside })),
        ("import.template", json!({ "path": outside })),
        ("export.pdf", json!({ "source": "Hi", "elements": [], "path": outside, "root": null, "pages": null })),
        ("export.docx", json!({ "doc": doc, "path": outside })),
        ("export.epub", json!({ "doc": doc, "path": outside })),
    ]
}

/// Every file under `dir` with its content, to show that nothing changed.
fn contents(dir: &Path) -> Vec<(PathBuf, Vec<u8>)> {
    let mut out = Vec::new();
    for e in std::fs::read_dir(dir).unwrap().flatten() {
        let p = e.path();
        if e.file_type().unwrap().is_dir() {
            out.extend(contents(&p));
            out.push((p, Vec::new()));
        } else {
            out.push((p.clone(), std::fs::read(&p).unwrap_or_default()));
        }
    }
    out.sort();
    out
}

fn all_refused(s: &Setup, outside: &Path) {
    let project = s.dir.join("project");
    let before = contents(&s.dir);
    for (cmd, args) in attacks(outside, &project) {
        let err = s.core.call(cmd, &args).expect_err(&format!("{cmd} {args}"));
        assert!(err.contains("permission") || err.contains("not a path"), "{cmd}: refused for another reason: {err}");
    }
    let hashes = s.core.call("fs.hashes", &json!({ "paths": [outside] })).unwrap();
    assert_eq!(hashes, json!([null]), "fs.hashes says nothing about it");
    assert_eq!(contents(&s.dir), before, "nothing was made, changed or removed");
}

#[test]
fn a_path_outside_every_approved_folder_is_refused() {
    let s = setup("outside");
    all_refused(&s, &s.dir.join("private/secret.md"));
    all_refused(&s, &s.dir.join("private/new.md"));
    all_refused(&s, &s.dir.join("private"));
    all_refused(&s, Path::new("relative.md"));
}

#[test]
fn dot_dot_cannot_lead_out() {
    let s = setup("dotdot");
    all_refused(&s, &s.dir.join("project/../private/secret.md"));
    all_refused(&s, &s.dir.join("project/manuscript/../../private/new.md"));
    // Through a folder that does not exist (yet).
    all_refused(&s, &s.dir.join("project/nowhere/../../private/secret.md"));
    // Inside the project it is harmless.
    let inside = s.dir.join("project/manuscript/../project.json");
    assert_eq!(s.core.call("fs.read", &json!({ "path": inside })).unwrap()["content"], "{}");
}

#[test]
fn a_name_that_only_starts_like_an_approved_folder_is_refused() {
    let s = setup("lookalike");
    std::fs::create_dir_all(s.dir.join("project-secret")).unwrap();
    std::fs::write(s.dir.join("project-secret/a.md"), "SECRET").unwrap();
    all_refused(&s, &s.dir.join("project-secret/a.md"));
    all_refused(&s, &s.dir.join("project2"));
}

#[cfg(unix)]
#[test]
fn a_link_that_leads_outside_is_refused() {
    use std::os::unix::fs::symlink;
    let s = setup("link");
    let p = s.dir.join("project");
    symlink(s.dir.join("private"), p.join("folder-link")).unwrap();
    symlink(s.dir.join("private/secret.md"), p.join("file-link.md")).unwrap();
    symlink(s.dir.join("private/not-there.md"), p.join("dangling.md")).unwrap();
    let before = contents(&s.dir);
    for target in ["folder-link/secret.md", "folder-link/new.md", "folder-link/new/deeper.md", "dangling.md", "file-link.md"] {
        for (cmd, args) in attacks(&p.join(target), &p) {
            // Moving or deleting a link acts on the link itself, which is in the project.
            let own_link = !target.contains('/') && matches!(cmd, "fs.rename" | "fs.move" | "fs.trash");
            if !own_link {
                assert!(s.core.call(cmd, &args).is_err(), "{cmd} {args}");
            }
        }
    }
    assert_eq!(contents(&s.dir), before);
    // Listing the project leaves them out, so it still opens.
    let listed = s.core.call("fs.walk", &json!({ "path": p })).unwrap().to_string();
    assert!(listed.contains("manuscript/01.md") && !listed.contains("link") && !listed.contains("dangling"), "{listed}");
    // Deleting a link leaves what it leads to alone.
    s.core.call("fs.trash", &json!({ "path": p.join("file-link.md"), "root": p })).unwrap();
    assert_eq!(std::fs::read_to_string(s.dir.join("private/secret.md")).unwrap(), "SECRET");
    // A .trash that leads outside is not used.
    std::fs::remove_dir_all(p.join(".trash")).unwrap();
    symlink(s.dir.join("private"), p.join(".trash")).unwrap();
    assert!(s.core.call("fs.trash", &json!({ "path": p.join("manuscript/01.md"), "root": p })).is_err());
}

#[cfg(unix)]
#[test]
fn a_link_within_approved_folders_still_works() {
    let s = setup("link-in");
    let p = s.dir.join("project");
    std::os::unix::fs::symlink(p.join("manuscript"), p.join("same")).unwrap();
    assert_eq!(s.core.call("fs.read", &json!({ "path": p.join("same/01.md") })).unwrap()["content"], "Hello");
    // A project opened through a link to its folder, as with a synced Documents folder.
    std::os::unix::fs::symlink(&p, s.dir.join("shortcut")).unwrap();
    assert!(s.core.call("fs.read", &json!({ "path": s.dir.join("shortcut/project.json") })).is_ok());
}

#[cfg(unix)]
#[test]
fn typeset_pictures_cannot_come_from_outside() {
    let s = setup("pictures");
    let p = s.dir.join("project");
    let svg = r#"<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>"#;
    std::fs::write(s.dir.join("private/p.svg"), svg).unwrap();
    std::fs::write(p.join("ok.svg"), svg).unwrap();
    std::os::unix::fs::symlink(s.dir.join("private/p.svg"), p.join("bad.svg")).unwrap();
    let compile = |root: &Path, name: &str| {
        let r = s.core.call("typst.compile", &json!({ "source": format!("#image(\"{name}\")"), "elements": [], "root": root })).unwrap();
        r["ok"].as_bool().unwrap()
    };
    assert!(compile(&p, "ok.svg"));
    assert!(!compile(&p, "bad.svg"), "through a link");
    assert!(!compile(&s.dir.join("private"), "p.svg"), "with a root nobody approved");
    for cmd in ["typst.print", "export.pdf"] {
        let args = json!({ "source": "#image(\"bad.svg\")", "elements": [], "root": p, "path": p.join("x.pdf"), "pages": null });
        assert!(s.core.call(cmd, &args).is_err(), "{cmd}");
    }
}

#[test]
fn the_web_side_cannot_approve_anything() {
    let s = setup("self-approve");
    for name in ["approved.json", "themes/../approved.json", "./approved.json", "APPROVED.JSON", "approved.json.", "approved.json/", "themes//../approved.json", "themes\\..\\approved.json", "approved.json::$DATA"] {
        for cmd in ["config.write", "config.read", "config.delete"] {
            assert!(s.core.call(cmd, &json!({ "name": name, "content": "{\"folders\":[\"/\"]}" })).is_err(), "{cmd} {name}");
        }
    }
    // Nor through the file commands, even when the settings folder is inside an approved one.
    s.core.access().picked(W, Pick::Project, &s.dir).unwrap();
    let file = s.dir.join("config/approved.json");
    for cmd in ["fs.read", "fs.write"] {
        assert!(s.core.call(cmd, &json!({ "path": file, "content": "", "expectedHash": null, "force": true })).is_err(), "{cmd}");
    }
    let config = s.dir.join("config");
    assert!(s.core.call("fs.move", &json!({ "from": config, "to": s.dir.join("elsewhere") })).is_err());
    assert!(s.core.call("fs.move", &json!({ "from": s.dir, "to": s.dir.join("../elsewhere") })).is_err());
    for cmd in ["mw_pick", "host.pick", "host.ask", "access.picked", "reveal"] {
        assert!(s.core.call(cmd, &json!({ "pick": "project", "ask": "open", "path": "/" })).is_err(), "{cmd}");
    }
}

#[test]
fn opening_saving_and_moving_work_in_approved_folders() {
    let s = setup("work");
    let p = s.dir.join("project");
    let scene = p.join("manuscript/01.md");
    let read = s.core.call("fs.read", &json!({ "path": scene })).unwrap();
    assert_eq!(read["content"], "Hello");
    s.core.call("fs.write", &json!({ "path": scene, "content": "Bye", "expectedHash": read["hash"], "force": false })).unwrap();
    s.core.call("fs.write", &json!({ "path": p.join("new/deep/02.md"), "content": "x", "expectedHash": null, "force": false })).unwrap();
    s.core.call("fs.rename", &json!({ "from": scene, "to": p.join("manuscript/09.md") })).unwrap();
    s.core.call("fs.trash", &json!({ "path": p.join("manuscript/09.md"), "root": p })).unwrap();

    // Moving the project: the approval goes with it, and lasts.
    let inbox = s.dir.join("Plays");
    std::fs::create_dir_all(&inbox).unwrap();
    let to = inbox.join("project");
    let mv = json!({ "from": p, "to": to });
    assert!(s.core.call("fs.move", &mv).is_err(), "the new place was not chosen yet");
    s.core.access().picked(W, Pick::MoveTo, &inbox).unwrap();
    assert_eq!(s.core.call("fs.exists", &json!({ "path": to })).unwrap(), false);
    s.core.call("fs.move", &mv).unwrap();
    let again = Core::new(s.dir.join("config"));
    for core in [&s.core, &again] {
        assert!(core.call("fs.read", &json!({ "path": to.join("project.json") })).is_ok());
        assert!(core.call("fs.read", &json!({ "path": inbox.join("other.md") })).is_err(), "only the project, not all of Plays");
        assert!(core.call("fs.read", &json!({ "path": p.join("project.json") })).is_err(), "the old place is dropped");
    }
}

#[test]
fn moving_the_projects_folder_keeps_every_project_open() {
    let s = setup("move-all");
    let (a, b) = (s.dir.join("A"), s.dir.join("B"));
    std::fs::create_dir_all(a.join("Play")).unwrap();
    std::fs::write(a.join("Play/project.json"), "{}").unwrap();
    s.core.access().picked(W, Pick::ProjectsFolder, &a).unwrap();
    s.core.access().picked(W, Pick::Project, &a.join("Play")).unwrap();
    s.core.access().picked(W, Pick::ProjectsFolder, &b).unwrap();
    s.core.call("fs.move", &json!({ "from": a, "to": b })).unwrap();
    assert!(s.core.call("fs.read", &json!({ "path": b.join("Play/project.json") })).is_ok());
    assert!(s.core.call("fs.mkdir", &json!({ "path": a })).is_err());
    let list = std::fs::read_to_string(s.dir.join("config/approved.json")).unwrap();
    assert!(!list.contains(&format!("{}", a.display())), "{list}");
}

#[test]
fn an_import_is_read_only_and_ends() {
    let s = setup("import");
    let file = s.dir.join("private/letter.rtf");
    std::fs::write(&file, r"{\rtf1 Dear Sam}").unwrap();
    s.core.access().picked(W, Pick::Import, &file).unwrap();
    // A PDF is read twice, so the file stays readable until the import is over.
    for _ in 0..2 {
        s.core.call("import.rtf", &json!({ "path": file })).unwrap();
    }
    assert!(s.core.call("fs.write", &json!({ "path": file, "content": "x", "expectedHash": null, "force": true })).is_err());
    assert!(s.core.call("fs.trash", &json!({ "path": file, "root": s.dir.join("project") })).is_err());
    assert!(s.core.call("fs.read", &json!({ "path": s.dir.join("private/secret.md") })).is_err(), "only that file");
    // Choosing where to save the new project does not end it.
    s.core.access().picked(W, Pick::SaveIn, &s.dir).unwrap();
    assert!(s.core.call("import.rtf", &json!({ "path": file })).is_ok());
    s.core.access().done(W);
    assert!(s.core.call("import.rtf", &json!({ "path": file })).is_err());
    let list = std::fs::read_to_string(s.dir.join("config/approved.json")).unwrap();
    assert!(!list.contains("letter"), "never remembered: {list}");
}

#[test]
fn a_picked_picture_is_read_once() {
    let s = setup("picture");
    let pic = s.dir.join("private/p.png");
    std::fs::write(&pic, "png").unwrap();
    let copy = json!({ "from": pic, "to": s.dir.join("project/assets/p.png") });
    s.core.access().picked(W, Pick::Picture, &pic).unwrap();
    s.core.call("fs.copy", &copy).unwrap();
    assert!(s.core.call("fs.copy", &copy).is_err());
    s.core.access().picked(W, Pick::Picture, &pic).unwrap();
    s.core.call("fs.readBase64", &json!({ "path": pic })).unwrap();
    assert!(s.core.call("fs.readBase64", &json!({ "path": pic })).is_err());
}

#[test]
fn an_export_is_write_only_and_used_once() {
    let s = setup("export");
    let pdf = s.dir.join("private/out.pdf");
    let export = |path: &Path| s.core.call("export.pdf", &json!({ "source": "Hi", "elements": [], "path": path, "root": null, "pages": null }));
    s.core.access().picked(W, Pick::Export, &pdf).unwrap();
    assert!(s.core.call("fs.read", &json!({ "path": pdf })).is_err(), "write only");
    assert!(export(&s.dir.join("private/other.pdf")).is_err(), "only that place");
    export(&pdf).unwrap();
    assert!(export(&pdf).is_err(), "once");
    // Scripts and tables are written as text.
    let csv = s.dir.join("private/out.csv");
    let write = json!({ "path": csv, "content": "a,b", "expectedHash": null, "force": true });
    s.core.access().picked(W, Pick::Export, &csv).unwrap();
    s.core.call("fs.write", &write).unwrap();
    assert!(s.core.call("fs.write", &write).is_err());
    // A table read writes several into one folder, until it is done.
    s.core.access().picked(W, Pick::ExportFolder, &s.dir.join("private")).unwrap();
    export(&s.dir.join("private/Ann.pdf")).unwrap();
    export(&s.dir.join("private/Ben.pdf")).unwrap();
    assert!(export(&s.dir.join("private/deeper/Cy.pdf")).is_err());
    assert!(s.core.call("fs.walk", &json!({ "path": s.dir.join("private") })).is_err());
    s.core.access().done(W);
    assert!(export(&s.dir.join("private/Dee.pdf")).is_err());
    // Exports into the project need no picking.
    export(&s.dir.join("project/exports/a.pdf")).unwrap();
}

#[test]
fn a_typed_save_in_folder_needs_the_writers_yes() {
    let s = setup("typed");
    let access = s.core.access();
    let root = s.dir.join("Typed/New Play");
    let make = json!({ "root": root, "directories": ["manuscript"], "files": [{ "path": "project.json", "content": "{}" }] });
    let real = access.must_ask(Ask::Create, &root).unwrap().expect("must ask");
    assert!(s.core.call("template.createProject", &make).is_err(), "asking is not approving");
    std::fs::create_dir_all(s.dir.join("Typed")).unwrap();
    access.allow(Ask::Create, &real).unwrap();
    s.core.call("template.createProject", &make).unwrap();
    assert!(access.must_ask(Ask::Open, &root).unwrap().is_none(), "asked once");
    assert!(s.core.call("fs.walk", &json!({ "path": s.dir.join("Typed") })).is_err(), "only the new project");

    // A folder picked for one new project: no question, and only that project is approved.
    access.picked(W, Pick::SaveIn, &s.dir.join("private")).unwrap();
    assert!(access.must_ask(Ask::Create, &s.dir.join("private/Play")).unwrap().is_none());
    assert!(s.core.call("fs.mkdir", &json!({ "path": s.dir.join("private/Play/notes") })).is_ok());
    assert!(s.core.call("fs.read", &json!({ "path": s.dir.join("private/secret.md") })).is_err());
    // It does not hand over a folder that already has files in it.
    std::fs::create_dir_all(s.dir.join("private/Taxes")).unwrap();
    std::fs::write(s.dir.join("private/Taxes/2026.md"), "x").unwrap();
    assert!(access.must_ask(Ask::Create, &s.dir.join("private/Taxes")).unwrap().is_some());
    assert!(access.must_ask(Ask::ProjectsFolder, &s.dir.join("private")).unwrap().is_some());
}

#[test]
fn a_single_document_gets_itself_and_its_pictures() {
    let s = setup("single");
    let dir = s.dir.join("private");
    s.core.access().picked(W, Pick::Document, &dir.join("secret.md")).unwrap();
    let core = Core::new(s.dir.join("config"));
    let write = |p: &str| core.call("fs.write", &json!({ "path": dir.join(p), "content": "x", "expectedHash": null, "force": true }));
    assert!(write("secret.md").is_ok() && write("assets/p.svg").is_ok());
    assert!(write("other.md").is_err() && write("assets-2/p.svg").is_err());
    assert!(core.call("fs.walk", &json!({ "path": dir })).is_err());
}

#[test]
fn projects_in_use_still_open_after_the_update() {
    let dir = tmp("update");
    let home = dir.join("home");
    let config = dir.join("config");
    std::fs::create_dir_all(&config).unwrap();
    for p in ["Plays/One", "Elsewhere/Two", "Desktop", "Documents/Many Write/Three"] {
        std::fs::create_dir_all(home.join(p)).unwrap();
    }
    std::fs::write(home.join("Desktop/notes.md"), "n").unwrap();
    std::fs::write(config.join("settings.json"), json!({ "projectsFolder": home.join("Plays") }).to_string()).unwrap();
    let recent = json!([
        { "root": home.join("Elsewhere/Two"), "title": "Two" },
        { "root": home.join("Desktop/notes.md"), "title": "notes", "single": true },
        { "root": home, "title": "Too broad" },
        { "root": "/", "title": "Too broad" },
    ]);
    std::fs::write(config.join("recent.json"), recent.to_string()).unwrap();
    let before = contents(&home);
    for launch in ["first", "second"] {
        let access = Access::with_home(&config, Some(home.clone()));
        for ok in ["Plays/One/project.json", "Elsewhere/Two/project.json", "Desktop/notes.md", "Documents/Many Write/Three/project.json"] {
            assert!(access.write(&home.join(ok)).is_ok(), "{launch}: {ok}");
        }
        for no in ["Elsewhere/Other/a.md", "Desktop/other.md", ".ssh/id_rsa", "Documents/letter.md"] {
            assert!(access.read(&home.join(no)).is_err(), "{launch}: {no}");
        }
        assert!(access.must_ask(Ask::Open, &home).unwrap().is_some(), "too broad to approve without asking");
    }
    assert_eq!(contents(&home), before, "nothing was moved or changed");

    // Only on the first launch: the web side can write the recent list, so it must not count later.
    std::fs::write(config.join("recent.json"), json!([{ "root": home.join("Documents") }]).to_string()).unwrap();
    let access = Access::with_home(&config, Some(home.clone()));
    assert!(access.read(&home.join("Documents/letter.md")).is_err());
    // A damaged list approves nothing, and opening asks again.
    std::fs::write(config.join("approved.json"), "not json").unwrap();
    let access = Access::with_home(&config, Some(home.clone()));
    assert!(access.must_ask(Ask::Open, &home.join("Elsewhere/Two")).unwrap().is_some());
}

#[test]
fn settings_and_themes_still_work() {
    let s = setup("themes");
    for name in ["settings.json", "recent.json", "themes/my-theme.json"] {
        s.core.call("config.write", &json!({ "name": name, "content": "{}" })).unwrap();
        assert_eq!(s.core.call("config.read", &json!({ "name": name })).unwrap()["content"], "{}");
    }
    assert_eq!(s.core.call("config.list", &json!({ "dir": "themes" })).unwrap(), json!(["my-theme.json"]));
    s.core.call("config.delete", &json!({ "name": "themes/my-theme.json" })).unwrap();
    assert_eq!(s.core.call("config.list", &json!({ "dir": "themes" })).unwrap(), json!([]));
}

#[cfg(unix)]
#[test]
fn a_link_in_the_themes_folder_cannot_lead_out() {
    let s = setup("theme-link");
    std::os::unix::fs::symlink(s.dir.join("private/secret.md"), s.dir.join("config/themes/x.json")).unwrap();
    assert!(s.core.call("config.read", &json!({ "name": "themes/x.json" })).is_err());
    assert!(s.core.call("config.write", &json!({ "name": "themes/x.json", "content": "" })).is_err());
}

#[test]
fn prints_the_pages_of_the_pdf_or_only_the_ones_a_scene_is_on() {
    let s = setup("print");
    let p = s.dir.join("print-project");
    std::fs::create_dir_all(&p).unwrap();
    s.core.access().picked(W, Pick::Project, &p).unwrap();
    for (template, size) in [("stage-play", (612.0, 792.0)), ("book", (432.0, 648.0))] {
        let mut source = format!("#import \"/mw/{template}.typ\": *\n#show: conf.with(title: \"T\", title-page: false)\n");
        let mut elements = Vec::new();
        for (i, word) in ["one", "two", "three"].iter().enumerate() {
            let start = source.len();
            source.push_str(&format!("#el(\"{}\", none)[#\"{word}\"]\n", if template == "book" { "paragraph" } else { "dialogue" }));
            elements.push(json!({ "id": format!("e{i}"), "kind": "paragraph", "start": start, "end": source.len() }));
            source.push_str("#pagebreak()\n");
        }
        let file = p.join(format!("{template}.pdf"));
        let pdf = s.core.call("export.pdf", &json!({ "source": source, "elements": elements, "root": p, "path": file, "pages": null })).unwrap();
        let print = |only: serde_json::Value| s.core.call("typst.print", &json!({ "source": source, "elements": elements, "root": p, "only": only })).unwrap();
        let all = print(json!(null));
        assert_eq!(all["svgs"].as_array().unwrap().len() as u64, pdf["pageCount"].as_u64().unwrap(), "{template}");
        assert_eq!((all["width"].as_f64().unwrap().round(), all["height"].as_f64().unwrap().round()), size, "{template}");
        let pages = |v: &serde_json::Value| v["svgs"].as_array().unwrap().clone();
        assert_eq!(pages(&print(json!([1]))), vec![pages(&all)[1].clone()], "{template}");
        assert_eq!(pages(&print(json!([0, 1]))), pages(&all)[0..2].to_vec(), "{template}");
        assert!(pages(&print(json!([]))).is_empty(), "{template}");
        // Nothing is left behind in the project: no temporary files.
        assert!(std::fs::read_dir(&p).unwrap().flatten().all(|e| e.path().extension().is_some_and(|x| x == "pdf")));
    }
}
