# Hub IA — Plan de construcción

> Plan derivado de `docs/SPEC.md` (la especificación original; las referencias `§n` apuntan a sus secciones).
> Referencias visuales en `referencia-ui/`:
> - `mockup-mapa-paso1.png`, `mockup-mapa-paso2.png`, `mockup-logros.png` → **qué** contiene cada pantalla.
> - `estilo-interfaz-realitiez.png` → **cómo** se organiza la interfaz.
> - `estilo-color-essence.png` → **paleta y atmósfera**.
>
> Fecha: 2026-12-14.

---

## 0. Decisiones que propone este plan

| # | Decisión | Propuesta | Por qué |
|---|---|---|---|
| D1 | Shell de escritorio | **Tauri 2 + sidecar Node/TS** (el orquestador vive en Node y usa `node-pty`) | Rust se queda en lo mínimo (ventana, bandeja, lanzar el sidecar) y toda la lógica es TS, que es tu stack. Si el empaquetado del sidecar da guerra, el plan B es Electron sin tocar `packages/*`. |
| D2 | IPC | El sidecar expone un **WebSocket local** con el bus tipado (§14) y la UI se suscribe. Tauri solo pasa el puerto y un token efímero. | Así el mismo bus sirve a la UI, a la bandeja y a los tests. |
| D3 | Orden de trabajo | Se agrega una **Fase 0** (sistema de diseño + shell con datos simulados) antes de la Fase 1 | El valor visual pesa mucho y conviene fijar el lenguaje antes de llenar pantallas. Un orquestador falso (`fake-core`) emite eventos realistas. |
| D4 | Paleta | Se reemplazan los tokens de §12.2 por la paleta cálida de la sección 1 (los roles se mantienen) | Lo pediste explícitamente. |
| D5 | Ciudad 3D | Estilo **"arcilla"** (clay render) como Realitiez, pero sobre fondo espresso con luz cálida cenital | Funde las dos referencias. |

---

## 1. Dirección visual

### 1.1 Qué tomamos de cada referencia

**De Realitiez (interfaz):**
- **Riel de iconos** a la izquierda (~72 px), sin texto. El ítem activo va en una baldosa suave con esquinas redondeadas y una etiqueta como tooltip. Reemplaza el menú lateral de texto de §12.1.
- **Barra superior de filtros en píldoras** con chevron (`Proveedor ▾`, `Nivel ▾`, `Estado ▾`, `Flujo ▾`), y a la derecha un campo con tipografía mono ("Describe una tarea nueva… ⌘K") y las píldoras de cuota.
- **Columna de lista** (~340 px) con encabezado y contador en badge ("Tareas activas · 5"). Cada tarjeta lleva una **miniatura isométrica** del edificio del módulo, el título, una línea meta en mono y un badge de estado arriba a la derecha.
- **Tarjeta seleccionada**: contorno de acento, se expande y muestra un **CTA en píldora de ancho completo** ("Abrir pipeline").
- El **lienzo principal ocupa todo el resto**, con esquinas de 24 px, y los paneles flotan encima en vidrio.
- El edificio seleccionado se ilumina entero en color, con contorno y puntos de luz en las ventanas. Los demás quedan neutros.
- Ciudad con calles, árboles y coches pequeños como decoración, que encaja con los cosméticos de §11.5.

**De Essence (color y atmósfera):**
- Fondo con **degradado vertical**: un resplandor arena/beige arriba que cae a espresso profundo, como luz de atardecer.
- **Vidrio esmerilado cálido** para chips y botones secundarios (`Share`, el botón redondo `>`).
- **CTA primario en píldora crema** con texto oscuro ("Continue with Apple").
- Titulares **ligeros y grandes** en crema, y etiquetas pequeñas en **mono mayúsculas con tracking** ("MARTIN · BRATISLAVA").
- Chips de "Supportive colors": **Deep Blue, Forest Green, White**. Los usamos como colores semánticos.

### 1.2 Tokens de diseño (reemplazan §12.2)

