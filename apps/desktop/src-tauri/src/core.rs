//! Launches and supervises the Node orchestrator (ADR-0001).
//!
//! The shell only starts, watches and stops the process; all logic lives in
//! `packages/core`. The UI talks to it over WebSocket (ADR-0002).

use std::{
  collections::VecDeque,
  fs,
  io::{BufRead, BufReader, Write},
  net::{SocketAddr, TcpStream},
  path::{Path, PathBuf},
  process::{Child, Command, Stdio},
  sync::{Arc, Mutex},
  thread,
  time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

pub const PORT: u16 = 4317;
const LOG_TAIL: usize = 60;

#[derive(Clone, Serialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum CoreState {
  /** No project chosen yet. */
  NoRepo,
  Starting,
  Running,
  /** Another orchestrator already listens on the port (e.g. `pnpm core`). */
  External,
  Error,
  Stopped,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoreStatus {
  pub state: CoreState,
  pub repo: Option<String>,
  pub message: Option<String>,
  pub log_tail: Vec<String>,
  pub port: u16,
}

#[derive(Default, Serialize, Deserialize)]
struct Config {
  repo: Option<String>,
}

struct Inner {
  status: CoreStatus,
  child: Option<Child>,
  /** Holds the core and its agents; closing it ends them. */
  #[cfg(windows)]
  job: Option<crate::job::Job>,
  /** Bumped on every (re)start so a dying old process can't overwrite the new status. */
  generation: u64,
  log: VecDeque<String>,
}

#[derive(Clone)]
pub struct CoreManager {
  inner: Arc<Mutex<Inner>>,
}

pub fn hub_home() -> PathBuf {
  let home = crate::shell_path::home().unwrap_or_else(|| PathBuf::from("."));
  home.join(".hub-ia")
}

fn config_path() -> PathBuf {
  hub_home().join("config.json")
}

fn read_config() -> Config {
  fs::read_to_string(config_path())
    .ok()
    .and_then(|s| serde_json::from_str(&s).ok())
    .unwrap_or_default()
}

fn write_config(cfg: &Config) -> std::io::Result<()> {
  fs::create_dir_all(hub_home())?;
  fs::write(config_path(), serde_json::to_string_pretty(cfg).unwrap_or_default())
}

/// Monorepo root, known at build time (dev builds run from the checkout).
fn hub_root() -> PathBuf {
  let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..").canonicalize().unwrap_or_else(|_| PathBuf::from("."));
  crate::shell_path::plain(root)
}

fn find_node() -> Option<PathBuf> {
  std::env::var_os("HUB_NODE").map(PathBuf::from).or_else(|| crate::shell_path::find("node"))
}

fn port_open() -> bool {
  let addr: SocketAddr = ([127, 0, 0, 1], PORT).into();
  TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok()
}

impl CoreManager {
  pub fn new() -> Self {
    let repo = read_config().repo.filter(|r| Path::new(r).is_dir());
    let state = if repo.is_some() { CoreState::Stopped } else { CoreState::NoRepo };
    Self {
      inner: Arc::new(Mutex::new(Inner {
        status: CoreStatus { state, repo, message: None, log_tail: vec![], port: PORT },
        child: None,
        #[cfg(windows)]
        job: None,
        generation: 0,
        log: VecDeque::new(),
      })),
    }
  }

  pub fn status(&self) -> CoreStatus {
    let i = self.inner.lock().unwrap();
    CoreStatus { log_tail: i.log.iter().cloned().collect(), ..i.status.clone() }
  }

  fn set(&self, app: &AppHandle, generation: u64, state: CoreState, message: Option<String>) {
    let snapshot = {
      let mut i = self.inner.lock().unwrap();
      if i.generation != generation {
        return;
      }
      i.status.state = state;
      i.status.message = message;
      CoreStatus { log_tail: i.log.iter().cloned().collect(), ..i.status.clone() }
    };
    let _ = app.emit("core://status", snapshot);
  }

  fn push_log(&self, line: String) {
    let mut i = self.inner.lock().unwrap();
    if i.log.len() >= LOG_TAIL {
      i.log.pop_front();
    }
    i.log.push_back(line);
  }

  pub fn set_repo(&self, app: &AppHandle, repo: String) -> Result<CoreStatus, String> {
    if !Path::new(&repo).is_dir() {
      return Err(crate::i18n::fill(crate::i18n::tr().core_no_folder, &[&repo]));
    }
    write_config(&Config { repo: Some(repo.clone()) }).map_err(|e| e.to_string())?;
    self.stop();
    self.inner.lock().unwrap().status.repo = Some(repo);
    self.start(app);
    Ok(self.status())
  }

  /// Starts the orchestrator for the saved repo, unless one already runs on the port.
  pub fn start(&self, app: &AppHandle) {
    let (repo, generation) = {
      let mut i = self.inner.lock().unwrap();
      i.generation += 1;
      i.log.clear();
      (i.status.repo.clone(), i.generation)
    };
    let Some(repo) = repo else {
      self.set(app, generation, CoreState::NoRepo, None);
      return;
    };
    if port_open() {
      self.set(
        app,
        generation,
        CoreState::External,
        Some(crate::i18n::fill(crate::i18n::tr().core_port_in_use, &[&PORT.to_string()])),
      );
      return;
    }
    let Some(node) = find_node() else {
      self.set(app, generation, CoreState::Error, Some(crate::i18n::tr().core_no_node.into()));
      return;
    };
    // Packaged app: the bundled core in the app resources (scripts/package-core.mjs).
    // Dev build: the checkout's TypeScript sources through tsx.
    // (`tauri dev` also copies resources, so debug builds always use the sources.)
    let packaged = if cfg!(debug_assertions) {
      None
    } else {
      app.path().resource_dir().ok().map(|d| crate::shell_path::plain(d).join("core")).filter(|d| d.join("hub-core.mjs").exists())
    };
    let (core_dir, context_hub, entry): (PathBuf, PathBuf, Vec<String>) = match packaged {
      Some(dir) => (dir.clone(), dir.join("context-hub.mjs"), vec!["hub-core.mjs".into()]),
      None => {
        let root = hub_root();
        (
          root.join("packages/core"),
          root.join("packages/context-hub/dist/context-hub.mjs"),
          // `node --import tsx` keeps a single process (no tsx wrapper child).
          vec!["--import".into(), "tsx".into(), "src/bin.ts".into()],
        )
      }
    };
    if !context_hub.exists() {
      self.set(
        app,
        generation,
        CoreState::Error,
        Some(crate::i18n::tr().core_not_built.into()),
      );
      return;
    }

    self.set(app, generation, CoreState::Starting, None);
    let mut cmd = Command::new(node);
    cmd
      .current_dir(&core_dir)
      .args(&entry)
      .args(["--repo", &repo, "--port", &PORT.to_string()])
      // The core and the AI CLIs it launches look programs up here.
      .env("PATH", crate::shell_path::get())
      .env("HUB_CONTEXT_HUB", &context_hub)
      .env("HUB_PARENT_PID", std::process::id().to_string())
      .stdin(Stdio::null())
      .stdout(Stdio::piped())
      .stderr(Stdio::piped());
    #[cfg(unix)]
    {
      use std::os::unix::process::CommandExt;
      // Own process group, so stopping also stops the agent CLIs it launched.
      cmd.process_group(0);
    }
    #[cfg(windows)]
    {
      use std::os::windows::process::CommandExt;
      const CREATE_NO_WINDOW: u32 = 0x0800_0000;
      // The agents inherit this hidden console, so none of them opens a window.
      cmd
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::piped())
        .env("HUB_STOP_ON_STDIN_END", "1")
        .env("NoDefaultCurrentDirectoryInExePath", "1");
    }
    let mut child = match cmd.spawn() {
      Ok(c) => c,
      Err(e) => {
        self.set(app, generation, CoreState::Error, Some(crate::i18n::fill(crate::i18n::tr().core_launch_failed, &[&e.to_string()])));
        return;
      }
    };

    #[cfg(windows)]
    match crate::job::Job::new().and_then(|j| j.add(&child).map(|()| j)) {
      Ok(job) => self.inner.lock().unwrap().job = Some(job),
      Err(e) => log::warn!("no job object for the core: {e}"),
    }

    let _ = fs::create_dir_all(hub_home().join("logs"));
    let log_file = Arc::new(Mutex::new(
      fs::OpenOptions::new().create(true).append(true).open(hub_home().join("logs/core.log")).ok(),
    ));

    for stream in [child.stdout.take().map(|s| Box::new(s) as Box<dyn std::io::Read + Send>), child.stderr.take().map(|s| Box::new(s) as Box<dyn std::io::Read + Send>)]
      .into_iter()
      .flatten()
    {
      let me = self.clone();
      let app = app.clone();
      let log_file = log_file.clone();
      thread::spawn(move || {
        for line in BufReader::new(stream).lines().map_while(Result::ok) {
          if let Some(f) = log_file.lock().unwrap().as_mut() {
            let _ = writeln!(f, "{line}");
          }
          let ready = line.starts_with("hub core ·");
          me.push_log(line);
          if ready {
            me.set(&app, generation, CoreState::Running, None);
          }
        }
      });
    }

    self.inner.lock().unwrap().child = Some(child);

    // Watch for the process to exit.
    let me = self.clone();
    let app = app.clone();
    thread::spawn(move || loop {
      thread::sleep(Duration::from_millis(500));
      let exited = {
        let mut i = me.inner.lock().unwrap();
        if i.generation != generation {
          return;
        }
        match i.child.as_mut().map(|c| c.try_wait()) {
          Some(Ok(Some(status))) => {
            i.child = None;
            Some(status)
          }
          Some(Ok(None)) => None,
          _ => return,
        }
      };
      if let Some(status) = exited {
        me.set(&app, generation, CoreState::Error, Some(crate::i18n::fill(crate::i18n::tr().core_stopped, &[&status.to_string()])));
        return;
      }
    });
  }

  /// Stops the orchestrator and every agent it launched (SIGTERM to the group).
  pub fn stop(&self) {
    #[cfg(windows)]
    let job = self.inner.lock().unwrap().job.take();
    let child = {
      let mut i = self.inner.lock().unwrap();
      i.generation += 1;
      i.status.state = CoreState::Stopped;
      i.child.take()
    };
    if let Some(mut child) = child {
      #[cfg(unix)]
      {
        let _ = Command::new("kill").args(["-TERM", &format!("-{}", child.id())]).status();
        for _ in 0..20 {
          if matches!(child.try_wait(), Ok(Some(_))) {
            return;
          }
          thread::sleep(Duration::from_millis(100));
        }
      }
      #[cfg(windows)]
      {
        drop(child.stdin.take()); // Asks the core to close.
        for _ in 0..20 {
          if matches!(child.try_wait(), Ok(Some(_))) {
            break;
          }
          thread::sleep(Duration::from_millis(100));
        }
        if let Some(job) = &job {
          job.kill(); // Agents that are still running.
        }
      }
      let _ = child.kill();
      let _ = child.wait();
    }
  }
}
