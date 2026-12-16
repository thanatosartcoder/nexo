# ADR-0001 · Tauri 2 + sidecar Node/TS

**Estado:** aceptada (2026-12-14)

**Contexto.** La app necesita PTY por cada ejecución de CLI, SQLite + sqlite-vec y un servidor MCP. Todo ese ecosistema es más cómodo en TypeScript, que es el stack del autor.

**Decisión.** Tauri 2 queda como shell: ventana, bandeja y lanzar el sidecar. Toda la lógica (orquestador, adaptadores, Context Hub) vive en un sidecar Node/TS que usa `node-pty`.

**Consecuencias.** Rust se queda en lo mínimo. El sidecar hay que empaquetarlo (`bun build --compile` o similar) en la Fase 1. Si eso falla, el plan B es Electron sin tocar `packages/*`.

**Actualización (2026-12-14).** En desarrollo, la shell lanza `node --import tsx packages/core/src/bin.ts` desde el checkout (`src-tauri/src/core.rs`):
- Busca `node` con un shell de login, porque las apps GUI de macOS no heredan el PATH; también se puede fijar con `HUB_NODE`.
- El proceso va en su propio grupo, así que al detenerlo se detienen también los CLIs de agentes.
- Si la app muere sin cerrar, el núcleo lo detecta con `HUB_PARENT_PID` y sale solo.

Empaquetar el núcleo como binario autónomo para el `.app` sigue pendiente: hoy el `.app` necesita el checkout.
