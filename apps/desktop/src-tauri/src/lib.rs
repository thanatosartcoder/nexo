mod core;
mod editor;
mod i18n;
#[cfg(windows)]
mod job;
mod shell_path;

use core::{CoreManager, CoreStatus};
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{
  image::Image,
  menu::{Menu, MenuItem, PredefinedMenuItem},
  tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
  AppHandle, Emitter, Manager, PhysicalPosition, Rect, RunEvent, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
#[cfg(desktop)]
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

#[derive(Clone, Default)]
struct TrayPrefs {
  minimize_to_tray: Arc<AtomicBool>,
}

#[derive(Clone, Default)]
struct ShortcutPrefs {
  current: Arc<Mutex<Option<String>>>,
}

const DEFAULT_QUICK_SHORTCUT: &str = "CommandOrControl+Alt+N";

#[tauri::command]
fn tray_set_minimize(prefs: State<'_, TrayPrefs>, enabled: bool) {
  prefs.minimize_to_tray.store(enabled, Ordering::Relaxed);
}

const TRAY_NORMAL_PNG: &[u8] = include_bytes!("../icons/tray.png");
const TRAY_ALERT_PNG: &[u8] = include_bytes!("../icons/tray-alert.png");

/// Loads the crisp transparent Nexo knot glyph for the macOS menu bar (normal template or alert with red dot).
fn tray_glyph(alert: bool) -> Option<Image<'static>> {
  let bytes = if alert { TRAY_ALERT_PNG } else { TRAY_NORMAL_PNG };
  Image::from_bytes(bytes).ok().map(|img| img.to_owned())
}

#[tauri::command]
fn tray_update(app: AppHandle, quotas: Vec<String>, active_tasks: Vec<String>, alert: bool) -> Result<(), String> {
  let Some(tray) = app.tray_by_id("hub-ia") else {
    return Ok(());
  };
  let menu = Menu::new(&app).map_err(|e| e.to_string())?;
  if !quotas.is_empty() {
    for (i, line) in quotas.iter().enumerate() {
      let item = MenuItem::with_id(&app, format!("q-{i}"), line, false, None::<&str>).map_err(|e| e.to_string())?;
      menu.append(&item).map_err(|e| e.to_string())?;
    }
    let sep = PredefinedMenuItem::separator(&app).map_err(|e| e.to_string())?;
    menu.append(&sep).map_err(|e| e.to_string())?;
  }
  if active_tasks.is_empty() {
    let none = MenuItem::with_id(&app, "t-none", i18n::tr().no_tasks, false, None::<&str>).map_err(|e| e.to_string())?;
    menu.append(&none).map_err(|e| e.to_string())?;
  } else {
    for (i, line) in active_tasks.iter().take(6).enumerate() {
      let item = MenuItem::with_id(&app, format!("t-{i}"), line, false, None::<&str>).map_err(|e| e.to_string())?;
      menu.append(&item).map_err(|e| e.to_string())?;
    }
  }
  let sep2 = PredefinedMenuItem::separator(&app).map_err(|e| e.to_string())?;
  let open = MenuItem::with_id(&app, "open", i18n::tr().open, true, None::<&str>).map_err(|e| e.to_string())?;
  let quick_cap = MenuItem::with_id(&app, "quick-capture", i18n::tr().quick_capture, true, None::<&str>).map_err(|e| e.to_string())?;
  let quotas_win = MenuItem::with_id(&app, "quotas", i18n::tr().quotas, true, None::<&str>).map_err(|e| e.to_string())?;
  let pause_all = MenuItem::with_id(&app, "pause-all", i18n::tr().pause_all, !active_tasks.is_empty(), None::<&str>).map_err(|e| e.to_string())?;
  let quit = MenuItem::with_id(&app, "quit", i18n::tr().quit, true, None::<&str>).map_err(|e| e.to_string())?;
  menu.append_items(&[&sep2, &open, &quick_cap, &quotas_win, &pause_all, &quit]).map_err(|e| e.to_string())?;
  tray.set_menu(Some(menu)).map_err(|e| e.to_string())?;

  if alert {
    if let Some(icon) = tray_glyph(true) {
      let _ = tray.set_icon(Some(icon));
    }
    let _ = tray.set_tooltip(Some(i18n::tr().tooltip_alert));
  } else {
    if let Some(icon) = tray_glyph(false) {
      let _ = tray.set_icon_templated(Some(icon));
    }
    let _ = tray.set_tooltip(Some(i18n::tr().tooltip));
  }
  Ok(())
}

