# Plan 3 · Exploración en profundidad de edificios (City Drill-Down)

Plan detallado para poder **entrar dentro de edificios grandes** del Mapa del código (por ejemplo `Frontend`, `Assets` o un dominio extenso) y explorarlos como sub-ciudades navegables, con organización por IA a mayor profundidad, breadcrumb para volver atrás y agentes en vivo posicionados sobre el sub-módulo exacto.

---

## 1. Problema actual

Hoy la ciudad del código ([packages/city/src/index.ts](../packages/city/src/index.ts)) es de **un solo nivel plano**:

- Cada `Building` corresponde a un `ModuleSpec { name, paths: string[] }`.
- Un edificio grande (como `Frontend` agrupando `resources/js`, `resources/views`, `assets`, o un dominio PHP con muchos subdominios) aparece como una sola torre: al seleccionarlo solo muestra LOC, archivos, churn y memoria, sin forma de ver qué contiene por dentro ni de refinar su estructura.
- El botón «Organizar con IA» ([packages/city/src/organize.ts](../packages/city/src/organize.ts)) solo analiza profundidades `1–3` desde la raíz del repo y guarda una lista plana en `.hub/city.json`.

---

## 2. Diseño objetivo

### 2.1 Modelo mental: ciudad recursiva con límite limpio en hojas
- **Nivel 0 (raíz):** la ciudad completa del repositorio, igual que hoy.
- **Nivel 1..N (interior de un edificio):** al entrar en un edificio (ej. `Ciudad › Frontend`), el lienzo 3D muestra su **sub-ciudad**:
  - Cada sub-módulo aparece como un edificio propio con altura (`log(LOC)`), huella (`files`), ventanas iluminadas (`churn30d`) y **calles internas** basadas en los imports reales entre esos sub-módulos.
  - Si un sub-edificio contiene a su vez subcarpetas con código, también se puede entrar en él (`Ciudad › Frontend › Components › Modals`).
  - Cuando se llega a un edificio **hoja** (solo archivos directos, sin subcarpetas con código), **no** se crea un edificio por archivo (evita ciudades ilegibles de 80 torres iguales); en su lugar, el edificio no es explorable como sub-ciudad y la tarjeta lateral muestra su lista de **Archivos** (LOC, churn, acceso rápido a crear tarea en ese módulo).

### 2.2 Detección de sub-módulos (automática + IA opcional)
Para cualquier edificio `spec: ModuleSpec` en un nivel dado:

1. **Personalización explícita (`.hub/city.json` v2):** si el nodo tiene `children: ModuleSpec[]` definidos (por el usuario o por «Organizar con IA»), se usan esos tal cual.
2. **Detección automática (`detectSubmodules`):**
   - **Caso A — El edificio agrupa varias rutas (`spec.paths.length > 1`):** por ejemplo `Frontend = ["resources/js", "resources/views", "assets/scss"]`. Cada ruta con código se convierte en un sub-edificio (con etiquetas limpias y sin colisiones vía `moduleLabels`). Si una de esas rutas ya es un contenedor único con muchas subcarpetas, el usuario podrá entrar un nivel más en ella.
   - **Caso B — El edificio cubre una sola carpeta (`spec.paths.length === 1`):** por ejemplo `resources/js`. Se expanden sus subcarpetas directas que contengan código (`components`, `pages`, `stores`, `hooks`…). Si además hay archivos de código directamente en la raíz de esa carpeta, se agrupan en un bloque `«(raíz)»` para que ningún archivo desaparezca del recuento.
   - **Caso C — Edificio hoja:** no hay subcarpetas con código → `hasChildren = false`.

### 2.3 Esquema jerárquico de `.hub/city.json` (versión 2, retrocompatible)
El formato actual (`version: 1`) sigue cargándose sin cambios. Al guardar una organización interior, se actualiza a `version: 2` añadiendo `children?: ModuleSpec[]` de forma recursiva:

```json
{
  "version": 2,
  "generatedBy": "Gemini 4 Hydrogen",
  "modules": [
    {
      "name": "Frontend",
      "paths": ["resources/js", "resources/views", "assets"],
      "children": [
        { "name": "Componentes", "paths": ["resources/js/components"] },
        { "name": "Vistas y Páginas", "paths": ["resources/js/pages", "resources/views"] },
        { "name": "Estilos y Assets", "paths": ["assets", "resources/css"] }
      ]
    }
  ]
}
```

### 2.4 Estabilidad de posiciones y base de datos (Migración 12)
- `city_buildings` sigue intacta para el nivel raíz (mantiene `floors_earned`, logros `Primer piso` / `Rascacielos` y compatibilidad total).
- **Migración 12** en [packages/db/src/schema.ts](../packages/db/src/schema.ts) añade una tabla ligera para guardar posiciones estables en sub-niveles:

```sql
CREATE TABLE city_sub_buildings (
  scope TEXT NOT NULL,
  module TEXT NOT NULL,
  x REAL, y REAL, w REAL, d REAL,
  loc INTEGER, files INTEGER, churn30d INTEGER,
  updated_at TEXT,
  PRIMARY KEY (scope, module)
);
```

