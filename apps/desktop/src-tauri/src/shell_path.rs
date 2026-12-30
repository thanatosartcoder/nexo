//! The PATH of the user's shell.
//!
//! Apps opened from Finder or the Dock get only `/usr/bin:/bin:/usr/sbin:/sbin`, so neither the core
//! nor the AI CLIs it launches would find anything the user installed.

use std::{
  io::{BufRead, BufReader},
  path::{Path, PathBuf},
  process::{Command, Stdio},
  sync::{mpsc, OnceLock},
  thread,
  time::Duration,
};

const MARK: &str = "__nexo_path__";
/** A shell start-up file that asks something or hangs must not block the app. */
const TIMEOUT: Duration = Duration::from_secs(5);

/// PATH for every program Nexo launches. The first call may run a shell: keep it off the main thread.
pub fn get() -> &'static str {
  static PATH: OnceLock<String> = OnceLock::new();
  PATH.get_or_init(|| {
    let own = std::env::var("PATH").unwrap_or_default();
    // Opened from a terminal: the PATH is already the user's, and an interactive shell could take over that terminal.
    let shell = if std::env::var_os("TERM").is_some() {
      None
    } else {
      let bin = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
      // Interactive first: many installers add their folder to .zshrc or .bashrc, which a login shell skips.
      ask(&bin, "-ilc", TIMEOUT).or_else(|| ask(&bin, "-lc", TIMEOUT))
    };
    let home = std::env::var("HOME").unwrap_or_default();
    let usual = format!("{home}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin");
    merge(&[&shell.unwrap_or_default(), &own, &usual])
  })
}

/// First program called `bin` on the user's PATH.
pub fn find(bin: &str) -> Option<PathBuf> {
  find_in(get(), bin)
}

fn find_in(path: &str, bin: &str) -> Option<PathBuf> {
  path.split(':').map(|dir| Path::new(dir).join(bin)).find(|p| is_program(p))
}

fn is_program(p: &Path) -> bool {
  let Ok(meta) = p.metadata() else { return false };
  #[cfg(unix)]
  {
    use std::os::unix::fs::PermissionsExt;
    meta.is_file() && meta.permissions().mode() & 0o111 != 0
  }
  #[cfg(not(unix))]
  meta.is_file()
}

/// Joins PATHs in order without repeats. Relative entries are dropped: they would look inside the user's repositories.
fn merge(paths: &[&str]) -> String {
  let mut out: Vec<&str> = vec![];
  for dir in paths.iter().flat_map(|p| p.split(':')) {
    if dir.starts_with('/') && !out.contains(&dir) {
      out.push(dir);
    }
  }
  out.join(":")
}

fn ask(shell: &str, flags: &str, timeout: Duration) -> Option<String> {
  // `printenv` instead of `$PATH`: fish prints its list with spaces. The marks skip whatever the start-up files print.
  let script = format!("echo {MARK}; /usr/bin/printenv PATH; echo {MARK}");
  let mut child = Command::new(shell)
    .args([flags, &script])
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::null())
    .spawn()
    .ok()?;
  let out = child.stdout.take()?;
  let (tx, rx) = mpsc::channel();
  thread::spawn(move || {
    // Stops at the answer: something left running by the start-up files may keep the pipe open.
    let mut lines = BufReader::new(out).lines().map_while(Result::ok).skip_while(|l| l.trim() != MARK).skip(1);
    let _ = tx.send(lines.next().filter(|l| l.contains('/')));
  });
  let answer = rx.recv_timeout(timeout).ok().flatten();
  let _ = child.kill();
  let _ = child.wait();
  answer
}

#[cfg(all(test, unix))]
mod tests {
  use super::*;
  use std::{fs, os::unix::fs::PermissionsExt, time::Instant};

  /// A fake shell that runs `body`; `$1` is the flags and `$2` the script.
  fn shell(name: &str, body: &str) -> PathBuf {
    let p = std::env::temp_dir().join(format!("nexo-shell-{}-{name}", std::process::id()));
    fs::write(&p, format!("#!/bin/sh\n{body}\n")).unwrap();
    fs::set_permissions(&p, fs::Permissions::from_mode(0o755)).unwrap();
    p
  }

  #[test]
  fn reads_the_path_past_what_the_startup_files_print() {
    let sh = shell("noisy", "echo Welcome; echo /not/this; export PATH=/a/bin:/b/bin; eval \"$2\"");
    assert_eq!(ask(sh.to_str().unwrap(), "-ilc", TIMEOUT).as_deref(), Some("/a/bin:/b/bin"));
    fs::remove_file(sh).unwrap();
  }

  #[test]
  fn a_shell_that_hangs_or_is_missing_gives_nothing() {
    let sh = shell("hang", "exec sleep 30");
    let start = Instant::now();
    assert_eq!(ask(sh.to_str().unwrap(), "-ilc", Duration::from_millis(200)), None);
    assert!(start.elapsed() < Duration::from_secs(5));
    assert_eq!(ask("/no/such/shell", "-ilc", TIMEOUT), None);
    fs::remove_file(sh).unwrap();
  }

  #[test]
  fn merges_in_order_without_repeats_or_relative_folders() {
    assert_eq!(merge(&["/a:/b:.:~/x:", "", "/b:/c"]), "/a:/b:/c");
  }

  #[test]
  fn finds_only_programs() {
    let sh = shell("prog", "");
    let dir = sh.parent().unwrap().to_str().unwrap();
    let name = sh.file_name().unwrap().to_str().unwrap();
    assert_eq!(find_in(&format!("/nope:{dir}"), name), Some(sh.clone()));
    fs::set_permissions(&sh, fs::Permissions::from_mode(0o644)).unwrap();
    assert_eq!(find_in(dir, name), None);
    fs::remove_file(sh).unwrap();
  }
}