/// The secret the core writes to ~/.hub-ia/core-token (ADR-0012); the UI needs it to connect.
#[tauri::command]
fn core_token() -> Result<String, String> {
  std::fs::read_to_string(core::hub_home().join("core-token"))
    .map(|t| t.trim().to_string())
    .map_err(|_| i18n::tr().no_token.to_string())
}

#[tauri::command]
fn core_status(core: State<'_, CoreManager>) -> CoreStatus {
  core.status()
}

// Stopping waits for the old process and starting may run a login shell: keep both off the IPC thread.
#[tauri::command]
async fn core_set_repo(app: AppHandle, repo: String) -> Result<CoreStatus, String> {
  let core = app.state::<CoreManager>().inner().clone();
  tauri::async_runtime::spawn_blocking(move || core.set_repo(&app, repo))
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn core_restart(app: AppHandle) -> Result<CoreStatus, String> {
  let core = app.state::<CoreManager>().inner().clone();
  tauri::async_runtime::spawn_blocking(move || {
    core.stop();
    core.start(&app);
    core.status()
  })
  .await
  .map_err(|e| e.to_string())
}

fn find_cli(bin: &str) -> Option<PathBuf> {
  if bin.contains(['/', '\\']) {
    let p = PathBuf::from(bin);
    return p.exists().then_some(p);
  }
  if !bin.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')) {
    return None;
  }
  shell_path::find(bin)
}

/// Opens a Hub IA worktree in the user's editor or Terminal (Fase 7.2, 9.4).
/// Strictly limited to directories directly inside `<repo>/.hub/worktrees/*`
/// of an initialized Hub IA repository (works across all open repos in the Workspace).
// Looking up a command may run a login shell: keep it off the IPC thread.
#[tauri::command]
async fn open_path(path: String, app: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || open_worktree(&path, &app))
    .await
    .map_err(|e| e.to_string())?
}

/// The canonical path of a Nexo worktree, or an error when `path` is anything else.
fn worktree_dir(path: &str) -> Result<PathBuf, String> {
  let target = std::fs::canonicalize(path).map_err(|_| i18n::tr().worktree_missing.to_string())?;
  let worktrees_dir = target
    .parent()
    .filter(|p| p.file_name().and_then(|n| n.to_str()) == Some("worktrees"))
    .ok_or_else(|| i18n::tr().worktree_outside.to_string())?;
  let hub_dir = worktrees_dir
    .parent()
    .filter(|p| p.file_name().and_then(|n| n.to_str()) == Some(".hub"))
    .ok_or_else(|| i18n::tr().worktree_outside.to_string())?;
  if !target.is_dir() || !hub_dir.join("hub.sqlite").exists() {
    return Err(i18n::tr().worktree_outside.to_string());
  }
  Ok(target)
}

/// A file inside a Nexo worktree. Both paths are canonical, so `..` and symlinks can't lead out of it.
fn worktree_file(worktree: &str, file: &str) -> Result<PathBuf, String> {
  let dir = worktree_dir(worktree)?;
  let target = std::fs::canonicalize(dir.join(file)).map_err(|_| i18n::tr().file_missing.to_string())?;
  if !target.starts_with(&dir) || !target.is_file() {
    return Err(i18n::tr().file_outside.to_string());
  }
  Ok(target)
}

/// Opens one file of a worktree in the user's editor.
#[tauri::command]
async fn open_worktree_file(worktree: String, file: String, app: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || editor::open(app.trim(), &shell_path::plain(worktree_file(&worktree, &file)?)))
    .await
    .map_err(|e| e.to_string())?
}

