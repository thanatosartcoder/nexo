# Fase 17b — Plano del edificio (grafo de archivos)

**Estado:** Implementado
**Fecha:** 2026-12-17
**Depende de:** Fase 17 (grafo de código: `code_files`, `code_edges`, `CodeIndex`, `run_metrics`)

## 1. Objetivo

Ver el grafo de archivos de un edificio como su **plano**: el edificio por dentro. Sirve para dos cosas:

1. **Explorar un edificio:** qué archivos tiene, cuáles son los importantes y cómo se importan entre sí y con otros edificios.
2. **Revisar una tarea:** qué archivos recibió el agente en el bloque de archivos clave («plano entregado») y cuáles editó («obras»), para ver si el grafo le llevó al sitio correcto.

Fuera de alcance: calles entre edificios en la ciudad 3D, plano del repo completo, animación de la simulación de fuerzas.

## 2. Metáfora

| Código | En el plano |
|---|---|
| Edificio (módulo) | El plano entero; cartela con su nombre y color de la ciudad |
| Carpeta de primer nivel dentro del módulo | **Ala**: zona con fondo tenue y su nombre |
| Archivo | **Sala**; tamaño según su importancia (PageRank) |
| 10 % de archivos más importantes | **Muro de carga**: trazo más grueso |
| Import entre archivos del edificio | **Pasillo** (línea; grosor según peso) |
| Imports con otro edificio | **Puerta** en el borde, del lado donde está ese edificio en la ciudad |
| `index.*`, `main.*` (is_entry) | **Entrada principal**, marcada |
| Tests | Salas atenuadas; ocultas por defecto |
| Archivos clave inyectados a una tarea | **Plano entregado**: borde de acento |
| Archivos editados por una tarea | **Obras**: relleno rayado + icono de andamio |

## 3. Datos (core)

### 3.1 Comando y evento

- Comando `{ c: 'codeGraph.plan'; module: string; taskId?: string }`.
- Evento `{ t: 'codeGraph.plan'; plan: BuildingPlan }` (o `{ t: 'codeGraph.plan'; module; error: string }` si falla).

```ts
interface PlanRoom {
  path: string;
  wing: string;            // first folder under the module root ('' for files at the root)
  rank: number;            // 0..1 normalised within the building
  loadBearing: boolean;    // top 10 % by rank
  symbols: string[];       // first 4
  doc?: string;            // ≤ 90 chars
  isTest: boolean;
  isEntry: boolean;
}
interface PlanCorridor { from: string; to: string; weight: number }
interface PlanDoor { module: string; out: number; in: number; edits?: number }
interface BuildingPlan {
  module: string;
  totalFiles: number;      // files of the building in the index (before the cap)
  rooms: PlanRoom[];       // ≤ 3000 (§8.13; was 150), by rank desc
  corridors: PlanCorridor[]; // only between rooms present
  doors: PlanDoor[];
  indexedAt?: string;
  task?: { id: string; title: string; delivered?: string[]; edited: string[] };
}
```

- Las salas, el ranking y las relaciones salen del `CodeIndex` de la Fase 17 (ranking en caché; sin consultas pesadas nuevas).
- Límite de **150 salas** por importancia; los pasillos solo entre salas presentes. Las puertas cuentan todos los imports con cada edificio vecino (no solo los de las salas visibles).
- `task.delivered`: rutas inyectadas en la última ejecución elegible de la tarea (`run_metrics.graph_paths`); ausente si no hay dato. `task.edited`: `task_files` de la tarea, en cualquier edificio; los editados fuera del edificio suman `edits` en su puerta.

### 3.2 Migración v16

- `ALTER TABLE run_metrics ADD COLUMN graph_paths TEXT` (JSON con las rutas inyectadas; `NULL` si no hubo bloque). Sin reescribir filas.
- `CodeIndexService.blockFor` devuelve además las rutas del bloque; `writeRunMetrics` las guarda.

## 4. Cliente (escritorio)

### 4.1 Estado y navegación

- Store: `mapView: 'city' | 'plan'`, `plan?: BuildingPlan`, `planTaskId?: string`, `planHistory: string[]` (para «Volver»).
- Entradas: botón **«Plano»** en el panel del edificio seleccionado; **«Ver en el plano»** en el detalle de una tarea con edificio; paleta de comandos «Plano: «edificio»».
- Salidas: Escape o el botón «Plano» vuelven a la ciudad. Al cambiar de proyecto, se vuelve a la ciudad y se borra el plan.
- Con el plano abierto la escena 3D no se dibuja.

