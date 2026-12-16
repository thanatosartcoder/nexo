# ADR-0023 · Notificaciones del sistema, paleta ⌘K y barra de menús

## Contexto
Plan 2, Fase 9.1–9.3. Cuando los agentes trabajan en segundo plano, el usuario necesita enterarse de hitos sin estar mirando la ventana, moverse por toda la app desde el teclado y consultar cuotas o pausar trabajo desde la barra de menús.

## Decisión
- **Notificaciones del sistema (9.1):**
  - Se integra `tauri-plugin-notification` en el shell de escritorio (con fallback a la API Web `Notification` en navegador).
  - Solo se notifica cuando la ventana **no está activa** (`!document.hasFocus()`).
  - Seis tipos configurables en Ajustes (`settings.notifications`): flujo terminado, aprobación pendiente, cuota agotada, cuota recuperada con trabajo esperando, tests en rojo y PR/CI detectado.
  - El permiso del sistema siempre lo solicita explícitamente el usuario desde Ajustes; nunca se aprueba ni se fuerza automáticamente.
- **Paleta de comandos `⌘K` (9.2):**
  - `CommandPalette.tsx` sustituye el atajo previo de `⌘K` (que solo enfocaba la caja de nueva tarea) por una paleta navegable por teclado (`↑↓`, `↵`, `Esc`) que busca acciones, secciones, tareas, flujos y worktrees, mostrando primero las acciones recientes (`localStorage`) y permitiendo crear una tarea directa con el texto escrito.
  - Es solo interfaz: cada acción reutiliza comandos existentes del núcleo.
- **Icono en la barra de menús (9.3):**
  - El menú del icono `hub-ia` se actualiza en vivo (`tray_update`) con las cuotas de 5 h y 7 días de Claude y Gemini, las tareas en curso con su paso actual, «Abrir Hub IA» y «Pausar todo» (emite `tray:pause-all`).
  - Cuando algún proveedor supera el 90 %, el icono cambia a tono de alerta roja y actualiza el tooltip.
  - La opción «Al cerrar la ventana, dejar Hub IA en la barra de menús» (`settings.minimizeToTray` → `tray_set_minimize`) intercepta `CloseRequested` y oculta la ventana en lugar de salir.

## Consecuencias
- El usuario puede cerrar la ventana principal y dejar flujos corriendo en segundo plano con visibilidad en la barra de menús y alertas cuando se necesite su aprobación o atención.
