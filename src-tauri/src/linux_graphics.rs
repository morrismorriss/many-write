//! Blank or flickering windows on Linux, mostly with NVIDIA graphics.
//! See <https://v2.tauri.app/develop/debug/linux-graphics/>.
//!
//! Applied only when the NVIDIA driver is loaded: turning off WebKit's DMABUF
//! renderer makes drawing slower, and other graphics do not need it.

use std::path::Path;
use std::process::Command;
use std::sync::OnceLock;

/// Exists while NVIDIA's own driver (not the open "nouveau" one) is loaded.
const NVIDIA_DRIVER: &str = "/proc/driver/nvidia/version";

const VARIABLES: [&str; 2] = [
    // Can fix crashes on Wayland, at no cost.
    "__NV_DISABLE_EXPLICIT_SYNC",
    // Fixes the blank window; drawing is slower.
    "WEBKIT_DISABLE_DMABUF_RENDERER",
];

/// The variables this app set for itself.
static ADDED: OnceLock<Vec<&'static str>> = OnceLock::new();

/// Call first thing in `main`: variables must be set before any other thread starts.
pub fn apply() {
    let added = to_set(Path::new(NVIDIA_DRIVER).exists(), |name| std::env::var_os(name).is_some());
    for name in &added {
        std::env::set_var(name, "1");
    }
    let _ = ADDED.set(added);
}

/// Keep the workaround out of other programs started from here, such as the browser.
pub fn leave_out_of(command: &mut Command) {
    for name in ADDED.get().into_iter().flatten() {
        command.env_remove(name);
    }
}

/// Whatever the user has set themselves, even to "0" or nothing, is left alone.
fn to_set(nvidia: bool, already_set: impl Fn(&str) -> bool) -> Vec<&'static str> {
    if !nvidia {
        return Vec::new();
    }
    VARIABLES.into_iter().filter(|name| !already_set(name)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn not_set_with_nvidia_sets_both() {
        assert_eq!(to_set(true, |_| false), VARIABLES);
    }

    #[test]
    fn already_set_by_the_user_is_left_alone() {
        assert_eq!(to_set(true, |name| name == "WEBKIT_DISABLE_DMABUF_RENDERER"), ["__NV_DISABLE_EXPLICIT_SYNC"]);
        assert_eq!(to_set(true, |name| name == "__NV_DISABLE_EXPLICIT_SYNC"), ["WEBKIT_DISABLE_DMABUF_RENDERER"]);
        assert!(to_set(true, |_| true).is_empty());
    }

    #[test]
    fn other_graphics_are_not_slowed_down() {
        assert!(to_set(false, |_| false).is_empty());
    }
}
