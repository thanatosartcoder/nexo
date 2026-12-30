> Especificación original de Hub IA, tal como la entregó el usuario el 2026-12-14. Las decisiones posteriores que la ajustan están en `docs/PLAN.md` y `docs/decisions/`.

# Hub IA — Especificación para construir la app

> Documento de contexto para el agente de código. Léelo completo antes de empezar.
> Idioma de la UI: español. Código, nombres de archivos y commits: inglés.
> Los mockups de referencia están en `referencia-ui/` (ver sección 12.1).

---

## 1. Qué es y qué problema resuelve

App de **escritorio** que unifica varias suscripciones de IA (Claude Max/Pro, Google AI Ultra, OpenCode u otros proveedores por API) en un solo lugar:

- **Contexto compartido** entre todos los agentes y proveedores, para dejar de copiar y pegar al pasar de uno a otro.
- **Router por complejidad y por cuota**: cada tarea va al modelo adecuado, y si una suscripción se está agotando, la tarea pasa a otra **avisando** al usuario y con traspaso de contexto.
- **Control de tokens** por tarea, modelo y tiempo, con predicciones ("Opus se agota 18 min antes del reinicio").
- **Flujos de trabajo** reutilizables (Planner → Implementer → Reviewer → Tester…), guardados como archivos.
- Una capa de **juego**: el repo se ve como una **ciudad isométrica** donde los módulos son edificios, los agentes son robots operarios que trabajan en ellos, los flujos terminados suman pisos, y hay **XP, logros y premios**.

Muy interactiva y visual. Tema oscuro.

---

## 2. Restricciones y principios (no negociables)

1. **Usar los CLIs oficiales como procesos hijos**, no las APIs con el login de la suscripción. Las suscripciones (Claude Max, Google AI Ultra) funcionan a través de sus CLIs oficiales (Claude Code, Gemini CLI). **Nunca** extraer, copiar ni reutilizar los tokens OAuth de esos CLIs en código propio: lanzar siempre el binario oficial. Las API keys son solo un respaldo opcional (adaptador OpenCode).
2. **Verificar los flags reales de cada CLI** (`--help`) antes de implementar un adaptador: cambian seguido. Los flags de este documento son la intención, no una garantía.
3. **Nunca perder contexto en un cambio de proveedor**: todo traspaso pasa por el Context Hub.
4. **Avisar antes de cambiar de suscripción** (salvo que el usuario lo desactive) y permitir deshacer.
5. **La gamificación premia la eficiencia, no el consumo.** Ningún logro ni XP puede depender de "tokens gastados". Se premia: terminar bajo presupuesto, no agotar cuotas, revisiones cruzadas, buenos traspasos y tests en verde.
6. Todo funciona **local-first**: datos en SQLite local. Los flujos se guardan en el repo (`.hub/`).

---

## 3. Stack recomendado

| Capa | Elección | Notas |
|---|---|---|
| Shell de escritorio | **Tauri 2** (Rust) | Alternativa: Electron, si el manejo de PTY en Node resulta más simple |
| UI | React 18 + TypeScript + Vite | Zustand para el estado; TanStack Query para el IPC |
| Estilos | Tailwind con los tokens de la sección 12 | Tema oscuro por defecto |
| Terminales | xterm.js | Stream en vivo de cada CLI |
| Procesos / PTY | `portable-pty` (Rust) o `node-pty` (sidecar) | Un proceso por ejecución de agente |
| Orquestador | Sidecar en **Node/TypeScript** (o NestJS si se prefiere) | Se comunica con Tauri por IPC / WebSocket local |
| Base de datos | SQLite + `sqlite-vec` | Memoria semántica del Context Hub |
| Context Hub | Servidor **MCP** local con `@modelcontextprotocol/sdk` (TS) | stdio o HTTP local |
| Canvas de agentes | React Flow (`@xyflow/react`) | |
| Mapa 3D | **react-three-fiber** + drei, cámara ortográfica isométrica | Animaciones con `@react-spring/three` |
| Gráficas | Recharts o visx | Anillos de cuota, sparkline de 24 h |
| Análisis del repo | `tokei` (líneas de código), `git log` (churn), `dependency-cruiser` o `ts-morph` (grafo de imports) | |
| Watcher | `chokidar` con debounce | |
| Git | `simple-git` + **git worktrees** por ejecución | |
| Monorepo | pnpm + Turborepo | |