Donde `scope` es la ruta de nombres serializada (ej. `"Frontend"` o `"Frontend/Componentes"`), evitando colisiones si dos módulos distintos tienen un sub-módulo llamado `Utils` o `Shared`.

### 2.5 Agentes en vivo, calles externas y memoria contextual
- **Agentes en vivo dentro de una sub-ciudad:** cuando el usuario está dentro de `Frontend`, el orquestador asigna cada agente activo (`a.lastFile`) al sub-edificio correspondiente con `moduleForSpecPath(subModules, a.lastFile)`. Así se ve al operario exactamente sobre el sub-edificio que está editando.
- **Calles internas + dependencias externas:**
  - En el suelo 3D se dibujan las calles entre sub-módulos hermanos.
  - En `BuildingCard` se muestran también las conexiones hacia otros módulos fuera del edificio actual (*«Usa: Domain/Users (12) · Usado por: Http/Api (4)»*).
- **Memoria del Context Hub filtrada por sub-módulo:** al abrir la pestaña «Memoria» de un sub-edificio, se filtran decisiones, traspasos y notas cuyos archivos tocados caigan bajo los `paths` de ese sub-edificio (no solo por el `tasks.module` de nivel raíz).

---

## 3. Protocolo y contratos (`@hub/shared`)

### Nuevos campos y tipos en `packages/shared/src/types.ts`
- En `Building`:
  - `hasChildren?: boolean` — indica si se puede entrar dentro del edificio.
  - `childCount?: number` — número estimado de sub-módulos interiores (para mostrar «Entrar · 6 submódulos»).
  - `paths?: string[]` — rutas del repo que cubre el edificio.
  - `topFiles?: { path: string; loc: number; churn30d: number }[]` — archivos principales (para la pestaña «Archivos»).
  - `externalDeps?: { module: string; direction: 'in' | 'out'; weight: number }[]` — conexiones con módulos fuera del `scope` actual.
- Nuevos tipos:
  - `CityBreadcrumb`: `{ module: string; paths: string[] }`.
  - `CityView`: `{ scope: string[]; breadcrumbs: CityBreadcrumb[]; buildings: Building[]; roads: CityRoad[]; customized?: boolean }`.

### Comandos y eventos en `packages/shared/src/events.ts`
- Comandos:
  - `{ c: 'city.enter'; scope: string[] }` — entra a un edificio (`['Frontend']`, `['Frontend', 'Componentes']`) o vuelve a la raíz (`[]`).
  - `{ c: 'city.organize'; scope?: string[] }` — organiza la raíz o únicamente el interior de `scope` usando un modelo barato sobre el árbol de subcarpetas.
  - `{ c: 'city.relayout'; scope?: string[] }` — recalcula el layout del nivel actual sin perder los demás niveles.
  - `{ c: 'city.resetScope'; scope: string[] }` — elimina la organización manual/IA (`children`) de ese nodo y vuelve a las subcarpetas automáticas.
- Eventos:
  - `{ t: 'city.updated'; scope?: string[]; breadcrumbs?: CityBreadcrumb[]; buildings: Building[]; roads?: CityRoad[]; customized?: boolean }`.
  - En `memory.list` / `memory.search`: añadir filtro opcional `paths?: string[]` para consultar memoria de un sub-módulo exacto.

---

## 4. Experiencia de usuario (`apps/desktop`)

1. **Entrar y salir de un edificio:**
   - **Doble clic** en cualquier edificio 3D con `hasChildren: true`.
   - Botón **«Entrar (N submódulos)»** en `BuildingCard` al seleccionar el edificio.
   - Atajos de teclado en el Mapa: **`Enter`** entra al edificio seleccionado; **`Backspace`** o **`Escape`** sube un nivel.
   - Indicador sutil en la etiqueta del edificio (ej. pequeño icono de capas/flecha o `N` al pasar el ratón) para saber de un vistazo cuáles edificios tienen interior explorable.
2. **Breadcrumb flotante:**
   - Barra glass arriba a la izquierda (sin tapar `FlowPanel`): `← Ciudad  ›  Frontend  ›  Componentes`.
   - Clic en cualquier segmento salta directo a ese nivel.
3. **Cámara y transición suave:**
   - Al cambiar de `scope`, la cámara (`MapControls` + `OrthographicCamera`) se reencuadra automáticamente al bounding box de la sub-ciudad con una breve animación de entrada (~250 ms), para que nunca quede descentrada o demasiado lejos/cerca.
   - Al cambiar de repositorio en el selector multi-repo (Fase 9.4), `cityScope` vuelve automáticamente a `[]` (raíz).
4. **Acciones contextuales en la barra del mapa:**
   - En la raíz: «Organizar con IA» y «Reorganizar».
   - Dentro de un edificio (ej. `Frontend`): «Organizar Frontend con IA», «Reorganizar» (solo ese nivel) y, si tiene `children` guardados, «Restablecer interior».
