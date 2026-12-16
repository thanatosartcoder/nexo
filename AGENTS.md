# Instrucciones para Agentes — Nexo (`hub-ia`)

## Convenciones del repositorio
- **Nombre visible de la app:** `Nexo` (mantener rutas internas `~/.hub-ia`, `.hub/`, `hub/<taskId>` sin cambiar).
- **Idioma:** texto de interfaz, documentación (`docs/`) y respuestas al usuario en **español**; identificadores de código, comentarios y mensajes de commit en **inglés**.
- **Arquitectura y decisiones:** consultar `docs/SPEC.md`, `docs/PLAN.md`, `docs/PLAN-2.md`, `docs/PLAN-3-DRILLDOWN.md` y `docs/decisions/`.

## Regla obligatoria de rendimiento tras cada feature
Después de implementar **cualquier nueva feature o cambio relevante** en UI, WebGL, estado, IPC o core, **debes leer y aplicar** [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md) antes de cerrar la tarea:

1. Revisar que no se introduzcan parpadeos en popovers/menús sobre el `<Canvas>` WebGL (usar `bg-panel-solid` + `animate-[menu-in_.11s_ease-out]`, nunca `animate-[pop_...]` ni `backdrop-blur-*` redundante).
2. Verificar selectores estables en Zustand (`useHub`), `React.lazy` en pantallas/modales nuevos, `React.memo` en nodos 3D repetidos, batching en streams frecuentes, deduplicación de `invoke(...)` a Tauri y transacciones SQLite en escrituras en lote.
3. Ejecutar y reportar el resultado de:
   ```bash
   pnpm --filter @hub/desktop build
   pnpm test && pnpm typecheck
   ```
   Confirmando que `dist/assets/index-*.js` se mantiene dentro del presupuesto (`<= 450 kB`) y sin regresiones.