fn open_worktree(path: &str, app: &str) -> Result<(), String> {
  let target = shell_path::plain(worktree_dir(path)?);

  if app == "terminal" {
    #[cfg(target_os = "macos")]
    {
      Command::new("open")
        .args(["-a", "Terminal"])
        .arg(&target)
        .spawn()
        .map_err(|e| i18n::fill(i18n::tr().open_terminal_failed, &[&e.to_string()]))?;
      return Ok(());
    }
    #[cfg(windows)]
    {
      use std::os::windows::process::CommandExt;
      const CREATE_NEW_CONSOLE: u32 = 0x10;
      if let Some(wt) = find_cli("wt") {
        if Command::new(wt).arg("-d").arg(&target).spawn().is_ok() {
          return Ok(());
        }
      }
      let root = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| r"C:\Windows".into());
      Command::new(root.join(r"System32\WindowsPowerShell\v1.0\powershell.exe"))
        .current_dir(&target)
        .creation_flags(CREATE_NEW_CONSOLE)
        .spawn()
        .map_err(|e| i18n::fill(i18n::tr().open_terminal_failed, &[&e.to_string()]))?;
      return Ok(());
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
      for bin in ["x-terminal-emulator", "gnome-terminal", "konsole", "alacritty"] {
        if let Some(p) = find_cli(bin) {
          Command::new(p).current_dir(&target).spawn().map_err(|e| e.to_string())?;
          return Ok(());
        }
      }
      return Err(i18n::tr().no_terminal.to_string());
    }
  }

  let requested = app.trim();
  editor::open(if requested == "editor" { "" } else { requested }, &target)
}

/// Label of the menu-bar / tray window with the quota view (SPEC Fase 2 #6).
const QUOTAS: &str = "cuotas";
const QUOTAS_W: f64 = 400.0;
const QUOTAS_H: f64 = 560.0;

/// Places the window under the tray icon (macOS menu bar) or above it (taskbar at the bottom).
fn place(window: &WebviewWindow, anchor: Option<Rect>) -> tauri::Result<()> {
  let Some(rect) = anchor else { return Ok(()) };
  let scale = window.scale_factor()?;
  let pos = rect.position.to_physical::<f64>(scale);
  let size = rect.size.to_physical::<f64>(scale);
  let (w, h) = (QUOTAS_W * scale, QUOTAS_H * scale);
  let x = (pos.x + size.width / 2.0 - w / 2.0).max(0.0);
  let y = if pos.y < 200.0 { pos.y + size.height + 6.0 } else { pos.y - h - 6.0 };
  window.set_position(PhysicalPosition::new(x, y))
}

fn toggle_quotas(app: &AppHandle, anchor: Option<Rect>) -> tauri::Result<()> {
  if let Some(window) = app.get_webview_window(QUOTAS) {
    if window.is_visible()? {
      return window.hide();
    }
    place(&window, anchor)?;
    window.show()?;
    return window.set_focus();
  }
  let window = WebviewWindowBuilder::new(app, QUOTAS, WebviewUrl::App("index.html?view=cuotas".into()))
    .title(i18n::tr().quotas_title)
    .inner_size(QUOTAS_W, QUOTAS_H)
    .resizable(false)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(false)
    .background_color(tauri::window::Color(0x1C, 0x15, 0x11, 0xFF))
    .build()?;
  // Behaves like a menu-bar popover: it goes away when it loses focus.
  let handle = window.clone();
  window.on_window_event(move |event| {
    if let WindowEvent::Focused(false) = event {
      let _ = handle.hide();
    }
  });
  place(&window, anchor)?;
  window.show()?;
  window.set_focus()
}

/// Floating system-wide Quick Capture window (Plan 4, Fase 14.1).
const QUICK_CAPTURE: &str = "quick-capture";
const QUICK_W: f64 = 540.0;
const QUICK_H: f64 = 440.0;

