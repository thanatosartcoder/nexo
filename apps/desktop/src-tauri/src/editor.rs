//! Finds and launches the user's code editor. On macOS the installed app wins over the shell command:
//! most people never run "Install 'code' command in PATH", and forks can shadow each other's commands.

use std::path::{Path, PathBuf};
use std::process::Command;

use crate::i18n;

struct Editor {
  /// Shell command, also the value stored in `settings.editor`.
  bin: &'static str,
  /// macOS bundle name, without `.app`.
  mac_app: &'static str,
}

/// Auto-detection order.
const EDITORS: &[Editor] = &[
  Editor { bin: "cursor", mac_app: "Cursor" },
  Editor { bin: "code", mac_app: "Visual Studio Code" },
  Editor { bin: "antigravity-ide", mac_app: "Antigravity IDE" },
  Editor { bin: "windsurf", mac_app: "Windsurf" },
  Editor { bin: "zed", mac_app: "Zed" },
  Editor { bin: "phpstorm", mac_app: "PhpStorm" },
  Editor { bin: "subl", mac_app: "Sublime Text" },
];

#[derive(Debug, PartialEq)]
enum Launcher {
  App(PathBuf),
  Cli(PathBuf),
}

fn app_dirs() -> Vec<PathBuf> {
  if !cfg!(target_os = "macos") {
    return Vec::new();
  }
  let mut dirs = vec![PathBuf::from("/Applications")];
  if let Some(home) = std::env::var_os("HOME") {
    dirs.push(Path::new(&home).join("Applications"));
  }
  dirs
}

fn find_app(name: &str, dirs: &[PathBuf]) -> Option<PathBuf> {
  dirs.iter().map(|d| d.join(format!("{name}.app"))).find(|p| p.is_dir())
}

/// `requested` is a known command, any other command or path, or a macOS app name. Empty means auto-detect.
fn resolve(requested: &str, dirs: &[PathBuf], find_cli: impl Fn(&str) -> Option<PathBuf>) -> Option<Launcher> {
  if requested.is_empty() {
    // Apps first for every editor: each command lookup starts a login shell.
    return EDITORS
      .iter()
      .find_map(|e| find_app(e.mac_app, dirs).map(Launcher::App))
      .or_else(|| EDITORS.iter().find_map(|e| find_cli(e.bin).map(Launcher::Cli)));
  }
  if let Some(e) = EDITORS.iter().find(|e| e.bin == requested) {
    if let Some(app) = find_app(e.mac_app, dirs) {
      return Some(Launcher::App(app));
    }
  }
  if requested.ends_with(".app") && Path::new(requested).is_dir() {
    return Some(Launcher::App(PathBuf::from(requested)));
  }
  find_cli(requested)
    .map(Launcher::Cli)
    .or_else(|| find_app(requested, dirs).map(Launcher::App))
}

/// Opens `target` in the requested editor, or in the first installed one when `requested` is empty.
pub fn open(requested: &str, target: &Path) -> Result<(), String> {
  let Some(launcher) = resolve(requested, &app_dirs(), crate::find_cli) else {
    return Err(if requested.is_empty() {
      i18n::tr().no_editor.to_string()
    } else {
      i18n::fill(i18n::tr().editor_not_found, &[requested])
    });
  };
  let failed = |name: &Path, e: &str| i18n::fill(i18n::tr().open_failed, &[&name.to_string_lossy(), e]);
  match launcher {
    Launcher::App(app) => {
      // `open` returns as soon as the app is asked to open, and only its exit code tells whether it worked.
      let out = Command::new("open").arg("-a").arg(&app).arg(target).output().map_err(|e| failed(&app, &e.to_string()))?;
      if !out.status.success() {
        return Err(failed(&app, String::from_utf8_lossy(&out.stderr).trim()));
      }
    }
    Launcher::Cli(bin) => {
      Command::new(&bin).arg(target).spawn().map_err(|e| failed(&bin, &e.to_string()))?;
    }
  }
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;

  fn apps(test: &str, names: &[&str]) -> Vec<PathBuf> {
    let dir = std::env::temp_dir().join(format!("nexo-editor-{}-{test}", std::process::id()));
    for n in names {
      std::fs::create_dir_all(dir.join(format!("{n}.app"))).unwrap();
    }
    vec![dir]
  }
  fn no_cli(_: &str) -> Option<PathBuf> {
    None
  }

  #[test]
  fn auto_finds_an_installed_app_without_its_command() {
    let dirs = apps("auto", &["Visual Studio Code", "Antigravity IDE", "Antigravity"]);
    assert_eq!(resolve("", &dirs, no_cli), Some(Launcher::App(dirs[0].join("Visual Studio Code.app"))));
    let dirs = apps("auto-agy", &["Antigravity IDE"]);
    assert_eq!(resolve("", &dirs, no_cli), Some(Launcher::App(dirs[0].join("Antigravity IDE.app"))));
  }

  #[test]
  fn the_chosen_editor_wins_over_the_detection_order() {
    let dirs = apps("chosen", &["Cursor", "Antigravity IDE"]);
    assert_eq!(resolve("antigravity-ide", &dirs, no_cli), Some(Launcher::App(dirs[0].join("Antigravity IDE.app"))));
  }

  #[test]
  fn falls_back_to_the_command() {
    let cli = |b: &str| (b == "zed" || b == "nvim-qt").then(|| PathBuf::from("/bin").join(b));
    assert_eq!(resolve("", &[], cli), Some(Launcher::Cli("/bin/zed".into())));
    assert_eq!(resolve("nvim-qt", &[], cli), Some(Launcher::Cli("/bin/nvim-qt".into())));
  }

  #[test]
  fn nothing_installed_is_none_instead_of_a_file_manager() {
    // The Antigravity agent app is not an editor.
    let dirs = apps("none", &["Antigravity"]);
    assert_eq!(resolve("", &dirs, no_cli), None);
    assert_eq!(resolve("cursor", &dirs, no_cli), None);
  }
}