---

## 4. Arquitectura

```
apps/
  desktop/                 # Tauri + React (UI)
packages/
  core/                    # orquestador: cola de tareas, ejecuciones, eventos
  adapters/                # claude-code, gemini-cli, opencode
  context-hub/             # servidor MCP + almacenamiento + sincronización de CONTEXT.md
  router/                  # clasificador de complejidad + selección por cuota
  usage/                   # tokens, costo equivalente, ventanas de cuota, predicciones
  workflows/               # parser/validador YAML + runner
  city/                    # análisis del repo → modelo de ciudad (edificios, layout)
  gamification/            # XP, niveles, logros, objetivos, cosméticos
  shared/                  # tipos, esquemas zod, utilidades
```

Flujo principal:

```
UI ──(IPC)──> core.createTask()
               │
               ├─> router.classify(task)  → nivel 1–5
               ├─> router.pick(nivel, cuotas, preferencias) → modelo + proveedor
               ├─> workflows.run(flujo | paso único)
               │      └─> adapter.run(prompt, modelo, cwd=worktree)
               │             ├─ stream de salida → UI (terminal)
               │             ├─ eventos de uso → usage
               │             └─ archivos tocados → city (edificio activo)
               ├─> context-hub (MCP): todos los agentes leen y escriben
               └─> gamification.onEvent(...)
```

Todos los módulos se comunican con un **bus de eventos** tipado (sección 11).

---

## 5. Adaptadores de proveedores

Interfaz común:

```ts
interface ProviderAdapter {
  id: 'claude-code' | 'gemini-cli' | 'opencode';
  provider: 'claude' | 'gemini' | 'opencode';
  isInstalled(): Promise<boolean>;
  isAuthenticated(): Promise<boolean>;          // detectar si el usuario ya hizo login en el CLI oficial
  listModels(): Promise<ModelInfo[]>;
  run(input: RunInput): AsyncIterable<AdapterEvent>; // stream
  cancel(runId: string): Promise<void>;
}

interface RunInput {
  runId: string;
  prompt: string;
  model: string;
  cwd: string;              // worktree
  mcpConfigPath: string;    // apunta al Context Hub
  maxTokens?: number;       // tope del paso
  effort?: 'low' | 'medium' | 'high';
}

type AdapterEvent =
  | { type: 'text'; chunk: string }
  | { type: 'tool'; name: string; input: unknown }
  | { type: 'file_changed'; path: string }
  | { type: 'usage'; input: number; output: number; reasoning?: number; cached?: number }
  | { type: 'quota_hint'; window: '5h' | '7d'; usedPct: number; resetsAt?: string }
  | { type: 'done'; ok: boolean; summary?: string }
  | { type: 'error'; message: string; retryable: boolean; quotaExhausted?: boolean };
```

### 5.1 Claude Code
- Headless: `claude -p "<prompt>" --output-format stream-json` (agregar `--verbose` si hace falta para el stream). Modelo con `--model`. MCP con `--mcp-config <archivo>`.
- Parsear el stream JSON línea por línea → `AdapterEvent`.
- Modelos: `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`.
- Detectar el error de "límite alcanzado" para emitir `quotaExhausted: true`.

### 5.2 Gemini CLI
- Headless: `gemini -p "<prompt>"` con salida JSON (verificar `--output-format` / stream en `--help`). MCP en su `settings.json`.
- Modelos Gemini 4 (verificar IDs exactos): `gemini-4-neon`, `gemini-4-carbon`, `gemini-4-argon`, `gemini-4-hydrogen`.
- **Pregunta abierta:** confirmar que Gemini CLI expone los modelos Gemini 4 con la suscripción Google AI Ultra. Si no, el adaptador ofrece el modo API key.

### 5.3 OpenCode
- Modo servidor: `opencode serve` (API HTTP). Es el adaptador más fácil de integrar.
- Sirve para otros proveedores o para API keys como respaldo.