fn show_quick_capture(app: &AppHandle, toggle: bool) -> tauri::Result<()> {
  if let Some(window) = app.get_webview_window(QUICK_CAPTURE) {
    if toggle && window.is_visible()? {
      return window.hide();
    }
    let _ = window.center();
    window.show()?;
    window.set_focus()?;
    let _ = window.emit("quick-capture:open", ());
    return Ok(());
  }
  let window = WebviewWindowBuilder::new(app, QUICK_CAPTURE, WebviewUrl::App("index.html?view=quick-capture".into()))
    .title(i18n::tr().quick_capture_title)
    .inner_size(QUICK_W, QUICK_H)
    .resizable(false)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .center()
    .visible(false)
    .background_color(tauri::window::Color(0x1C, 0x15, 0x11, 0xFF))
    .build()?;
  let handle = window.clone();
  window.on_window_event(move |event| {
    if let WindowEvent::Focused(false) = event {
      let _ = handle.hide();
    }
  });
  let _ = window.center();
  window.show()?;
  window.set_focus()?;
  let _ = window.emit("quick-capture:open", ());
  Ok(())
}

#[tauri::command]
fn quick_capture_open(app: AppHandle) -> Result<(), String> {
  show_quick_capture(&app, false).map_err(|e| e.to_string())
}

#[tauri::command]
fn quick_capture_hide(app: AppHandle) -> Result<(), String> {
  if let Some(window) = app.get_webview_window(QUICK_CAPTURE) {
    window.hide().map_err(|e| e.to_string())?;
  }
  Ok(())
}

/// The desktop owns the language choice; the tray and command errors follow it (Fase 18 §3.4).
#[tauri::command]
fn set_locale(locale: String) {
  i18n::set(i18n::from_tag(Some(&locale)));
}

#[tauri::command]
fn focus_main(app: AppHandle) {
  show_main(&app);
}

#[cfg(desktop)]
fn apply_global_shortcut(app: &AppHandle, prefs: &ShortcutPrefs, raw: &str) -> Result<(), String> {
  let mut guard = prefs.current.lock().map_err(|_| i18n::tr().shortcut_internal.to_string())?;
  let trimmed = raw.trim();
  if guard.as_deref() == Some(trimmed) || (trimmed.is_empty() && guard.is_none()) {
    return Ok(());
  }
  if let Some(prev) = guard.take() {
    if let Ok(prev_sc) = prev.parse::<Shortcut>() {
      let _ = app.global_shortcut().unregister(prev_sc);
    }
  }
  if trimmed.is_empty() {
    return Ok(());
  }
  let parsed = trimmed
    .parse::<Shortcut>()
    .map_err(|_| i18n::fill(i18n::tr().shortcut_invalid, &[trimmed]))?;
  app
    .global_shortcut()
    .register(parsed)
    .map_err(|e| i18n::fill(i18n::tr().shortcut_register_failed, &[trimmed, &e.to_string()]))?;
  *guard = Some(trimmed.to_string());
  Ok(())
}

#[tauri::command]
fn shortcut_set(app: AppHandle, prefs: State<'_, ShortcutPrefs>, shortcut: String) -> Result<(), String> {
  #[cfg(desktop)]
  {
    return apply_global_shortcut(&app, &prefs, &shortcut);
  }
  #[cfg(not(desktop))]
  {
    let _ = (app, prefs, shortcut);
    Ok(())
  }
}

