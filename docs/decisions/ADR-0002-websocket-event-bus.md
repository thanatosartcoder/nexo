# ADR-0002 · Bus de eventos por WebSocket local

**Estado:** aceptada (2026-12-14)

**Decisión.** El orquestador emite `HubEvent` (`packages/shared/src/events.ts`) y recibe `HubCommand` por un WebSocket en `127.0.0.1:4317`. La UI usa la interfaz `HubTransport`. Si no hay servidor, cae a un `FakeCore` dentro del proceso.

**Por qué.** El mismo bus sirve a la UI, a la ventana de la bandeja y a los tests. Además, la UI se puede desarrollar en el navegador sin Tauri.

**Pendiente (Fase 1).** Tauri pasará el puerto y un token efímero al webview. El servidor solo aceptará conexiones con ese token.