### 5.4 Worktrees
Cada ejecución que escribe código corre en `git worktree add .hub/worktrees/<runId> -b hub/<runId>`. Al terminar: mostrar el diff → merge o descartar.

---

## 6. Context Hub (servidor MCP)

Fuente única de verdad del contexto del proyecto. **Todos los agentes de todos los proveedores** lo tienen configurado como servidor MCP.

### 6.1 Herramientas MCP

| Tool | Entrada | Uso |
|---|---|---|
| `get_project_context` | `{ topic?: string }` | Resumen del proyecto, convenciones y decisiones relevantes |
| `search_memory` | `{ query: string, k?: number }` | Búsqueda semántica (sqlite-vec) |
| `save_decision` | `{ title, rationale, files?: string[], taskId? }` | Registrar una decisión técnica |
| `get_handoff` | `{ taskId }` | Leer el resumen de traspaso más reciente |
| `write_handoff` | `{ taskId, goal, done[], pending[], files[], decisions[], risks? }` | Escribir un traspaso al pausar o cambiar de agente |
| `list_files_touched` | `{ taskId }` | Archivos modificados en la tarea |
| `key_files` | `{ module?: string, limit?: number }` | Archivos más importantes del edificio según el grafo de imports y el historial de tareas |
| `find_files` | `{ query: string, module?: string, limit?: number }` | Buscar archivos por nombre, símbolos o comentario inicial (sin acentos, camelCase partido) |
| `related_files` | `{ path: string, limit?: number }` | Archivos que importa un archivo y archivos que lo importan |

### 6.2 Sincronización de instrucciones
El usuario mantiene **un solo** `CONTEXT.md` maestro (editable en la app). El hub genera y mantiene `CLAUDE.md`, `GEMINI.md` y `AGENTS.md` en la raíz del repo, con un encabezado en inglés "generated by Nexo from CONTEXT.md · do not edit" (también se reconoce el antiguo "generado por Hub IA"). Si detecta una edición manual en esos archivos, ofrece incorporarla al maestro.

### 6.3 "Pasar la posta" (handoff)
1. Se pide al agente actual que llame a `write_handoff` (o se genera un resumen con un modelo barato a partir del log).
2. El agente siguiente recibe un prompt de arranque que incluye `get_handoff` + `get_project_context`.
3. Se guarda en la tabla `handoffs` y se muestra en la UI.

---

## 7. Router

### 7.1 Clasificador de complejidad
Un modelo barato (Gemini 4 Hydrogen o Claude Haiku 5.5) devuelve JSON:

```json
{ "level": 4, "reasons": ["toca 14 archivos", "lógica de pagos crítica"], "estimatedTokens": 180000 }
```

Señales adicionales sin LLM: número de archivos estimados, palabras clave ("arquitectura", "refactor", "migración"), tamaño del diff y si toca módulos críticos (configurable).

### 7.2 Tabla de asignación (editable por el usuario)

| Nivel | Tipo de tarea | Claude | Gemini 4 |
|---|---|---|---|
| **Defecto** | Toda tarea sin asignación manual | — | **Neon** |
| 1–2 | Renombrar, tests simples, docs | Haiku 5.5 | Hydrogen |
| 3 | Features normales | Sonnet 5.5 | Argon |
| 4–5 | Arquitectura, bugs difíciles, tareas largas | Opus 5.5 | Carbon |

- **Gemini 4 Neon es el modelo por defecto de la app** (mejor relación calidad/precio según el usuario). El usuario puede cambiarlo globalmente, por nivel o por tarea.
- **Pendiente:** el usuario no definió el respaldo de Claude para la fila "Defecto"; dejarlo configurable.

### 7.3 Selección consciente de cuota
```
candidatos = tabla[nivel] (+ Neon si no hay override)
para cada candidato:
  proyección = usage.project(modelo, tokensEstimados, esfuerzo)
  descartar si proyección.agotaAntesDeTerminar
  score = calidadNivel - penalizaciónCuota(usedPct5h, usedPct7d) - costoEquivalente*w
elegir el de mayor score; respetar el override manual siempre
```