fn show_main(app: &AppHandle) {
  if let Some(main) = app.get_webview_window("main") {
    let _ = main.unminimize();
    let _ = main.show();
    let _ = main.set_focus();
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let core = CoreManager::new();
  let tray_prefs = TrayPrefs::default();
  let shortcut_prefs = ShortcutPrefs::default();
  let close_prefs = tray_prefs.clone();
  let setup_shortcuts = shortcut_prefs.clone();
  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_notification::init())
    .manage(core.clone())
    .manage(tray_prefs)
    .manage(shortcut_prefs)
    .invoke_handler(tauri::generate_handler![
      core_status,
      core_set_repo,
      core_restart,
      core_token,
      open_path,
      open_worktree_file,
      tray_update,
      tray_set_minimize,
      shortcut_set,
      quick_capture_open,
      quick_capture_hide,
      focus_main,
      set_locale
    ])
    .setup(move |app| {
      i18n::init_from_system();
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }

      #[cfg(desktop)]
      {
        app.handle().plugin(
          tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, _shortcut, event| {
              if event.state() == ShortcutState::Pressed {
                let _ = show_quick_capture(app, true);
              }
            })
            .build(),
        )?;
        if let Err(err) = apply_global_shortcut(app.handle(), &setup_shortcuts, DEFAULT_QUICK_SHORTCUT) {
          log::warn!("Global shortcut init skipped: {err}");
        }
      }

      if let Some(main) = app.get_webview_window("main") {
        let hide_flag = close_prefs.minimize_to_tray.clone();
        let main_handle = main.clone();
        main.on_window_event(move |event| {
          if let WindowEvent::CloseRequested { api, .. } = event {
            if hide_flag.load(Ordering::Relaxed) {
              api.prevent_close();
              let _ = main_handle.hide();
            }
          }
        });
      }

      let open = MenuItem::with_id(app, "open", i18n::tr().open, true, None::<&str>)?;
      let quick_cap = MenuItem::with_id(app, "quick-capture", i18n::tr().quick_capture, true, None::<&str>)?;
      let quotas = MenuItem::with_id(app, "quotas", i18n::tr().quotas, true, None::<&str>)?;
      let pause_all = MenuItem::with_id(app, "pause-all", i18n::tr().pause_all, false, None::<&str>)?;
      let quit = MenuItem::with_id(app, "quit", i18n::tr().quit, true, None::<&str>)?;
      let menu = Menu::with_items(app, &[&open, &quick_cap, &quotas, &pause_all, &quit])?;

      let mut tray = TrayIconBuilder::with_id("hub-ia")
        .tooltip(i18n::tr().tooltip)
        .menu(&menu)
        // Left click opens the quota popover; right click shows the menu.
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
          "open" => show_main(app),
          "quick-capture" => {
            let _ = show_quick_capture(app, false);
          }
          "quotas" => {
            let _ = toggle_quotas(app, None);
          }
          "pause-all" => {
            let _ = app.emit("tray:pause-all", ());
          }
          "quit" => app.exit(0),
          _ => {}
        })
        .on_tray_icon_event(|tray, event| {
          if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, rect, .. } = event {
            let _ = toggle_quotas(tray.app_handle(), Some(rect));
          }
        });
      if let Some(icon) = tray_glyph(false) {
        tray = tray.icon_templated(icon);
      }
      tray.build(app)?;

      // Launch the orchestrator off the main thread (finding node runs a login shell).
      let handle = app.handle().clone();
      let core = app.state::<CoreManager>().inner().clone();
      std::thread::spawn(move || core.start(&handle));
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while building tauri application")
    .run(move |_app, event| {
      if let RunEvent::Exit = event {
        core.stop();
      }
    });
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn only_files_inside_the_worktree_open() {
    let repo = std::env::temp_dir().join(format!("nexo-open-{}", std::process::id()));
    let wt = repo.join(".hub/worktrees/t1");
    std::fs::create_dir_all(wt.join("src")).unwrap();
    std::fs::write(repo.join(".hub/hub.sqlite"), "").unwrap();
    std::fs::write(repo.join("secret.txt"), "").unwrap();
    std::fs::write(wt.join("src/a.ts"), "").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(repo.join("secret.txt"), wt.join("link.txt")).unwrap();
    let dir = wt.to_string_lossy().to_string();

    assert!(worktree_file(&dir, "src/a.ts").unwrap().ends_with("src/a.ts"));
    // Creating symlinks on Windows needs special rights.
    #[cfg(unix)]
    assert!(worktree_file(&dir, "link.txt").is_err());
    for bad in ["../../../secret.txt", "/etc/hosts", "src", "missing.ts"] {
      assert!(worktree_file(&dir, bad).is_err(), "{bad}");
    }
    assert!(worktree_file(&repo.to_string_lossy(), "secret.txt").is_err());
    std::fs::remove_dir_all(&repo).unwrap();
  }
}