```
/* Superficies */
bg-glow        #C9A47E   (resplandor superior, solo en degradados)
bg-top         #3A2B20
bg             #1C1511   (espresso, fondo base)
bg-deep        #140F0C
panel          rgba(255,236,214,0.05) + backdrop-blur(20px)
panel-solid    #241B15   (fallback sin blur / alto contraste)
surface        #2C221B
surface-raised #362A21
border         rgba(255,236,214,0.10)   fuerte: rgba(255,236,214,0.18)

/* Texto */
text           #F4EDE4   (crema)
text-2         #CDBFAE
text-muted     #9C8B79

/* Proveedores y semántica */
gemini         #7DB38E   (Forest Green aclarado para AA sobre espresso)
claude         #D9895B   (terracota, se mantiene)
blueprint      #7B9BD1   (Deep Blue: planner, nivel bajo, plano en el suelo)
level-low      #7B9BD1   level-mid #E3B25E   level-high #E0795A
warning        #E3B25E   danger #E0795A   success = gemini
gold           #EBC77A   (premios, XP, casco dorado)
cta            #F4EDE4 sobre texto #1C1511   (píldora crema)

/* Ciudad (arcilla) */
clay-top       #EFE4D4   clay-left #D2C1AB   clay-right #A99580
ground         #231A14   grid #33281F   road #2B2119
select-outline #FFF6EA   + glow del color del proveedor

/* Tipografía */
UI: Inter (300 para titulares, 400/500 para cuerpo)
Mono: JetBrains Mono (meta, etiquetas en MAYÚSCULAS con tracking 0.08em, terminal, números)

/* Forma */
radios 10 (chips) / 16 (tarjetas) / 24 (lienzos y paneles) / 999 (píldoras)
sombras: 0 8px 32px rgba(0,0,0,.35) + borde interior 1px rgba(255,236,214,.06)
```

**Reglas:**
- El color de proveedor solo aparece donde hay actividad: edificio, operarios, badge de la tarjeta y anillo de cuota. Todo lo demás es crema y espresso.
- Verificar contraste AA de cada par texto/fondo. Hay un script en `packages/ui/scripts/contrast.ts` y un test que falla si un par baja de 4.5:1, o de 3:1 en texto grande.
- `prefers-reduced-motion`: se desactivan las partículas, el balanceo y el pop; quedan transiciones de opacidad de 150 ms.
- Áreas táctiles ≥ 44 px (las píldoras de filtro miden 36 px de alto visual, con área de toque extendida a 44).
- Logos de proveedor: insignias genéricas (inicial + color) hasta revisar las guías de marca (§12.3).

### 1.3 App shell

```
┌──┬──────────────────────────────────────────────────────────────────────┐
│  │ ◆ proyecto ▾   [Proveedor ▾][Nivel ▾][Estado ▾][Flujo ▾]   ⌘K Describe…  ●G 62% ●C 95% │
│R ├───────────────┬──────────────────────────────────────────────────────┤
│i │ Tareas activas│                                                      │
│e │ ┌───────────┐ │          LIENZO (ciudad / canvas / kanban)           │
│l │ │▣ título  ●│ │   ┌ vidrio: Aplicar flujo a reportes ┐               │
│  │ │  MONO META│ │   │ ✓ Planner · Carbon               │               │
│  │ │ [Abrir ▸] │ │   │ ● Implementer · Neon             │               │
│  │ └───────────┘ │   └──────────────────────────────────┘   leyenda ▭   │
└──┴───────────────┴──────────────────────────────────────────────────────┘
```
- **Riel**: Tareas · Canvas · Mapa · Flujos · Logros · Context Hub · Cuotas · Ajustes. Abajo van el avatar de nivel (anillo de XP) y el estado de los CLIs.
- La **columna de lista** es contextual: tareas en Mapa y Tareas, biblioteca en Flujos, decisiones y traspasos en Context Hub. Se puede colapsar.
- **Paneles flotantes de vidrio** sobre el lienzo: el progreso del flujo, la leyenda, el inspector de nodo y el detalle de la tarea, que es un **drawer** derecho de 420 px con terminal xterm, router, tokens y botones.

### 1.4 Pantalla por pantalla (contenido de los mockups → estilo nuevo)