### 7.4 Cambio de suscripción (con aviso)
Disparadores: `quotaExhausted`, una proyección que no llega o `usedPct5h ≥ 95%`.
1. Mostrar el **aviso animado** (sección 12.3): logo del proveedor origen → partículas → logo del destino, con el texto "Claude Sonnet 5.5 al 95% de la sesión. 'X' pasará a Gemini 4 Neon. El contexto viaja por el Context Hub."
2. Botones **Cambiar ahora** / **Quedarme**, con una cuenta regresiva de **6 s** y una barra que se vacía; si nadie responde, cambia.
3. Hacer el handoff (6.3) y relanzar en el proveedor destino, en el mismo worktree.
4. Aviso final con **Deshacer**.
5. Configurable: "avisar antes de cambiar" (por defecto activo) y el modelo de respaldo por nodo o flujo.

---

## 8. Uso de tokens y cuotas

### 8.1 Qué se registra
Cada `usage` de un adaptador → fila en `usage_events` (tarea, ejecución, paso, modelo, proveedor, tokens de entrada, salida, razonamiento y caché, duración).

### 8.2 Costo equivalente
En las suscripciones no se paga por token, pero se muestran:
- **% de cuota usada** por ventana (sesión de 5 h y semana de 7 d), y cuándo se reinicia.
- **Costo equivalente** = tokens × precio de API del modelo, para comparar modelos. Los precios van en una tabla editable `model_prices` (no hardcodear; los precios cambian).

### 8.3 Ventanas de cuota
Si el CLI expone el % de uso, usarlo. Si no, estimarlo con el límite configurado por el usuario más el uso registrado. Guardar en `quota_windows`.

### 8.4 Predicción y esfuerzo
Con la tasa de consumo de la última hora y el esfuerzo seleccionado (Bajo / Medio / Alto), proyectar si la cuota llega al reinicio. Generar mensajes como:
- "Sesión · se agota 18 min antes del reinicio" (naranja)
- "Con esfuerzo medio, Opus duraría hasta después del reinicio."

### 8.5 Presupuestos y alertas
Tope de tokens por paso, por ejecución y por flujo. Al 80 %: alerta. Al 100 %: pausa o respaldo, según la configuración.

---

## 9. Flujos de trabajo

### 9.1 Formato (`.hub/flujos/<slug>.yaml`, versionado con git)

```yaml
name: Feature completa
version: 1
trigger:
  type: task_level_gte      # manual | task_level_gte | pull_request | schedule
  level: 4
  # cron: "0 7 * * *"       # si type = schedule
budget:
  tokens: 400000
options:
  confirmProviderSwitch: true
  saveDecisionsToHub: true
  worktree: true
steps:
  - role: planner
    model: gemini-4-carbon
    fallback: claude-opus-5-5
    instructions: Lee el contexto y propone un plan por archivos.
    mcp: [context-hub, filesystem]
  - role: implementer
    model: gemini-4-neon
    fallback: claude-sonnet-5-5
    maxTokens: 200000
  - role: reviewer
    model: claude-sonnet-5-5   # revisa otro proveedor a propósito
  - role: tester
    model: gemini-4-hydrogen
```

Roles: `planner`, `investigator`, `implementer`, `reviewer`, `tester`, `docs`, `arena` (2–3 modelos en paralelo; el usuario elige el mejor), `approval` (espera a la persona), `publish` (un agente entrega el borrador del PR con `write_publish_draft` y el flujo se detiene en la tarjeta Publicar; solo la persona publica) y `custom`.

### 9.2 Creación (tres caminos, todos en la UI)
1. **Describirlo en palabras** → un LLM genera el YAML → vista previa editable.
2. **Armarlo a mano**: añadir, reordenar o quitar pasos y cambiar el modelo por paso; se muestra la estimación de tokens.
3. **Partir de uno guardado** (biblioteca).

Validar con zod. Guardar en `.hub/flujos/`. Un watcher recarga los cambios hechos fuera de la app.

### 9.3 Dónde se refleja
- **Kanban**: botón "Aplicar flujo" en cada tarea.
- **Canvas de agentes**: el flujo se ve como pipeline de nodos (React Flow).
- **Mapa**: cada paso cambia lo que pasa en el edificio (sección 10.4).
- Los disparadores automáticos crean ejecuciones solas.