### 4.2 Componente y colocación

- `BuildingPlan.tsx` cargado con `React.lazy`; su chunk incluye `d3-force` (dependencia nueva) y usa `@xyflow/react` (ya instalada) para dibujo, zoom y clic.
- `layoutPlan(plan, doorAngles, seed)` — función pura, fuera del render:
  - fuerzas: enlace por pasillo (atrae, según peso), repulsión entre salas, atracción hacia el centro de su ala, colisión por tamaño;
  - puertas fijas en el borde según su ángulo;
  - 300 iteraciones, semilla fija → mismo resultado para el mismo plan;
  - resultado en caché por `module + indexedAt`.
- `doorAngle(from, to)` — función pura: ángulo entre las posiciones de los edificios en la ciudad (`Building.position`), mapeado al lado del borde.
- Se dibuja una vez con las posiciones finales; resaltado con `useMemo` desde la sala seleccionada y el plan. Selectores de Zustand estables.

### 4.3 Interacción

- **Cartela:** nombre y color del edificio, salas/pasillos, «indexado hace…», aviso «Mostrando las 150 salas más importantes de N», buscador (misma búsqueda que `find_files`), interruptor «Mostrar tests», «Volver» si se llegó por una puerta.
- **Clic en sala:** resalta la sala y sus vecinos (dos tonos: importa / la importan), atenúa el resto; el panel lateral muestra ruta, símbolos, comentario, listas «Importa» / «Lo importan» (clicables), «Copiar ruta» y «Nueva tarea sobre este archivo» (tarea con este edificio y la ruta en la descripción).
- **Clic en puerta:** abre el plano de ese edificio.
- **Teclado:** Escape sale, `/` enfoca el buscador, flechas recorren vecinos.
- **Tarea encima:** banda «Tarea: «título» · N archivos en el plano · M obras» con ✕; borde de acento en entregados, rayado en obras, marca «fuera del plano» en obras no entregadas; obras en otros edificios en sus puertas.
- **Estados vacíos:** edificio sin código indexado → «Este edificio aún no tiene plano» + «Reindexar»; índice construyéndose → «Dibujando el plano…»; error → «No se pudo dibujar el plano» + «Reintentar»; tarea sin `graph_paths` → la banda dice «sin datos del plano entregado».
- Si llega `codeIndex.updated` con el plano abierto, se pide el plan de nuevo conservando selección y zoom. Si el edificio desaparece, se vuelve a la ciudad.

## 5. Rendimiento

- JS de entrada sin cambios; plano en su chunk perezoso. CSS reutiliza tokens del tema (`border-line`, `text-danger`, `bg-glass-hover`…); presupuesto CSS ≤ 90 kB.
- Colocación de 150 salas / ~400 pasillos: objetivo 20–40 ms; core < 20 ms por `codeGraph.plan` en este repo.
- Escena 3D pausada con el plano abierto.

## 6. Pruebas

- Core: `codeGraph.plan` en repo de dos edificios (salas, alas, pasillos, puertas, límite de 150); con `taskId` → `delivered` y `edited`; `graph_paths` escrito al inyectar y `NULL` en modo control.
- `layoutPlan`: determinista con la misma semilla; puertas en el lado correcto; salas de una misma ala más cercanas entre sí que a otra ala.
- `doorAngle`: ángulos → lado correcto del borde.
- Gate: `pnpm test && pnpm typecheck && pnpm --filter @hub/desktop build`, anotando el tamaño del chunk del plano.
- Manual en la app real: plano de `core`, clic en sala y en puerta, tarea ejecutada con «Ver en el plano».

## 7. Criterios de aceptación

1. «Plano» abre el plano del edificio seleccionado en < 300 ms con 150 salas.
2. Las puertas apuntan hacia los edificios vecinos según la ciudad.
3. Una tarea ejecutada muestra su plano entregado y sus obras.
4. JS de entrada y CSS dentro de presupuesto.

## 8. Ajustes durante la planificación

Prevalecen sobre las secciones anteriores.

