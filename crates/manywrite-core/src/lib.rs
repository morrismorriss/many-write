//! Many Write core: plain-file project storage, the embedded Typst engine
//! (shared by live preview and PDF export), layout checks and exports.

pub mod access;
pub mod api;
pub mod engine;
pub mod export;
pub mod fs;
pub mod import;
pub mod zotero;

pub use api::Core;
