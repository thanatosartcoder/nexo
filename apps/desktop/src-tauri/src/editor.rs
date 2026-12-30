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
  /// Program inside a Windows installation folder. Empty when its folder carries the version: the command is used.
  win: &'static [&'static str],
}

/// Auto-detection order.
const EDITORS: &[Editor] = &[
  Editor { bin: "cursor", mac_app: "Cursor", win: &["cursor/Cursor.exe"] },
  Editor { bin: "code", mac_app: "Visual Studio Code", win: &["Microsoft VS Code/Code.exe"] },
  Editor { bin: "antigravity-ide", mac_app: "Antigravity IDE", win: &["Antigravity IDE/Antigravity IDE.exe"] },
  Editor { bin: "windsurf", mac_app: "Windsurf", win: &["Windsurf/Windsurf.exe"] },
  Editor { bin: "zed", mac_app: "Zed", win: &["Zed/Zed.exe"] },
  Editor { bin: "phpstorm", mac_app: "PhpStorm", win: &[] },
  Editor { bin: "subl", mac_app: "Sublime Text", win: &["Sublime Text/sublime_text.exe"] },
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

/// Folders where Windows installers put programs, per user first.
fn exe_dirs() -> Vec<PathBuf> {
  if !cfg!(windows) {
    return Vec::new();
  }
  let var = |n: &str| std::env::var_os(n).map(PathBuf::from);
  [var("LOCALAPPDATA").map(|d| d.join("Programs")), var("ProgramFiles"), var("ProgramFiles(x86)")].into_iter().flatten().collect()
}

fn find_exe(relative: &[&str], bases: &[PathBuf]) -> Option<PathBuf> {
  bases.iter().flat_map(|b| relative.iter().map(move |r| b.join(r))).find(|p| p.is_file())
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
  let find = |bin: &str| {
    let known = EDITORS.iter().find(|e| e.bin == bin);
    known.and_then(|e| find_exe(e.win, &exe_dirs())).or_else(|| crate::find_cli(bin))
  };
  let Some(launcher) = resolve(requested, &app_dirs(), find) else {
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
  fn finds_a_windows_editor_in_its_install_folder() {
    let base = std::env::temp_dir().join(format!("nexo-winapps-{}", std::process::id()));
    let exe = base.join("Microsoft VS Code").join("Code.exe");
    std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
    std::fs::write(&exe, "").unwrap();
    assert_eq!(find_exe(&["Microsoft VS Code/Code.exe"], &[PathBuf::from("/nope"), base.clone()]), Some(exe));
    assert_eq!(find_exe(&["Zed/Zed.exe"], &[base.clone()]), None);
    std::fs::remove_dir_all(base).unwrap();
  }

  #[test]
  fn nothing_installed_is_none_instead_of_a_file_manager() {
    // The Antigravity agent app is not an editor.
    let dirs = apps("none", &["Antigravity"]);
    assert_eq!(resolve("", &dirs, no_cli), None);
    assert_eq!(resolve("cursor", &dirs, no_cli), None);
  }
}