| Pantalla | Contenido (mockups/spec) | Cómo se ve con el estilo nuevo |
|---|---|---|
| **Tareas / Main** | Kanban Por hacer / En curso / Revisión; detalle con router, modelo, salida en vivo, Pasar la posta, Ver diff, Arena | Columnas de vidrio sobre el degradado. Tarjetas con miniatura isométrica, una barra lateral de 3 px con el color del nivel y tokens en mono. El detalle es un drawer con la terminal en `bg-deep` y los botones en píldora (Pasar la posta = CTA crema). Arriba, una tarjeta "MODELO POR DEFECTO · Gemini 4 Neon" en chip de vidrio. |
| **Mapa del código** | Lista de tareas + "Aplicar flujo a X" + ciudad + leyenda + "Simular Claude al 95%" | Igual a Realitiez: lista a la izquierda y ciudad en arcilla a sangre completa. El panel del flujo es una tarjeta de vidrio flotante arriba a la izquierda del lienzo, y la leyenda es una píldora de vidrio abajo. "Simular" queda como chip de aviso (solo en modo dev). |
| **Canvas de agentes** | Paleta, nodos, Context Hub conectado, línea de tiempo, inspector | Nodos como tarjetas de vidrio con badge de proveedor. Los bordes son líneas crema al 20 % y se animan en dash al ejecutarse. El Context Hub es un nodo circular central con resplandor arena. |
| **Cuotas y uso** | Anillos por modelo, 5 h / 7 d, sparkline, esfuerzo | Popover de vidrio de 360 px. Anillos finos (stroke 6) con pista crema al 8 %, números en mono grande y ligero, y la línea de estado en chip coloreado. Es la misma vista en la bandeja. |
| **Flujos** | Biblioteca, describir, editor, disparadores | La lista es la biblioteca. El lienzo muestra el editor de pasos como columna vertical de tarjetas (arrastrables) y un campo grande "Describe tu flujo…" estilo Essence. |
| **Logros** | Nivel, XP, objetivos, cuadrícula, detalle, cosméticos | Hero con el nivel en número ligero enorme y el anillo de XP en oro. Los objetivos van en tarjetas de vidrio y "Reclamar premio" es una píldora oro con brillo pulsante. Logros bloqueados en crema al 30 %. Cosméticos con vista previa isométrica en miniatura. |
| **Context Hub / Ajustes / Diff / Arena** | §12.1 punto 7 | Mismo sistema. Diff en dos columnas mono y Arena en 2–3 columnas de vidrio con "Elegir este" en píldora crema. |

### 1.5 La ciudad (render)

