# Plan 4 · Fases 10–14 (Nexo v2)

Hoja de ruta elegida por el usuario el 2026-12-15. Agrupa las 15 mejoras seleccionadas en 5 fases incrementales. Cada fase se cierra con tests verdes, chequeo obligatorio de rendimiento ([PERFORMANCE.md](PERFORMANCE.md)), ADR cuando aplique y commit limpio.

---

## Fase 10 — Ciudad inteligente y visibilidad del código ✅
> Visibilidad inmediata de la composición, impacto y salud del repositorio en el Mapa 3D.

1. **Desglose de lenguajes estilo GitHub (repo y edificios):**
   - Calcular bytes/LOC por lenguaje (TypeScript, PHP, JavaScript, Rust, CSS/SCSS, SQL, HTML, Python, Shell, JSON/YAML, etc.) con paleta de colores estilo GitHub Linguist en `@hub/city`.
   - Mostrar barra proporcional + porcentajes a nivel **repositorio completo** (resumen del Mapa / popover del repo) y **por cada edificio y sub-edificio** en la `BuildingCard`.
2. **Modo «Rayos X de Impacto» (#10):**
   - Permitir elegir una tarea o rama en el Mapa para calcular `git diff --name-only <base>...<head>`.
   - Resaltar en 3D los edificios (y sub-edificios al hacer drill-down) tocados por el cambio e iluminar las calles de dependencias conectadas para ver el *blast radius*.
3. **Nuevas capas del mapa 3D (#11):**
   - Reemplazar el toggle único *Calor* por un selector de capa: `Normal`, `Calor · 30 d` (commits), `Sin tests` (módulos con baja cobertura de archivos de test), `Complejidad / LOC` y `Fallos de agentes` (tasa de error en runs), con leyenda dinámica.
4. **Minimapa 2D + Cámara cinematográfica (#13):**
   - Minimapa 2D compacto en esquina (solo visible cuando hay muchos edificios o al activarlo) para hacer clic y saltar a cualquier edificio.
   - Botón **«Seguir agente»** que enfoca suavemente el edificio con un agente activo, y botón para volver a la vista panorámica.

**Criterio de cierre:** barra de lenguajes verificada en `hub-ia` y en proyectos PHP multi-lenguaje, capas y Rayos X sin degradar `frameloop="demand"` ni `index-*.js`.

---

## Fase 11 — Control real de agentes y tareas ✅
> Reducir fricción en ejecuciones reales (Jira/GitHub, permisos en vivo, checklists y reglas del repo).

1. **Aprobación interactiva de comandos en vivo (#2):**
   - Cuando un adaptador solicita ejecutar un comando que no está en `allowedCommands`, en vez de rechazarlo al instante, el orquestador emite `permission.requested` y espera la decisión del usuario (con timeout seguro).
   - La UI muestra un diálogo compacto con **«Permitir una vez»**, **«Permitir siempre en este repo»** (guarda el prefijo en `allowedCommands`) o **«Denegar»**.
2. **Checklists / Subtareas en tareas (#5):**
   - Renderizar checkboxes Markdown (`- [ ]` / `- [x]`) interactivos en la descripción de la tarea (`TaskDrawer`), con actualización inmediata en SQLite.
   - Mostrar indicador de avance (`3/5`) en `TaskCard` del Kanban y permitir que los agentes reciban y reporten el estado de los criterios de aceptación.
3. **Asistente de Flujos desde `CLAUDE.md` (#7):**
   - Botón **«Generar flujo desde CLAUDE.md»** en la pantalla de Flujos que inspecciona `CLAUDE.md`, `AGENTS.md` y scripts del proyecto para proponer un `.hub/flujos/*.yaml` válido junto con la lista de comandos seguros recomendados para aprobar en 1 clic.
4. **Importar tareas desde Jira / GitHub Issues / Linear (#1):**
   - Detectar URLs de Jira (`.../browse/KEY-123`), GitHub Issues (`.../issues/42` o `#42`) y Linear al pegar en `NewTaskInput` o en el modal de nueva tarea.
   - Traer título, descripción, criterios de aceptación y sugerir una rama base existente si coincide con el ticket (ej. `feature/APP-101-...`).
   - GitHub funciona directo con `gh` local; Jira y Linear usan credenciales locales opcionales configurables en Ajustes (guardadas solo en `~/.hub-ia/config.json`, nunca en el repo).

**Criterio de cierre:** flujo completo probado con aprobación interactiva en vivo, importación de al menos GitHub (`gh`) y Jira (API REST con mock en tests), checklists persistentes y generador desde `CLAUDE.md`.

---

## Fase 12 — IDE ligero dentro de Nexo ✅
> Revisar código y ejecutar comandos sin salir de la tarea.

1. **Visor de Diff mejorado estilo IDE (#4):**
   - Alternar entre vista *Split* (lado a lado) y *Unified*.
   - Árbol colapsable de archivos modificados con contadores `+N / -M` y salto rápido.
   - Resaltado de sintaxis ligero por lenguaje (TS/JS, PHP, Rust, CSS, JSON, YAML, SQL, Markdown) dentro del chunk lazy de `DiffView`.
   - **Comentarios en línea:** hacer clic en una línea del diff para escribir una corrección y enviarla directo al agente sobre ese mismo worktree.
2. **Terminal interactiva por worktree (#15):**
   - Añadir pestaña **«Terminal»** en `TaskDrawer` conectada a un PTY real (`$SHELL` / `zsh`) iniciado en la ruta exacta del worktree de la tarea, vía WebSocket autenticado del core.
   - Reutilizar `vendor-xterm` (ya diferido con `React.lazy`) y destruir el PTY limpiamente al cerrar el drawer o eliminar el worktree.

**Criterio de cierre:** `DiffView` y `TaskDrawer` siguen 100 % en chunks lazy (`index-*.js <= 450 kB`), sin fugas de procesos PTY al cerrar o cancelar.

---

## Fase 13 — Analítica de cuotas y organización multi-proyecto ✅
> Decisiones basadas en datos reales de rendimiento por modelo y trabajo limpio con muchos repos.

1. **Comparativa «Calidad real vs. Costo» en Cuotas (#9):**
   - Gráficas históricas de 7 d y 30 d (SVG ligero sin librerías de charts pesadas) mostrando consumo por proveedor y por proyecto.
   - Tabla de rendimiento real por modelo y rol: tasa de éxito al primer intento, reintentos evitados y ahorro estimado frente al pago directo por API.
2. **Perfiles de workspace / grupos de proyectos (#17):**
   - Agrupar repositorios en perfiles (ej. *Trabajo · Backend*, *Personal*) en `~/.hub-ia/global.sqlite`.
   - Filtro/agrupación en el `RepoSwitcher`, flujos favoritos por perfil y lista compartida de comandos seguros heredable entre repos del mismo perfil.

**Criterio de cierre:** migración limpia de `global.sqlite`, gráficas rápidas sobre miles de `usage_events` (agregación en SQLite) y tests de perfiles.

---

## Fase 14 — Experiencia Desktop nativa y diagnóstico ✅
> Fricción cero en macOS y puesta a punto guiada.

1. **Atajo global de captura rápida (#14):**
   - Atajo global de sistema (por defecto `⌘⇧N` o `⌥Space`, configurable en Ajustes) mediante `tauri-plugin-global-shortcut`.
   - Abre una mini-ventana flotante desde cualquier aplicación para crear una tarea (título, descripción, repo destino, rama base) y cerrarse automáticamente al confirmar.
2. **Notificaciones accionables y sonidos sutiles (#16):**
   - Sonidos discretos sintetizados con Web Audio API (sin archivos de audio pesados, desactivables en Ajustes) para flujo terminado, aprobación pendiente y permiso solicitado.
   - Al hacer clic en una notificación nativa, enfocar Nexo y abrir directamente la pantalla/modal correspondiente (Diff, Aprobación o Permiso).
3. **Onboarding visual + «Doctor» en 1 clic (#18):**
   - Modal/sección **Doctor** (accesible desde Ajustes y desde los indicadores de CLI del `IconRail`) que diagnostica: CLIs instalados y autenticados (`claude`, `agy`, `opencode`, `gh`, `git`), `statusLine` de cuota de Claude, permisos de carpetas, salud de SQLite y worktrees huérfanos.
   - Botón **«Reparar»** / instalar statusline / limpiar huérfanos en 1 clic + asistente breve en el primer arranque.

**Criterio de cierre:** build de Rust + frontend sin errores, atajo global probado en macOS y checklist completo de [PERFORMANCE.md](PERFORMANCE.md) en verde.

---

## Para después (Backlog futuro)
- **#6 Presupuesto por tarea y «Modo Piloto Nocturno» (Batch Queue):** cola priorizada de múltiples tareas que se ejecuta de forma autónoma respetando las ventanas de 5 h / 7 d de cada proveedor, pausando antes del límite y reanudando al reinicio.