### 9.4 Plantillas incluidas
Feature completa · Bugfix rápido · Refactor seguro · Revisión cruzada de PR.

---

## 10. Mapa del código (la ciudad)

### 10.1 Construcción de los edificios
1. **Detectar módulos**: workspaces del monorepo (Nx, Turborepo, pnpm) o carpetas de primer nivel bajo `src/`. Respetar `.gitignore`. El usuario puede reagrupar a mano.
2. **Métricas por módulo**:
   - Altura = `log(LOC)` (tokei) + **pisos ganados** por flujos terminados.
   - Base (ancho × fondo) = número de archivos.
   - Ventanas iluminadas = churn de 30 días (`git log`).
   - Tinte rojizo opcional = tests fallando o complejidad alta.
3. **Layout**: grafo de imports (dependency-cruiser o ts-morph) → layout por fuerzas que se ajusta a una cuadrícula. Los módulos muy acoplados quedan cerca y las calles representan dependencias. **Persistir las posiciones** para que la ciudad sea estable.
4. **Recalcular** con chokidar (con debounce) y al cambiar de rama.

```ts
interface Building {
  module: string;
  footprint: { w: number; d: number };
  height: number;            // log(LOC) + floorsEarned
  floorsEarned: number;
  churn30d: number;
  position: { x: number; y: number };
  activeAgents: { runId: string; provider: Provider; model: string; role: Role }[];
  currentStage?: { workflow: string; step: number; total: number; role: Role };
}
```

### 10.2 Render
react-three-fiber con cámara ortográfica isométrica, zoom, pan y rotación en pasos de 90°. Cada edificio es un `BoxGeometry` con las 3 caras visibles en tonos del color de estado. Clic en un edificio → selección (contorno blanco) y se resalta su tarea en la lista lateral, y viceversa.

### 10.3 Colores
- Verde `#4FD1A5` = un agente de Gemini trabaja ahí.
- Naranja `#D9895B` = un agente de Claude trabaja ahí.
- Gris `#3A404C` = sin agentes.

### 10.4 Operarios y etapas del flujo
- Cada agente activo es un **robot operario** (nunca figuras humanas): casco amarillo y cuerpo del color de su proveedor. Animaciones de balanceo, brazo con herramienta y chispas.
- Lo que pasa en el edificio según el paso actual:

| Paso | Visual en el edificio |
|---|---|
| Planner / Investigador | Plano azul punteado en el suelo, un operario lo estudia |
| Implementer | Andamio en la fachada, grúa en la azotea con gancho que sube y baja, 2 operarios soldando |
| Reviewer | Lupa flotando sobre la azotea, operario inspector |
| Tester | La azotea parpadea, como si se probaran las luces |
| Docs | Bandera izada en el techo |
| Terminado | **+1 piso** al edificio, insignia ✓ y aviso "+120 XP" |

- Encima del edificio: barra de pasos ("Paso 2/4 · Implementer").
- En un cambio de suscripción, los operarios cambian de color con una animación de llegada (relevo).
- Pasar el cursor sobre un operario muestra el modelo y el archivo que está tocando.
- El número de operarios es igual al número de agentes activos en ese módulo.

---

## 11. Gamificación

### 11.1 XP
| Evento | XP |
|---|---|
| Flujo terminado | +120 |
| Tarea terminada bajo presupuesto | +40 |
| Handoff exitoso (el siguiente agente termina sin pedir contexto de nuevo) | +60 |
| Revisión cruzada entre proveedores | +30 |
| Objetivo semanal reclamado | según el objetivo (200–300) |

Nunca dar XP por tokens consumidos.

### 11.2 Niveles y rangos
500 XP por nivel. Rangos: **Aldea → Pueblo → Ciudad → Metrópolis**. Cada rango desbloquea un barrio o decoración en el mapa. Racha de días activos.

### 11.3 Logros