- **Material**: `MeshStandardMaterial` mate con un toque de rugosidad y **AO** (`@react-three/postprocessing` N8AO o SSAO) para el look de arcilla. Las sombras suaves vienen de una direccional cálida (#FFE2C0) más una hemisférica (cielo arena, suelo espresso).
- **Edificios**: caja base con biselado (`RoundedBox` de drei, radio pequeño), azotea con algún volumen (un tanque o una caja de máquinas), **ventanas como instancias** (`InstancedMesh`) cuyo encendido depende del churn de 30 días.
- **Estados**: los edificios sin agentes quedan en arcilla crema. Con agente, se tiñen del color del proveedor (lerp animado de 400 ms) con ventanas brillantes. Al seleccionarlos llevan contorno crema (`Outlines` de drei) y un halo en el suelo.
- **Suelo**: placa espresso con la cuadrícula tenue. Las calles (dependencias) son losas ligeramente más claras, con decoración por cosméticos (árboles y parque, dron, estatua).
- **Cámara**: ortográfica isométrica, con zoom y pan, rotación de 90° animada y **fondo transparente** para que se vea el degradado cálido del shell.
- **Operarios**: robots low-poly (cápsula + cabeza cúbica + casco amarillo) instanciados por agente. Las animaciones van con `useFrame` y nada de humanos (§10.4).
- **Rendimiento**: objetivo de 60 fps con 40 edificios y 20 operarios. Usar `frameloop="demand"` cuando no haya animaciones activas.

---

## 2. Arquitectura (ajustes sobre §4)

```
apps/
  desktop/            Tauri 2 (src-tauri: ventana, bandeja, spawn del sidecar)
                      + React 18 / Vite / Tailwind / Zustand / TanStack Query
packages/
  ui/                 NUEVO: tokens, componentes (Pill, GlassPanel, IconRail, TaskCard,
                      QuotaRing, Drawer, Terminal), Storybook/Ladle
  shared/             tipos, zod, HubEvent, cliente WS del bus
  core/               orquestador + servidor WS (sidecar entrypoint)
  fake-core/          NUEVO: emite HubEvent simulados (escenarios: "flujo feature", "cuota 95%")
  adapters/           claude-code, gemini-cli, opencode (+ fake-cli binario para tests)
  context-hub/        servidor MCP (stdio) + sync CONTEXT.md
  router/  usage/  workflows/  city/  gamification/
docs/
  SPEC.md  PLAN.md  decisions/ADR-xxxx.md
```
- Base de datos: `better-sqlite3` + `sqlite-vec` en el sidecar, con migraciones SQL versionadas (§13). Todo lo hace el sidecar; la UI nunca toca SQLite.
- Embeddings para `search_memory`: modelo local (p. ej. `@xenova/transformers` con all-MiniLM) para mantener el local-first. **Decisión por confirmar.**
- Monorepo: pnpm + Turborepo. TS con `moduleResolution: "Bundler"` e imports sin `.js`, según tu preferencia.

---

## 3. Fases

### Fase 0 — Lenguaje visual y shell (≈1 semana)
1. Scaffold del monorepo (pnpm, turbo, tsconfig base, eslint, vitest).
2. `packages/ui`: tokens de la sección 1.2 en `tailwind.config` y variables CSS, test de contraste y componentes base en Ladle.
3. `apps/desktop`: Tauri 2 con ventana sin marco (`titleBarStyle: Overlay` en macOS), riel, barra superior, columna de lista y lienzo.
4. `packages/fake-core` + cliente WS en `shared`: la UI ya consume `HubEvent` desde el principio.
5. **Prototipo del Mapa** con datos simulados: la ciudad en arcilla con 8 edificios, la selección sincronizada lista ↔ edificio y el panel de flujo flotante.
6. Prototipo de la **animación de cambio de suscripción** (§12.3) como componente aislado.

✅ **Acepta si** la app abre, navega por las 8 secciones del riel, el mapa simulado se ve como en la sección 1.5 a 60 fps y apruebas el lenguaje visual.

### Fase 1 — Núcleo útil (§15 Fase 1)
1. Ejecutar `claude --help` y `gemini --help`, y documentar los flags reales en `packages/adapters/*/NOTES.md`. **Parar y preguntar si chocan con la spec.**
2. `fake-cli` (binario que reproduce streams grabados) y tests de integración de los adaptadores.
3. Adaptador de Claude Code: `-p`, `--output-format stream-json`, `--model`, `--mcp-config`. Parser de líneas a `AdapterEvent` y detección de límite alcanzado.
4. Adaptador de Gemini CLI: la configuración MCP va en un `settings.json` temporal por ejecución.
5. Context Hub MCP: `get_project_context`, `save_decision`, `write_handoff`, `get_handoff`, `search_memory`, `list_files_touched`, más la sincronización de `CONTEXT.md` → `CLAUDE.md` / `GEMINI.md` / `AGENTS.md`.
6. Orquestador: cola, `runs`, worktree por ejecución (§5.4) y stream a xterm en el drawer.
7. **Pasar la posta** manual (§6.3) y el registro de `usage_events`.
8. Píldoras de cuota en la barra superior (por ahora con `source: estimated`).

✅ Lanzo una tarea en Claude, la paso a Gemini con un clic y Gemini continúa con el handoff sin copiar nada. Veo los tokens de ambas ejecuciones.

### Fase 2 — Router y cuotas
1. Clasificador (LLM barato + heurísticas) con tests unitarios de las heurísticas.
2. Tabla de asignación editable en Ajustes, Neon por defecto y override manual por tarea.
3. `usage.project()` (tasa de la última hora × esfuerzo) con tests unitarios de las proyecciones.
4. Selección consciente de cuota (§7.3).
5. Flujo de cambio: `switch.proposed`, aviso animado con cuenta regresiva de 6 s, handoff, relanzar en el mismo worktree y **Deshacer**.
6. Popover de Cuotas y uso, más el icono en la **bandeja / barra de menú** (ventana Tauri secundaria con la misma vista).
7. Kanban completo con drag & drop.

✅ Al simular el 95 % sale el aviso, puedo cancelar o confirmar, y la tarea sigue en el otro proveedor con su contexto.

### Fase 3 — Flujos y canvas
1. Esquema zod del YAML (§9.1), parser, validación con errores legibles y watcher de `.hub/flujos/`.
2. Runner de pasos, fallback por paso y presupuestos (§8.5).
3. Editor de pasos, generación por descripción (LLM → YAML → vista previa editable) y biblioteca con las 4 plantillas (§9.4).
4. Disparadores: manual, `task_level_gte`, `schedule`. PR queda para después.
5. Canvas React Flow con nodos de vidrio, línea de tiempo de tokens e inspector.
6. Vista de diff y merge o descarte del worktree.

✅ Corro "Feature completa" de punta a punta en un repo de prueba, veo cada nodo avanzar en el canvas y hago merge del diff.

### Fase 4 — Ciudad y juego
1. `city`: detección de módulos, tokei, churn, grafo de imports, layout por fuerzas ajustado a la cuadrícula y persistencia en `city_buildings`.
2. Conectar la ciudad de la Fase 0 a datos reales, con recálculo vía chokidar y al cambiar de rama.
3. Visuales por etapa (§10.4): plano, andamio + grúa, lupa, azotea que parpadea, bandera y +1 piso.
4. `gamification`: XP, niveles, rangos, rachas, logros, objetivos semanales y cosméticos. Tests que garanticen que **ningún evento de consumo de tokens otorga XP**.
5. Pantalla de Logros y cosméticos visibles en el mapa.
6. Modo Arena.

✅ Al terminar un flujo real, el edificio gana un piso, aparece "+120 XP" y el logro "Primer piso" se desbloquea y equipa su estatua. **Hecha y verificada en vivo.** El recálculo usa `fs.watch` en lugar de chokidar (ADR-0010).

---

## 4. Riesgos

| Riesgo | Mitigación |
|---|---|
| Los flags o el formato del stream de los CLIs cambian | Un parser por versión, `NOTES.md` con la versión probada, fixtures grabadas y alerta si `--version` no coincide |
| Gemini 4 no está disponible vía CLI con Ultra | El adaptador cae a modo API key (OpenCode); se marca en Ajustes |
| Los CLIs no exponen el % de cuota | Estimación con los límites configurados por el usuario y `source: estimated` visible en la UI |
| Empaquetar el sidecar Node en Tauri | Binario con `pkg`/`bun build --compile` o Node embebido. Plan B: Electron (ADR) |
| Rendimiento de R3F con AO y sombras | Postprocesado degradable en Ajustes, instancing y `frameloop` bajo demanda |
| Términos de uso de los proveedores si se vende | Revisar antes de distribuir. Nunca tocar tokens OAuth (§2.1) |

---

## 5. Preguntas abiertas (bloquean partes concretas)

**Resueltas (2026-12-14):**
- ✅ Gemini CLI expone Gemini 4 con Google AI Ultra. Los IDs exactos se confirman con el CLI en el paso 1 de la Fase 1.
- ✅ El respaldo de Claude para la fila "Defecto" es **Sonnet 5.5**.
- ✅ **Tauri 2 + sidecar Node** (D1).
- ✅ Paleta cálida aprobada, con Gemini en verde bosque `#7DB38E`.
- ✅ Solo uso propio por ahora: sin licenciamiento ni telemetría. Revisar los términos si algún día se distribuye.

**Pendientes:**
1. **Precios de API** para `model_prices`. Se cargan a mano en Ajustes y no bloquean nada.
2. **Límites de cuota por plan** si el CLI no los da. Bloquea la precisión de las predicciones de la Fase 2.
3. **Búsqueda de `search_memory`**: embeddings locales, vía API o búsqueda por palabras (FTS5). Propuesta: híbrido FTS5 + embeddings locales.

---

## 6. Cómo se trabaja

- No se avanza de fase sin cumplir el criterio ✅ de la actual.
- Cada decisión de arquitectura va como ADR corto en `docs/decisions/`. Las primeras: ADR-0001 Tauri + sidecar, ADR-0002 bus por WebSocket, ADR-0003 paleta cálida.
- Tests: unitarios en router, usage, gamification y contraste de tokens; integración de adaptadores con `fake-cli`.
