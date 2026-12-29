//! Tray, menu and command error texts in Spanish and English (Fase 18 §3.4).
use std::sync::atomic::{AtomicU8, Ordering};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Lang {
  Es,
  En,
}

// Some texts are platform-specific: each is read on only one OS, so the other build sees it as dead.
#[allow(dead_code)]
pub struct Texts {
  pub no_tasks: &'static str,
  pub open: &'static str,
  pub quick_capture: &'static str,
  pub quotas: &'static str,
  pub pause_all: &'static str,
  pub quit: &'static str,
  pub tooltip: &'static str,
  pub tooltip_alert: &'static str,
  pub quotas_title: &'static str,
  pub quick_capture_title: &'static str,
  pub no_token: &'static str,
  pub worktree_missing: &'static str,
  pub worktree_outside: &'static str,
  pub file_missing: &'static str,
  pub file_outside: &'static str,
  pub open_terminal_failed: &'static str,
  pub no_terminal: &'static str,
  pub open_failed: &'static str,
  pub editor_not_found: &'static str,
  pub no_editor: &'static str,
  pub shortcut_internal: &'static str,
  pub shortcut_invalid: &'static str,
  pub shortcut_register_failed: &'static str,
  pub core_no_folder: &'static str,
  pub core_port_in_use: &'static str,
  pub core_no_node: &'static str,
  pub core_not_built: &'static str,
  pub core_launch_failed: &'static str,
  pub core_stopped: &'static str,
}

/// Templates use `{0}`/`{1}` and are filled with `fill`.
pub const ES: Texts = Texts {
  no_tasks: "Sin tareas en curso",
  open: "Abrir Nexo",
  quick_capture: "Captura rápida",
  quotas: "Cuotas y uso",
  pause_all: "Pausar todo",
  quit: "Salir",
  tooltip: "Nexo · Cuotas",
  tooltip_alert: "Nexo · Cuota por encima del 90 %",
  quotas_title: "Nexo · Cuotas",
  quick_capture_title: "Nexo · Captura rápida",
  no_token: "El núcleo todavía no creó su token.",
  worktree_missing: "Ese worktree ya no existe en disco.",
  file_missing: "Ese archivo ya no está en la carpeta de la tarea.",
  file_outside: "Solo se pueden abrir archivos de la carpeta de la tarea.",
  worktree_outside: "Solo se pueden abrir worktrees dentro de .hub/worktrees.",
  open_terminal_failed: "No se pudo abrir Terminal: {0}",
  no_terminal: "No encontré ninguna terminal instalada.",
  open_failed: "No se pudo abrir «{0}»: {1}",
  editor_not_found: "No encontré el editor «{0}». Revisa su comando en Ajustes.",
  no_editor: "No encontré ningún editor instalado (VS Code, Cursor, Antigravity IDE…). Configura uno en Ajustes.",
  shortcut_internal: "Error interno al actualizar atajo.",
  shortcut_invalid: "Atajo no válido: «{0}». Usa formato como CommandOrControl+Alt+N o Alt+Shift+N.",
  shortcut_register_failed: "No se pudo registrar el atajo «{0}» (puede estar en uso por otra app): {1}",
  core_no_folder: "No existe la carpeta {0}",
  core_port_in_use: "Ya hay un orquestador en el puerto {0}; Nexo lo usa en lugar de lanzar otro.",
  core_no_node: "No encuentro Node.js. Instálalo o define HUB_NODE.",
  core_not_built: "Falta compilar el Context Hub: pnpm --filter @hub/context-hub build",
  core_launch_failed: "No pude lanzar el orquestador: {0}",
  core_stopped: "El orquestador se detuvo ({0}).",
};

pub const EN: Texts = Texts {
  no_tasks: "No tasks running",
  open: "Open Nexo",
  quick_capture: "Quick capture",
  quotas: "Quotas and usage",
  pause_all: "Pause all",
  quit: "Quit",
  tooltip: "Nexo · Quotas",
  tooltip_alert: "Nexo · Quota above 90 %",
  quotas_title: "Nexo · Quotas",
  quick_capture_title: "Nexo · Quick capture",
  no_token: "The core has not created its token yet.",
  worktree_missing: "That worktree no longer exists on disk.",
  file_missing: "That file is no longer in the task's folder.",
  file_outside: "Only files in the task's folder can be opened.",
  worktree_outside: "Only worktrees inside .hub/worktrees can be opened.",
  open_terminal_failed: "Could not open Terminal: {0}",
  no_terminal: "No installed terminal was found.",
  open_failed: "Could not open “{0}”: {1}",
  editor_not_found: "Editor “{0}” was not found. Check its command in Settings.",
  no_editor: "No installed editor was found (VS Code, Cursor, Antigravity IDE…). Set one in Settings.",
  shortcut_internal: "Internal error while updating the shortcut.",
  shortcut_invalid: "Invalid shortcut: “{0}”. Use a format like CommandOrControl+Alt+N or Alt+Shift+N.",
  shortcut_register_failed: "Could not register the shortcut “{0}” (another app may be using it): {1}",
  core_no_folder: "The folder {0} does not exist",
  core_port_in_use: "An orchestrator is already running on port {0}; Nexo is using it instead of starting another.",
  core_no_node: "Node.js was not found. Install it or set HUB_NODE.",
  core_not_built: "The Context Hub is not built yet: pnpm --filter @hub/context-hub build",
  core_launch_failed: "Could not start the orchestrator: {0}",
  core_stopped: "The orchestrator stopped ({0}).",
};

static LANG: AtomicU8 = AtomicU8::new(0);

/// Same rule as the desktop: a tag starting with `es` is Spanish, anything else (or none) English.
pub fn from_tag(tag: Option<&str>) -> Lang {
  match tag {
    Some(t) if t.to_ascii_lowercase().starts_with("es") => Lang::Es,
    _ => Lang::En,
  }
}

pub fn init_from_system() {
  set(from_tag(sys_locale::get_locale().as_deref()));
}

pub fn set(lang: Lang) {
  LANG.store(if lang == Lang::Es { 0 } else { 1 }, Ordering::Relaxed);
}

pub fn tr() -> &'static Texts {
  if LANG.load(Ordering::Relaxed) == 0 { &ES } else { &EN }
}

pub fn fill(template: &str, args: &[&str]) -> String {
  args.iter().enumerate().fold(template.to_string(), |acc, (i, a)| acc.replace(&format!("{{{i}}}"), a))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn maps_tags_like_the_desktop() {
    assert_eq!(from_tag(Some("es-ES")), Lang::Es);
    assert_eq!(from_tag(Some("ES")), Lang::Es);
    assert_eq!(from_tag(Some("en-US")), Lang::En);
    assert_eq!(from_tag(Some("fr")), Lang::En);
    assert_eq!(from_tag(None), Lang::En);
  }

  #[test]
  fn fills_positional_args() {
    assert_eq!(fill("No se pudo abrir «{0}»: {1}", &["zed", "x"]), "No se pudo abrir «zed»: x");
  }
}