| Id | Nombre | Condición | Premio (cosmético) |
|---|---|---|---|
| `first_floor` | Primer piso | 1 flujo completado | Estatua del primer flujo en la plaza |
| `saver` | Ahorrador | 10 tareas bajo el presupuesto estimado | Árboles y parque |
| `perfect_relay` | Relevo perfecto | 5 cambios de proveedor con handoff exitoso | Dron que lleva los traspasos entre edificios |
| `fresh_eyes` | Ojos frescos | 20 revisiones cruzadas | Torre de vigilancia |
| `zero_red` | Cero rojo | 7 días seguidos con la rama principal en verde | Casco dorado para operarios |
| `never_zero` | Nunca a cero | 7 días sin que ninguna cuota llegue al 100 % | Modo noche con ventanas encendidas |
| `architect` | Arquitecto | 5 flujos propios guardados | Plantilla de flujo exclusiva |
| `skyscraper` | Rascacielos | Un módulo con 15 pisos ganados | Corona en la azotea |

### 11.4 Objetivos semanales (ejemplos)
- "Semana eficiente": usar menos del 70 % de la cuota semanal de Claude (+300).
- "Tres relevos": 3 cambios con traspaso completo (+200).
- "Revisión cruzada": que Gemini revise 5 tareas hechas por Claude (+250).

Un objetivo completado muestra el botón **Reclamar premio**, con brillo; al reclamarlo salta "+XP" y se anima la barra.

### 11.5 Cosméticos
Se equipan y desequipan desde Logros y se reflejan en el mapa. Bloqueados hasta lograr el logro correspondiente.

---

## 12. UI

### 12.1 Pantallas (ver los mockups)
1. **Espacio de trabajo** (`Main`): barra superior con proyecto, input "Describe una tarea nueva… Ctrl K" y píldoras de cuota por proveedor. Menú lateral: Tareas, Canvas de agentes, Mapa del código, Flujos de trabajo, Logros, Context Hub, Cuotas y uso, Ajustes. Tarjeta "Modelo por defecto: Gemini 4 Neon". Kanban (Por hacer / En curso / Revisión) con tarjetas que muestran nivel (color), modelo y tokens. Panel de detalle: explicación del router, selector de modelo, salida en vivo del CLI, tokens, costo equivalente y tiempo, y botones **Pasar la posta**, **Ver diff** y **Arena**.
2. **Canvas de agentes**: paleta de bloques, pipeline de nodos con estado y tokens, el Context Hub conectado a todos, línea de tiempo de tokens por paso e inspector del nodo (modelo, respaldo, tope de tokens, herramientas MCP, instrucciones del rol).
3. **Mapa del código**: lista de tareas a la izquierda, panel "Aplicar flujo a <módulo>" con el progreso de pasos (✓ ● ○), la ciudad isométrica y la leyenda.
4. **Cuotas y uso**: widget estilo popover, también disponible como **icono en la bandeja del sistema / barra de menú**. Un anillo por modelo agrupado por suscripción, % de 5 h y 7 d, línea de estado coloreada, tiempo hasta el reinicio, sparkline de 24 h y selector de esfuerzo con predicción.
5. **Flujos de trabajo**: biblioteca, generación por descripción, editor de pasos, disparadores y opciones, y Guardar.
6. **Logros y premios**: nivel y XP, objetivos semanales, cuadrícula de logros con filtros, detalle y cosméticos.
7. Pendientes: **Context Hub** (explorador de memoria, decisiones y traspasos), **Ajustes** (tabla de asignación, precios, límites de cuota, CLIs instalados y su login), vista de **diff** y **Arena** lado a lado.

### 12.2 Tokens de diseño
```
fondo          #0E1014
panel          #12151B
superficie     #1B1F27
borde          #262A33 / #2E333D
texto          #E8EAED   secundario #C9CDD3   tenue #9AA0AA
acento/Gemini  #4FD1A5   (Neon, éxito)
Claude         #D9895B
aviso          #E0B04A   peligro/naranja #F0A04B
nivel bajo     #6AA8D8   nivel medio #E0B04A   nivel alto #E07A5F
premio/oro     #F2C94C
tipografía     Inter (UI), JetBrains Mono (terminal)
radios         8 / 10 / 12–16 px
```
Áreas táctiles ≥ 44 px. Botones reales y accesibles. Respetar `prefers-reduced-motion`.

