# Many Write

A local-first desktop writing app for stage plays, screenplays, essays, books, articles, poems, zines
and plain documents. Tauri 2 shell, React + TipTap interface, Rust core with an embedded Typst engine
that draws both the live preview and the PDF export. Projects are folders of plain markdown.

## Rules

- **Local first.** Everything works offline. No AI features, accounts, cloud services or tracking.
  Todoist sync, where it exists in the Many apps, is optional.
- **User files are plain markdown, CSV and JSON.** Never lose or silently overwrite one. Back up before
  any migration.
- **One design.** Many Write, Many Apply and Many Produce share one design. Reuse the existing
  components, fonts, colors and themes. Ask before adding new ones.
- **Mac, Windows and Linux.** Everything must work on all three.
- **Read first.** Read the existing code before adding anything, and extend what's there.
- **One branch and one pull request per task.** Run all tests before saying it's done.
- **Changelog.** Add a line to `CHANGELOG.md` under "Unreleased" in every pull request, written for users.
- **Lint exceptions** go on one line, with a comment saying why. Never turn a rule off for the whole repo.
- **Ask first** if a request conflicts with these rules or is unclear.

## Layout

| Path | What |
| --- | --- |
| `src/components` | Windows, menus, dialogs, the binder and the preview |
| `src/editor` | TipTap editor, Enter/Tab keys (`extensions.ts`), the zine page editor |
| `src/formats` | Element types per format, markdown reading/writing, Typst source, Fountain/Final Draft |
| `src/project` | The open project: `store.ts` (binder, autosave, outside edits), importers, goals, production |
| `src/lib/backend.ts` | The only way the interface reaches the Rust core |
| `src/themes` | Built-in and custom themes |
| `crates/manywrite-core` | Files on disk (`fs.rs`), commands (`api.rs`), typesetting (`engine.rs`, `templates/*.typ`), import, export |
| `crates/manywrite-devserver` | The same core over localhost, for browser development and tests; never shipped |
| `src-tauri` | The desktop window; one `mw_call` command into the core |
| `e2e` | Browser tests (Playwright) |
| `docs/FILE-FORMAT.md` | How every saved file is written; update it if a format changes |

## Commands

Needs Node 22+, stable Rust and, on Linux, the [Tauri system libraries](https://tauri.app/start/prerequisites/).

| To | Run |
| --- | --- |
| Install | `npm ci` |
| Run the desktop app | `npm run tauri dev` |
| Run in a browser (http://localhost:1420) | `npm run dev` |
| Lint | `npm run lint` and `cargo clippy --workspace --all-targets -- -D warnings` |
| Unit tests | `npm test` |
| Rust tests | `cargo test --workspace` |
| Type check and build the interface | `npm run build` |
| Build the desktop program | `cargo build -p many-write` |
| Build installers | `npm run tauri build` |

End-to-end tests need `MW_APPROVED=/tmp/mw-e2e npm run dev` running, `MW_E2E_DIR=/tmp/mw-e2e` set for the tests, and Playwright (`npm install --no-save playwright`). Run each
file on its own, e.g. `node e2e/smoke.mjs`; `.github/workflows/ci.yml` has the full list. `npm run e2e` runs
only the smoke test.

## Releasing

1. In `CHANGELOG.md`, rename "Unreleased" to `## [x.y.z] - YYYY-MM-DD` and add a new empty "Unreleased" above it.
2. Set the same version in `package.json`, `package-lock.json`, `Cargo.toml`, `Cargo.lock` and
   `src-tauri/tauri.conf.json`. A unit test fails if the changelog has no section for that version.
3. After merging, push a `vx.y.z` tag. `release.yml` builds the installers and makes a **draft** release whose
   notes are that changelog section. Preview them with `node scripts/release-notes.mjs vx.y.z`.

Only the owner tags and publishes.
