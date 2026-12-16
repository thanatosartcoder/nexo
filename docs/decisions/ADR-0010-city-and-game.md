# ADR-0010 · La ciudad con datos reales y el juego

**Estado:** aceptada (2026-12-14).

## Ciudad (`@hub/city`, `CityService`)
- **Módulos:**
  - en un monorepo (pnpm/npm/yarn workspaces, Turborepo o Nx), los workspaces de `apps/`, `packages/`, `libs/` y `services/`;
  - si no, las carpetas de primer nivel de `src/`;
  - si no hay `src/`, las del repo.

  Los archivos vienen de `git ls-files`, así que se respeta `.gitignore`.
- **Líneas de código:** se usa `tokei` si está instalado. Si no, Hub IA cuenta las líneas que no están vacías ni son solo comentario: queda cerca de lo que tokei llama «code» y no exige instalar nada. El recuento se guarda en caché por tamaño y fecha de cada archivo.
- **Forma del edificio:**
  - altura = `0.8 + 1.5·log10(LOC+1)`, con tope 8, más los pisos ganados;
  - base según el número de archivos;
  - ventanas encendidas según el churn de 30 días.
- **Calles:** salen de un grafo de imports leído con expresiones regulares, que cubre `import`/`export … from`, `import()`, `require()` y los imports de Python. Las rutas relativas se resuelven a su módulo; los nombres de paquete del workspace (`@hub/shared`), a su carpeta. Se descartaron ts-morph y dependency-cruiser: pesan mucho para lo que hace falta aquí, que es saber qué módulo usa a cuál, y no los tipos.
- **Distribución:**
  - Fruchterman–Reingold determinista, escalado para que la distancia mediana entre vecinos sea de una celda y ajustado a una cuadrícula de 3,4 unidades.
  - Las posiciones se guardan en `city_buildings` (en celdas). Los edificios existentes no se mueven nunca; uno nuevo va a la celda libre más cercana a los módulos que importa o que lo importan.
  - «Reorganizar» (botón del mapa) borra las posiciones, conserva los pisos y vuelve a distribuir.
- **Calles en el mapa:** cada dependencia es una L por los corredores entre celdas, más ancha cuantos más imports la cruzan.
- **Recálculo:** `fs.watch` recursivo sobre el repo, con debounce de 1,5 s e ignorando `.git`, `.hub`, `node_modules` y las carpetas de build. Cubre también el cambio de rama, porque `.git/HEAD` no se ignora. Se usa en lugar de chokidar porque Node 26 ya hace watch recursivo en macOS, Windows y Linux.

## Juego (`@hub/gamification`, `Game`)
- **XP:** `xp_events` guarda hechos con `(kind, ref)` único, así que cada hecho paga una sola vez. La XP sale de reglas fijas:

  | Hecho | XP |
  |---|---|
  | Flujo terminado | 120 |
  | Tarea bajo el presupuesto estimado | 40 |
  | Traspaso exitoso | 60 |
  | Revisión cruzada entre proveedores | 30 |
  | Objetivo semanal | lo que diga su definición |

  **Ninguna regla recibe un número de tokens.** Hay tests que lo garantizan: una ejecución con muchos tokens da 0 XP, y un objetivo nunca paga lo que diga quien lo reclama.
- **Cuándo se registra cada hecho:**
  - **Flujo terminado:** `workflow.finished`. Además suma +1 piso al módulo de la tarea. Si el CLI no informó archivos, el módulo se deduce del diff del worktree.
  - **Bajo presupuesto:** la tarea pasa a hecha (fusionar o «Marcar como hecha») con menos tokens que los que estimó el router.
  - **Traspaso exitoso:** una ejecución que arrancó de un traspaso termina bien. Si además cambió de proveedor, cuenta como relevo, que no da XP.
  - **Revisión cruzada:** un paso Reviewer termina bien y el último que escribió código era de otro proveedor.
- **Niveles y rangos:** 500 XP por nivel.

  | Rango | Desde el nivel | Desbloquea |
  |---|---|---|
  | Aldea | 1 | — |
  | Pueblo | 5 | faroles |
  | Ciudad | 10 | plaza con fuente |
  | Metrópolis | 20 | horizonte de rascacielos |

  La racha cuenta los días seguidos con al menos una ejecución terminada.
- **Logros:** los de SPEC §11.3. Al desbloquearse, su cosmético se equipa solo; se equipan y desequipan desde Logros.
  - **«Cero rojo»:** la app no ejecuta los tests de la rama principal, así que cuenta los días seguidos en que todos los pasos Tester terminaron bien, con al menos uno ese día.
  - **«Nunca a cero»:** días seguidos con muestras de cuota y ninguna al 100 %. Las muestras ahora se guardan 15 días.
  - **«Arquitecto»:** desbloquea la plantilla «Obra maestra».
- **Objetivos semanales:** van por semana ISO.
  - «Semana eficiente» se juzga desde el domingo con el máximo de la cuota de 7 días de Claude en la semana.
  - Los objetivos cumplidos de la semana anterior se pueden reclamar durante una semana más.

## Arena

- **Una Arena** lanza 2–3 modelos distintos sobre la misma tarea.
  - Cada uno trabaja en su propio worktree: `hub/<tarea>--<n>`.
  - Todos parten del mismo commit. Si la tarea ya tenía cambios, primero se confirman en su rama con «Hub IA: punto de partida de la Arena».
  - Los diffs se calculan contra ese commit, así cada propuesta muestra solo su trabajo.
- **Al elegir ganadora:**
  - Su worktree y su rama pasan a ser los de la tarea (`git worktree move` + `branch -m`).
  - Los demás worktrees se borran.
  - La tarea queda en Revisión, para fusionarla como cualquier otra.
- **Mientras una Arena está abierta** la tarea no acepta otras ejecuciones ni fusiones. Cancelar detiene a los contendientes y borra sus worktrees.
- **Paso `arena` en un flujo:** usa `models`. El flujo espera la elección del usuario y luego sigue desde la propuesta ganadora.
  - Los tokens de los contendientes no pasan por el presupuesto ni por el cambio de proveedor de cada paso: cada propuesta se juzga completa.
- **Elegir ganadora no da XP:** es una decisión, no una eficiencia.