### 12.3 Animaciones clave
- **Cambio de suscripción**: insignia del origen se encoge y apaga → 3 partículas viajan → la del destino hace "pop" (escala 0.5 → 1.18 → 1), y la barra de cuenta regresiva de 6 s se vacía.
- Operarios: balanceo de 0,9 s, brazo con herramienta y chispas intermitentes.
- Grúa: gancho sube y baja. Llegada de operarios al cambiar de proveedor.
- Logros: brillo pulsante en "Reclamar" y "+XP" que sube y se desvanece.
- **Logos**: los mockups usan insignias genéricas (inicial + color). Usar los logos oficiales de cada proveedor solo según sus guías de marca.

---

## 13. Modelo de datos (SQLite)

```sql
CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT, repo_path TEXT, created_at TEXT);

CREATE TABLE tasks (
  id TEXT PRIMARY KEY, project_id TEXT, title TEXT, description TEXT,
  level INTEGER, status TEXT,             -- todo | running | review | done
  module TEXT,                            -- edificio principal
  assigned_model TEXT, manual_override INTEGER DEFAULT 0,
  workflow_slug TEXT, created_at TEXT, updated_at TEXT
);

CREATE TABLE runs (
  id TEXT PRIMARY KEY, task_id TEXT, workflow_slug TEXT, step_index INTEGER,
  role TEXT, provider TEXT, model TEXT, worktree TEXT,
  status TEXT, started_at TEXT, ended_at TEXT, budget_tokens INTEGER
);

CREATE TABLE usage_events (
  id INTEGER PRIMARY KEY, run_id TEXT, task_id TEXT, provider TEXT, model TEXT,
  input_tokens INTEGER, output_tokens INTEGER, reasoning_tokens INTEGER, cached_tokens INTEGER,
  equiv_cost_usd REAL, at TEXT
);

CREATE TABLE quota_windows (
  provider TEXT, model TEXT, window TEXT,   -- '5h' | '7d'
  used_pct REAL, resets_at TEXT, source TEXT, -- 'cli' | 'estimated'
  updated_at TEXT, PRIMARY KEY (provider, model, window)
);

CREATE TABLE model_prices (model TEXT PRIMARY KEY, input_per_mtok REAL, output_per_mtok REAL, updated_at TEXT);

CREATE TABLE routing_table (level_from INTEGER, level_to INTEGER, provider TEXT, model TEXT, priority INTEGER);

CREATE TABLE decisions (id TEXT PRIMARY KEY, task_id TEXT, title TEXT, rationale TEXT, files TEXT, author_model TEXT, at TEXT);
CREATE TABLE handoffs  (id TEXT PRIMARY KEY, task_id TEXT, from_model TEXT, to_model TEXT, payload TEXT, ok INTEGER, at TEXT);
CREATE TABLE memory_chunks (id TEXT PRIMARY KEY, source TEXT, text TEXT);  -- + tabla virtual vec0 para embeddings

CREATE TABLE city_buildings (
  module TEXT PRIMARY KEY, x REAL, y REAL, w REAL, d REAL,
  loc INTEGER, files INTEGER, churn30d INTEGER, floors_earned INTEGER DEFAULT 0, updated_at TEXT
);

CREATE TABLE publish_drafts (  -- borrador del PR de una tarea; se borra al publicar, descartar o fusionar
  task_id TEXT PRIMARY KEY, title TEXT, body TEXT, commit_message TEXT, branch TEXT,
  base TEXT, excluded TEXT, failure TEXT, author_model TEXT, at TEXT
);

CREATE TABLE xp_events (id INTEGER PRIMARY KEY, kind TEXT, amount INTEGER, ref TEXT, at TEXT);
CREATE TABLE achievements (id TEXT PRIMARY KEY, progress INTEGER, target INTEGER, unlocked_at TEXT);
CREATE TABLE weekly_goals (id TEXT, week TEXT, progress INTEGER, target INTEGER, xp INTEGER, claimed_at TEXT, PRIMARY KEY (id, week));
CREATE TABLE cosmetics (id TEXT PRIMARY KEY, achievement_id TEXT, equipped INTEGER DEFAULT 0);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);  -- modelo por defecto, avisos, límites…
```

---

## 14. Bus de eventos (tipado)

