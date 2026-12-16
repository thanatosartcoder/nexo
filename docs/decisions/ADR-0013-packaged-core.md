# ADR-0013 · Núcleo empaquetado dentro de la app

## Contexto
La app de escritorio lanzaba el núcleo desde el checkout (`packages/core/src/bin.ts` con tsx). Así un `.app` compilado solo funcionaba en la máquina donde estaba el código.

## Decisión
- `scripts/package-core.mjs` genera `apps/desktop/src-tauri/resources/core/`, que no se versiona:
  - `hub-core.mjs`: el núcleo en un solo archivo (esbuild);
  - `context-hub.mjs`: el servidor MCP;
  - `node_modules/` con lo que esbuild no puede empaquetar: `sqlite-vec` y `@huggingface/transformers`, en las versiones exactas del workspace.
- **Recorte:** solo se incluyen los binarios de onnxruntime de esta plataforma y arquitectura. Se quitan `onnxruntime-web` (en Node no se usa; los embeddings funcionan sin él), los tipos y los source maps. Pasa de unos 480 MB a unos 120 MB.
- **Compilación:** `beforeBuildCommand` lo ejecuta y `bundle.resources` lo copia a `Contents/Resources/core`.
- **Arranque:** en compilaciones release, `core.rs` arranca el núcleo empaquetado. En debug sigue usando las fuentes, porque `tauri dev` también copia los recursos y no queremos uno viejo.
- **Node:** se usa el del sistema (22.13+ por `node:sqlite`), igual que antes. Empaquetar Node añadiría unos 100 MB más y otra cosa que actualizar. Si hace falta, `HUB_NODE` apunta a otro.

## Consecuencias
- El `.app` funciona sin el repositorio.
- Hay que compilar una vez por plataforma y arquitectura.
- Node sigue siendo un requisito, como los CLIs de Claude y Antigravity.