1. **Dirección de las puertas en el core:** `PlanDoor` lleva `dx, dy` (vector unitario hacia el otro edificio, calculado con `Building.position` de la ciudad de nivel raíz; `0, 0` si no se conoce). El cliente no necesita las posiciones de la ciudad, que cambian al entrar en submódulos.
2. **Error como evento propio:** `{ t: 'codeGraph.planError'; module; error }` en vez de un campo `error` en `codeGraph.plan`.
3. **Ala:** primera carpeta bajo la raíz común de los archivos del edificio (`''` para los de la raíz, que no dibujan caja).
4. **Colocación en `@hub/city/plan-layout`:** función pura con tests en un paquete que ya tiene vitest; el escritorio la importa por ese subpath (nunca `@hub/city` a secas, que usa Node). `d3-force` cae en el chunk `vendor-flow`.
5. **Búsqueda local:** el buscador del plano filtra por ruta y símbolos de las salas del plan, sin ida y vuelta al core.
6. **Ciudad desmontada:** con el plano abierto la ciudad 3D se desmonta (libera GPU) en lugar de pausarse.
7. **Edificio que desaparece:** se muestra el estado vacío («aún no tiene plano») en lugar de volver solo a la ciudad.
8. **Paleta:** «Plano: «edificio»» solo en el nivel raíz de la ciudad (dentro de un submódulo los edificios del store son submódulos).
9. **Entregado de la última ejecución:** `task.delivered` sale de la última ejecución que registró rutas, así que una ejecución posterior en modo control muestra el plano entregado de la anterior.
10. **«Fuera del plano»:** solo refleja la última ejecución; los archivos editados antes aparecen después como «ya editado».
11. **Obras sin sala:** los archivos editados que no se dibujan como sala (tests ocultos, más allá del tope de 150, sin indexar) cuentan en «M obras» pero no llevan marca en una sala.
12. **Cámara de la ciudad:** salir del plano vuelve a montar la ciudad, lo que reinicia el encuadre de la cámara (se conservan capa, selección y ámbito).
13. **Constelación (estilo por defecto) y topes:** la vista del plano tiene dos estilos con un interruptor «Constelación | Planta», recordado en `localStorage` (`hub-ia:plan-style`), Constelación por defecto. El core envía hasta **3000** salas por rank (`PLAN_MAX_ROOMS`; `totalFiles` sigue siendo el total real) con los pasillos entre todas ellas; las salas más allá de las **600** primeras (`PLAN_DETAIL_ROOMS`) van sin `doc` (conservan hasta 4 símbolos, así la búsqueda local las sigue encontrando) y el panel lateral lo tolera. Los muros de carga se eligen entre las 150 primeras (`PLAN_FLOOR_ROOMS`), con el mismo significado que antes. **Planta** dibuja solo el top 150 (y sus pasillos) con `layoutPlan`. **Constelación** (`apps/desktop/src/plan/Constellation.tsx`, chunk lazy; `d3-force` en `vendor-flow`) pinta en `<canvas>` 2D: simula en vivo el top 600 y coloca el resto en órbita alrededor de su vecino más conectado, revelándolo por tramos al acercar el zoom. Comunidades por Louvain de un nivel (determinista) en el cliente; las diminutas van a un «otros» neutro.
14. **Puertas conectadas a sus archivos (`PlanDoor.links`):** cada puerta lleva `links?: { path; out; in }[]`, las salas **enviadas** de este edificio que importan archivos del vecino (`out`) o que el vecino importa (`in`), con los pesos sumados, ordenadas por `out + in` y topadas a 40 (`PLAN_DOOR_LINKS`); los totales `out`/`in` de la puerta siguen contando todos los archivos. En **Constelación** las puertas son nodos fijos de la simulación sobre un anillo exterior: parten de la dirección del vecino (`dx, dy`) y se deslizan por el anillo hacia el centroide de sus salas enlazadas (como mucho ~63°), con una separación angular mínima para que no se pisen; resortes débiles tiran de las salas del núcleo (top 600) hacia su puerta. Las aristas puerta→sala se pintan en el color de la puerta; si la sala es un satélite aún no revelado por el zoom, la arista va a su ancestro revelado más cercano (y se omite si no tiene). La etiqueta va hacia fuera (izquierda/derecha según el lado, arriba/abajo en los polos) y se desplaza con una línea guía si chocaría con otra. Pasar el cursor por una puerta resalta sus salas y aristas y atenúa el resto; un clic sigue entrando al edificio vecino (la pista «Clic para entrar · N archivos conectados» lo indica). En **Planta** el tooltip de la puerta añade el número de archivos conectados.
