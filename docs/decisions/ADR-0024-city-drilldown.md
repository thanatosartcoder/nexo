# ADR-0024 · Exploración en profundidad de edificios (City Drill-Down)

- **Estado:** Aceptado
- **Fecha:** 2026-12-15
- **Contexto:** [PLAN-3-DRILLDOWN.md](../PLAN-3-DRILLDOWN.md)

## Problema

La ciudad del código solo tenía un nivel plano: edificios grandes que agrupan múltiples carpetas o subdominios (por ejemplo `Frontend`, `Assets` o dominios PHP extensos) aparecían como una sola torre opaca sin posibilidad de inspeccionar su interior, ver qué sub-módulos contienen ni reorganizarlos con IA a mayor detalle.

## Decisión

### 1. Árbol recursivo de módulos y `.hub/city.json` v2
- `ModuleSpec` en `packages/city/src/modules.ts` añade `children?: ModuleSpec[]` (retrocompatible con `.hub/city.json` v1).
- `detectSubmodules(spec, files)` determina automáticamente el interior de cualquier edificio cuando no tiene `children` explícitos:
  - Si el edificio agrupa varias rutas (`paths.length >= 2`), cada ruta con código se convierte en un sub-edificio.
  - Si cubre una sola carpeta, expande sus subcarpetas inmediatas (desenvolviendo envoltorios triviales de una sola subcarpeta como `src/` hasta 3 niveles) y agrupa archivos sueltos en `(raíz)`.
  - Si solo hay archivos directos sin subcarpetas con código, el edificio se marca como hoja (`hasChildren = false`) y expone sus archivos principales en `topFiles` en lugar de generar torres individuales por archivo.
- `computeSubCity()` calcula calles internas entre sub-módulos hermanos y dependencias externas (`externalDeps` de entrada y salida) frente al resto de módulos raíz del repositorio.

### 2. Persistencia separada y caché instantánea (Migración 12)
- **Migración 12** en `packages/db/src/schema.ts` crea `city_sub_buildings (scope, module, x, y, w, d, loc, files, churn30d, updated_at, PRIMARY KEY (scope, module))`, manteniendo `city_buildings` y los pisos ganados/logros de gamificación del nivel raíz completamente intactos.
- `CityService` (`packages/core/src/city.ts`) cachea la lista de archivos, el `churn30d` y las sub-ciudades calculadas entre refrescos del `FSWatcher`, de modo que navegar hacia dentro y hacia atrás es instantáneo incluso en repositorios grandes.
- Al entrar en un edificio, `Orchestrator` mapea los agentes activos (`a.lastFile`) al sub-módulo correspondiente y `memory.list` / `memory.search` aceptan `paths?: string[]` para mostrar decisiones y traspasos que tocaron archivos dentro de ese sub-edificio.

### 3. Organización con IA por sub-nivel
- `summarizeSubtree()`, `organizeSubCityPrompt()` y `saveSubCityConfig()` (`packages/city/src/organize.ts`) permiten organizar únicamente el interior del edificio actual (`city.organize { scope }`) usando un modelo barato sobre las subcarpetas relativas (sin leer código fuente) y guardar el resultado en `children` dentro de `.hub/city.json` v2 sin alterar el resto del árbol.
- `city.resetScope { scope }` elimina los `children` personalizados de ese nodo para volver a la detección automática de subcarpetas.

### 4. Navegación 3D e interfaz (`apps/desktop`)
- Los edificios explorables muestran el indicador `↳N` en su etiqueta y se abren con **doble clic**, con el botón **«Entrar (N submódulos)»** en `BuildingCard` o con la tecla **`Enter`** (`Backspace`/`Escape` suben un nivel).
- Una barra de **breadcrumb** flotante (`← Ciudad › Frontend › Componentes`) permite volver a cualquier nivel; al cambiar de nivel la cámara se reencuadra automáticamente sobre la sub-ciudad.
- Dentro de un edificio, el botón superior cambia a **«Organizar `<Módulo>` con IA»** (más **«Restablecer»** si ya tiene organización personalizada).
- `BuildingCard` añade la pestaña **«Archivos»** (archivos principales por LOC/churn + creación rápida de tarea contextualizada a ese sub-módulo) junto a «Resumen» y «Memoria».

## Consecuencias

- Repositorios grandes (monorepos, aplicaciones PHP DDD o frontends extensos) pueden explorarse a profundidad arbitraria manteniendo el mapa principal limpio y legible.
- Las organizaciones de IA son incrementales, baratas y no destruyen el resto de la configuración del mapa.
- Los edificios hoja evitan la saturación visual de cientos de bloques 3D mostrando sus archivos directamente en la tarjeta lateral.