5. **Tarjeta lateral (`BuildingCard`) mejorada:**
   - Tres pestañas compactas: **Resumen**, **Archivos** y **Memoria**.
   - En **Resumen**: métricas, botón «Entrar (N submódulos)» si `hasChildren`, calles internas y dependencias externas.
   - En **Archivos**: listado ordenado por LOC/churn con botón «Crear tarea en este módulo» (abre/crea tarea pre-contextualizada a esa carpeta).
   - En **Memoria**: decisiones y traspasos que tocaron archivos dentro de los `paths` de este sub-edificio.

---

## 5. Plan de implementación por piezas

Cada pieza tendrá sus propios tests unitarios y su commit independiente.

| Pieza | Paquetes | Alcance exacto | Tests de verificación |
|---|---|---|---|
| **10.1 Motor jerárquico** | `@hub/city`, `@hub/shared` | `ModuleSpec.children`, lectura/escritura `.hub/city.json` v2 (compatible v1), `detectSubmodules()`, `resolveScopeNode()`, `computeSubCity()` (calles internas, `externalDeps`, `topFiles`, `hasChildren`, `childCount`). | `packages/city/src/city.test.ts`: árbol multinivel (PHP + Frontend multi-path + monorepo), nodo hoja, persistencia v1/v2, calles internas y externas. |
| **10.2 Núcleo y persistencia** | `@hub/db`, `@hub/core` | Migración 12 (`city_sub_buildings`), `CityService.viewFor(scope)` con caché invalidada en `refresh()`, `Orchestrator` manejando `city.enter` / `city.relayout(scope)` / `city.resetScope`, `activeAgents` mapeados al `scope` activo, filtro `paths` en `memory-explorer.ts`. | `packages/core/src/city-drilldown.test.ts`: entrar/salir de niveles, estabilidad de posiciones en DB, agente activo asignado al sub-edificio correcto, memoria filtrada por sub-carpeta. |
| **10.3 Navegación 3D e interfaz** | `@hub/desktop`, `@hub/fake-core` | Estado `cityScope` + `breadcrumbs` en `store.ts`, doble clic e indicador en `BuildingMesh.tsx`, reencuadre y transición en `City.tsx`, breadcrumb + atajos + botón «Entrar» + pestaña «Archivos» en `MapScreen.tsx`, soporte simulado en `FakeCore`. | `pnpm typecheck`, pruebas interactivas en la app Tauri en vivo (doble clic, breadcrumb, teclado, multi-repo). |
| **10.4 «Organizar con IA» por sub-nivel** | `@hub/city`, `@hub/core`, `@hub/desktop` | `summarizeSubtree(repo, paths, files)` (3 niveles relativos dentro del edificio, sin leer código), `organizeSubCityPrompt()`, `saveSubCityConfig(repo, scope, children, model)`, comando `city.organize { scope }`, botones contextuales «Organizar `<Módulo>` con IA» y «Restablecer interior». | `packages/city/src/city.test.ts` y `packages/core/src/city-drilldown.test.ts` con adaptador CLI simulado verificando que `.hub/city.json` conserva el resto del árbol intacto. |
| **Cierre** | `docs/` | Redactar `docs/decisions/ADR-0024-city-drilldown.md`, actualizar `docs/PLAN-2.md` y correr `pnpm test && pnpm typecheck`. | Suite completa en verde en los 12 paquetes. |

---

## 6. Riesgos y precauciones

1. **Performance en repos muy grandes (PHP / monorepos de miles de archivos):**
   - `listRepoFiles` y `churn30d` se pueden cachear dentro de `CityService` entre `refresh()` para que hacer doble clic en un edificio (`city.enter`) responda en **< 100 ms** en lugar de relanzar `git log` cada vez que navegas!
2. **Edificios reorganizados que cambian de nombre:**
   - Si el usuario está dentro de `['Frontend']` y un refresh elimina `Frontend`, `CityService` cae suavemente al ancestro válido más cercano (`[]`) en vez de devolver error o dejar la pantalla en blanco.
3. **Accidentalidad con zoom de trackpad/rueda:**
   - Entrar por **doble clic / botón / `Enter`** evita que un usuario que solo quiere acercar la cámara para leer etiquetas entre sin querer dentro de un edificio. (Como mejora opcional posterior, al hacer zoom máximo se puede mostrar un pill discreto «Entrar en Frontend ↵» sin entrar automáticamente).

---

## 7. Decisiones abiertas para confirmar antes de empezar

1. **Entrada por zoom:** ¿prefieres entrar con **doble clic + botón «Entrar» + tecla `Enter`** (propuesta, para no disparar entradas accidentales al hacer zoom con el trackpad), o también quieres que hacer zoom al máximo entre automáticamente?
2. **Al llegar al fondo (edificio sin subcarpetas):** ¿te sirve que los archivos se vean en la pestaña **«Archivos»** del panel lateral (propuesta, mantiene la ciudad limpia), o querrías ver cada archivo como un bloque 3D pequeñito en el último nivel?
3. **Al hacer clic en «Organizar con IA» dentro de un edificio:** ¿que organice **solo ese edificio** (guardando en su `children` dentro de `.hub/city.json`, muy barato y rápido), o también una opción para organizar todo el árbol completo de una vez?
