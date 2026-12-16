# Guía y Checklist de Rendimiento — Nexo

> **Regla obligatoria para todo agente:** después de implementar cualquier feature o cambio en UI, WebGL, store, IPC o core, ejecuta la verificación de este documento antes de dar la tarea por terminada.

---

## 1. Presupuestos de rendimiento (baseline actual)

Medido sobre `apps/desktop` y `@hub/core` (commit `bb13a24`):

| Métrica | Presupuesto máximo | Baseline actual |
|---|---|---|
| Bundle principal `dist/assets/index-*.js` | `<= 450 kB` (`<= 140 kB` gzip) | `355.92 kB` (`108.98 kB` gzip) |
| CSS inicial `dist/assets/index-*.css` | `<= 90 kB` | `76.82 kB` |
| Chunks pesados (`vendor-xterm`, `vendor-flow`, pantallas secundarias) | **Diferidos** (no en el arranque del Mapa) | Lazy via `React.lazy` + `vite.config.ts` |
| `computeCity` en repo mediano (~260 archivos) | `<= 50 ms` | `~12 ms` |
| `computeSubCity` (drill-down) | `<= 20 ms` | `~3.5 ms` |
| Warnings de chunk de Vite en build | `0` | `0` |

---

## 2. Reglas de UI y WKWebView (macOS Tauri)

macOS WKWebView es especialmente sensible a `backdrop-filter` y animaciones con `scale` sobre el `<Canvas>` 3D WebGL.

1. **Popovers, menús y diálogos flotantes — CERO parpadeo:**
   - **Nunca** usar `animate-[pop_...]` (`scale(0.5 → 1.18 → 1)`) en popovers, menús o modales; `@keyframes pop` es exclusivo para íconos/badges pequeños (como `SwitchNotice`).
   - Usar siempre `animate-[menu-in_.11s_ease-out]` (`opacity` + `translateY(-4px → 0)` sin `scale`).
   - Usar superficie sólida `bg-panel-solid border border-line-strong shadow-2xl` **sin `backdrop-blur-*`** cuando el elemento flota sobre el `<Canvas>` 3D o es casi opaco.
   - **Nunca** anidar `.glass` (`backdrop-filter: blur(20px)`) dentro de un popover o modal que ya tiene fondo sólido; usar `bg-surface border border-line` en inputs/selects internos.
2. **Aislamiento de estado de UI:**
   - Mantener el estado local de menús/popovers (`open`, `query`, etc.) dentro de su propio subcomponente (como `QuotaMenu`, `RepoSwitcher`, `ThemePopover`) para no re-renderizar `TopBar`, `IconRail` o pantallas completas al abrir/cerrar un menú.
3. **Suscripciones de Zustand (`useHub`):**
   - Seleccionar campos primitivos o referencias estables.
   - **Nunca** devolver `s.foo ?? []` o `.filter()`/`.map()` directamente dentro de `useHub((s) => ...)` (provoca bucles de re-render en React 19 / `useSyncExternalStore`). Usar constantes de módulo (`const EMPTY: T[] = []`) y derivar listas con `useMemo`.
   - No montar overlays pesados (`TaskDrawer`, `DiffView`, `ArenaView`) cuando están cerrados: condicionar su montaje en `App.tsx` y cargarlos con `React.lazy`.
4. **Eventos de alta frecuencia en el store:**
   - Todo stream frecuente por WebSocket (como `run.output`) debe agruparse por frame (`requestAnimationFrame`) en `apps/desktop/src/state/store.ts` en vez de clonar arreglos y disparar renders síncronos en cada chunk.

---

## 3. Reglas de WebGL / Ciudad 3D (`apps/desktop/src/city/`)

1. **`frameloop` bajo demanda:** mantener `frameloop="demand"` cuando no hay agentes activos ni animaciones indispensables, e invocar `invalidate()` solo cuando cambia la escena o durante transiciones activas.
2. **Postprocesado y resolución:**
   - Mantener `<EffectComposer multisampling={0}>` con `N8AO` (nunca `multisampling={4}` sobre N8AO en macOS WebGL2).
   - Mantener `dpr` topeado a `lowGpu ? 1 : [1, 1.5]` y `shadow-mapSize` en `[1024, 1024]` (`lowGpu`) / `[1536, 1536]` (normal).
3. **Memoización de mallas:**
   - Envolver componentes repetidos por edificio (`BuildingMesh`) en `React.memo` y memoizar geometrías/vértices/cálculos derivados (`useMemo`) para que seleccionar o pasar el cursor por un edificio no re-renderice el resto de la ciudad.
   - Evitar crear objetos `new THREE.Color(...)`, `new THREE.Vector3(...)` o arreglos grandes dentro de `useFrame` o en cada render sin `useMemo`.

---

## 4. Reglas de Code-Splitting y Bundle (`apps/desktop/vite.config.ts`)

1. Toda nueva pantalla en `apps/desktop/src/screens/` o modal pesado debe cargarse con `React.lazy` en `apps/desktop/src/App.tsx`.
2. Si se agrega una librería pesada (`> 100 kB` minificada), verificar que quede en un chunk lazy o en su propio grupo en `build.rolldownOptions.output.codeSplitting.groups` de `apps/desktop/vite.config.ts`, nunca inflando `index-*.js`.

---

## 5. Reglas de Core, IPC nativo y SQLite

1. **Tauri IPC (`invoke`):** deduplicar llamadas reactivas a Rust (como `tray_update` en `TrayBridge`) comparando el payload serializado anterior antes de cruzar el puente IPC; nunca reconstruir menús nativos en cada actualización no relacionada del store. Registrar listeners de `listen(...)` una sola vez (sin longitudes de arreglos en el array de dependencias).
2. **SQLite en lote (`packages/core`, `packages/db`):** envolver cualquier bucle de `INSERT`/`UPDATE`/`UPSERT` en una transacción explícita (`BEGIN` / `COMMIT` con `ROLLBACK` en `catch`).
3. **Escaneo de repositorios (`@hub/city`):** cachear listas de archivos y churn entre vistas (sub-ciudades) y evitar ejecutar comandos `git` redundantes en rutas calientes de UI.

---

## 6. Checklist obligatorio después de cada nueva feature

Antes de cerrar una feature, corre y verifica:

```bash
# 1. Build de producción del frontend: revisar tamaño de index-*.js y chunks lazy
pnpm --filter @hub/desktop build

# 2. Tests y tipos en todo el monorepo
pnpm test && pnpm typecheck
```

Y confirma mentalmente en el diff:
- [ ] ¿Algún popover/menú/modal nuevo usa `animate-[pop_...]` o `backdrop-blur-*` sobre el mapa 3D? → Cambiar a `bg-panel-solid` + `animate-[menu-in_.11s_ease-out]`.
- [ ] ¿Algún selector `useHub(...)` crea nuevos arreglos/objetos en cada llamada? → Usar constantes `EMPTY` + `useMemo`.
- [ ] ¿Una pantalla o dependencia pesada nueva quedó importada de forma síncrona en `App.tsx`? → Pasar a `React.lazy`.
- [ ] ¿Se agregaron loops de `useFrame`, `setInterval`, `invoke(...)` o `INSERT/UPDATE` de SQLite sin deduplicación/transacción/cleanup? → Corregir antes de hacer commit.
- [ ] ¿Subió significativamente el tamaño de `index-*.js` respecto al presupuesto (`<= 450 kB`)? → Separar chunk o diferir import.