```ts
type HubEvent =
  | { t: 'task.created'; task: Task }
  | { t: 'task.classified'; taskId: string; level: number; reasons: string[] }
  | { t: 'run.started'; run: Run }
  | { t: 'run.output'; runId: string; chunk: string }
  | { t: 'run.file_changed'; runId: string; path: string; module: string }
  | { t: 'run.usage'; runId: string; usage: Usage }
  | { t: 'run.finished'; runId: string; ok: boolean; underBudget: boolean }
  | { t: 'quota.updated'; window: QuotaWindow }
  | { t: 'switch.proposed'; taskId: string; from: ModelRef; to: ModelRef; reason: string; autoAt: string }
  | { t: 'switch.confirmed' | 'switch.cancelled' | 'switch.undone'; taskId: string }
  | { t: 'handoff.written'; taskId: string; handoffId: string }
  | { t: 'workflow.step'; taskId: string; module: string; step: number; total: number; role: Role }
  | { t: 'workflow.finished'; taskId: string; module: string; slug: string }
  | { t: 'city.updated'; buildings: Building[] }
  | { t: 'xp.gained'; amount: number; reason: string }
  | { t: 'achievement.unlocked'; id: string };
```

---

## 15. Plan por fases y criterios de aceptación

### Fase 1 — Núcleo útil (lo primero)
- Adaptadores Claude Code y Gemini CLI con stream a terminales xterm.
- Context Hub MCP (get_project_context, save_decision, write_handoff/get_handoff, search_memory) + sincronización de `CONTEXT.md`.
- Botón **Pasar la posta** manual.
- Registro de `usage_events` y píldoras de cuota en la barra superior.

✅ Acepta si: lanzo una tarea en Claude, la paso a Gemini con un clic y Gemini continúa usando el handoff sin que yo copie nada; veo los tokens de ambas ejecuciones.

### Fase 2 — Router y cuotas
- Clasificador, tabla de asignación editable, Neon por defecto y override manual.
- Selección consciente de cuota, aviso animado de cambio con cuenta regresiva, deshacer.
- Widget **Cuotas y uso** (también en la bandeja del sistema) con predicción y esfuerzo.
- Kanban completo.

✅ Acepta si: al simular el 95 % de cuota sale el aviso, puedo cancelar o confirmar, y la tarea sigue en el otro proveedor con contexto.

### Fase 3 — Flujos y canvas
- YAML en `.hub/flujos/`, editor, generación por descripción, biblioteca, disparadores.
- Canvas de agentes con React Flow, worktrees, diff y merge.

### Fase 4 — Ciudad y juego
- Análisis del repo → edificios y layout persistente; render 3D; operarios y etapas por paso; pisos ganados.
- XP, niveles, logros, objetivos semanales y cosméticos.
- Modo Arena.

---

## 16. Preguntas abiertas (preguntar al usuario, no inventar)
1. ¿Gemini CLI expone Gemini 4 (Neon, Carbon, Argon, Hydrogen) con la suscripción Google AI Ultra? ¿Cuáles son los IDs exactos?
2. ¿Qué modelo de Claude usar como respaldo de la fila "Defecto"?
3. ¿Precios de API actuales para el costo equivalente? (Cargarlos en `model_prices`.)
4. ¿Límites reales de cuota por plan, si el CLI no los expone?
5. ¿Tauri o Electron? (Recomendado: Tauri.)
6. ¿La app es solo para uso propio o se venderá? Afecta el licenciamiento y los términos de uso de cada proveedor, que hay que revisar.

## 17. Cómo trabajar (para el agente)
- Empieza por la **Fase 1**; no avances de fase sin que pasen sus criterios de aceptación.
- Antes de escribir un adaptador, ejecuta el `--help` del CLI y documenta los flags reales en `packages/adapters/<id>/NOTES.md`.
- Tests: unitarios para router, usage (proyecciones) y gamification (reglas de XP y logros); de integración para los adaptadores con un CLI simulado (fake binary que emite el stream).
- Registra tus decisiones de arquitectura en `docs/decisions/` (formato ADR corto).
- Si algo de este documento choca con la realidad de un CLI, **pregunta** en vez de improvisar.
