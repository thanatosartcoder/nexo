# Fase 19 · Tabla de prioridad de modelos e IA local: diseño

**Estado:** Borrador · **Fecha:** 2026-12-26

## 1. Objetivo

Hoy el router elige el modelo puntuando unos pocos candidatos por nivel de tarea. Para cada nivel hay una columna de
Claude y otra de Gemini, más el modelo por defecto. La puntuación combina encaje con el nivel, cuota y coste. La
persona no puede decir «primero este, luego este otro». OpenCode no entra en la tabla, y Nexo no tiene ningún proveedor
local.

Al terminar la fase:

- **Prioridad por nivel.** Cada nivel de complejidad tiene una **lista ordenada de modelos** (de 1 a 5 escalones) de
  cualquier proveedor. El router usa **el primer escalón disponible** y solo pasa al siguiente si ese no puede.
- **IA local.** Nexo trata un servidor local compatible con OpenAI (Ollama, LM Studio, llama.cpp, vLLM…) como un
  **proveedor más, «Local»**. Sirve como agente completo en la tabla y para el trabajo interno de Nexo.
- **Modelos de Gemini al día.** La lista de modelos de Gemini se lee de `agy models` en lugar de estar escrita a mano.

## 2. Decisiones de producto

| # | Decisión |
|---|----------|
| 1 | La prioridad se modela **por complejidad de la tarea**: los tramos de nivel actuales («Por defecto», 1-2, 3, 4-5). Se pueden editar las cadenas, no los tramos. |
| 2 | **Orden estricto.** Se usa el primer escalón disponible; no hay puntuación. |
| 3 | IA local = **cualquier servidor compatible con OpenAI**, configurado con una **URL** (y una clave opcional). |
| 4 | Usos del local: **agente completo** (escalón de la tabla) **y trabajo interno** (clasificar, resumir, títulos, borradores de flujos). |
| 5 | El modo agente local se ejecuta **a través de OpenCode**, con un proveedor inyectado. El trabajo interno llama **directamente** al servidor. Nexo no construye un arnés de agente propio. |
| 6 | La lista de modelos de Gemini se lee de **`agy models`**, con caché y con la lista actual como respaldo. |
| 7 | Entrega en **una sola rama y un solo PR** (`feat/phase-19-model-priority`), por tandas internas. |

## 3. Datos

### 3.1 Tabla de prioridad (`AssignmentTable` v2), en `packages/shared/src/types.ts`

```ts
export interface PriorityRow {
  levels: number[];   // [1, 2], [3], [4, 5]
  label: string;      // the same free text as today (translated if it matches the default)
  chain: string[];    // ordered model ids, 1–5, no duplicates
}
export interface AssignmentTable {
  version: 2;
  /** Chain for tasks without a level. */
  defaultChain: string[];
  rows: PriorityRow[];
}
```

- **Ids de modelo:** se usan los del catálogo actual (`claude-opus-5-5`, `gemini-4-neon`, ids de OpenCode…). Los
  modelos locales llevan el prefijo **`local/`** (`local/qwen2.5-coder:14b`) para no chocar con los de OpenCode.
- **Validación al guardar:** cada cadena tiene de 1 a 5 escalones, sin repetidos y sin cadenas vacías.
- **Ids desconocidos:** un id que no está en el catálogo **no se borra**. Se guarda tal cual y en tiempo de ejecución
  cuenta como «no disponible» (§4.1).

### 3.2 Migración v1 → v2 (`packages/router/src/table.ts`)

- `normalizeTable(raw): AssignmentTable` acepta v1 y v2.
- **Fila v1:** `chain = [row.gemini, row.claude]`, el orden en que hoy se listan los candidatos. Se quitan vacíos y
  repetidos.
- **Por defecto:** `defaultChain = [defaultModel, defaultClaude]`.
- **Etiquetas:** se conservan. La traducción de las filas de serie (`state/routingRows.ts`) sigue funcionando porque la
  etiqueta no cambia.
- **Cuándo se migra:** al cargar los ajustes. Se escribe en v2 la próxima vez que se guarden los ajustes. Leer v1 sigue
  siendo posible.
- **`DEFAULT_TABLE`:** pasa a v2 con las mismas cadenas que salen de migrar la tabla de serie actual.

### 3.3 Ajustes de IA local (globales, de la máquina; no por repo)

```ts
local?: {
  baseUrl?: string;                    // '' / undefined = disabled; e.g. http://localhost:11434/v1
  apiKey?: string;                     // optional; stored like the integration credentials
  models?: { id: string; label: string }[];
  modelsAt?: number;                   // when /models was last read
};
internalModel?: string;                // undefined = today's cheap cloud model; or a 'local/…' id
```

- Se guardan con el resto de ajustes globales (`globalPatch` en `routing.ts`), donde ya viven las credenciales de
  integraciones.
- **Si `baseUrl` está vacío,** no hay proveedor local: no aparece en el selector, no se comprueba su estado y Doctor no
  lo menciona.

## 4. Router

### 4.1 Elección al empezar una tarea (`packages/router/src/select.ts`)

`select()` pasa a ser:

```ts
pick(input: {
  chain: string[];
  manual?: string;
  states: Map<string, EscalonState>;
  exclude?: Provider[];
  switchAtPct: number;
}): { chosen?: ModelRef; steps: { model: string; skipped?: Msg }[] }
```

Recorre la cadena en orden. Un escalón se **salta** con un motivo con código cuando:

| Motivo | Código |
|---|---|
| El modelo no está en el catálogo (ya no existe, o local sin ese modelo) | `router.skip.unknownModel` |
| El proveedor está excluido (por ejemplo, el que acaba de agotarse) | `router.skip.excluded` |
| Sesión de 5 h ≥ `switchAtPct` | `router.skip.session` (`pct`) |
| Semanal ≥ 100 % | `router.skip.weekly` |
| La proyección dice que la tarea no cabe | `router.skip.noRoom` |
| Local con el servidor que no responde | `router.skip.offline` |
| CLI del proveedor sin instalar o sin sesión (dato de Doctor/cli-status en caché) | `router.skip.notInstalled` |

- **Asignación manual:** si la tarea tiene una, gana siempre, como hoy.
- **Ningún escalón disponible:** la tarea espera cuota con `quota.noProvider`. Los motivos de cada escalón van anidados
  con `nestMsg`.
- **Se elimina:** `qualityFor`, `quotaPenalty`, `DEFAULT_DEFAULT_BONUS`, el peso de coste y `TIERS`. Esto incluye
  comprobar quién más los usa, como el clasificador o las proyecciones.
- **Se mantiene:** `projection` y `price`, porque las usan «no cabe» y Cuotas.
- **Modelos locales:** no tienen ventanas de cuota. Su disponibilidad depende solo de que el servidor responda y de que
  el modelo esté en la lista.

### 4.2 Por qué se eligió

- La tarea guarda los pasos de la elección (`routeSteps: {model, skipped?: Msg}[]`) junto al modelo elegido.
- El detalle de la tarea lo muestra así: «Escalón 2: Gemini Hydrogen. El 1, Haiku, tiene la sesión al 97 %.»

### 4.3 Durante la tarea

- **Cambio por cuota** (aviso de 6 s, `switch.proposed`): propone el **siguiente escalón disponible** de la misma
  cadena, a partir del actual. Pasa el contexto como hoy.
- **Servidor local caído a mitad de run:** error con código `local.unreachable` y la misma propuesta de cambio al
  siguiente escalón.
- **Sin escalones restantes:** la tarea se pausa esperando cuota.
- **Flujos:** sin cambios. Cada paso ya fija su `model` y su `fallback` opcional (`workflows/schema.ts`), así que se
  respetan como una asignación manual. El presupuesto de trabajo automático sigue siendo por proveedor; el local no
  cuenta.

### 4.4 Simulador

El simulador de Ajustes («Simular: Claude al 95 %») muestra, para cada nivel, qué escalón se elegiría con la cuota
actual o la simulada. Usa la misma función `pick()`.

## 5. Proveedor local

### 5.1 Tipo de proveedor

- `Provider` gana `'local'`.
- Se revisan todos los `switch` o `Record<Provider, …>`: colores de la ciudad, iconos, Cuotas, notificaciones y
  presupuestos. Para `local` hay: «Local · sin límite» en Cuotas, un color propio para los obreros de la ciudad y ningún
  presupuesto.

### 5.2 Adaptador `packages/adapters/src/local/`

- `listModels()`: `GET {baseUrl}/models` con un timeout de 2 s. Devuelve `{ id: 'local/<id>', label: '<id> · Local',
  provider: 'local' }`.
- `health()`: lo mismo, con una caché de 30 s. Solo se llama si algún escalón o `internalModel` usa un modelo local.
- **Modo agente:** extiende el adaptador de OpenCode. Lanza `opencode` con este `OPENCODE_CONFIG_CONTENT`:
  ```json
  { "permission": { "*": "ask" },
    "provider": { "nexo-local": { "npm": "@ai-sdk/openai-compatible", "name": "Local",
      "options": { "baseURL": "<baseUrl>", "apiKey": "<apiKey?>" },
      "models": { "<id>": { "name": "<id>" } } } } }
  ```
  El modelo se pasa como `nexo-local/<id>`. Usa la misma política de permisos y el mismo ACP que OpenCode, y no toca la
  configuración de OpenCode de la persona.
- **`structured()` (trabajo interno):** `POST {baseUrl}/chat/completions` con
  `response_format: { type: 'json_schema', … }`. Si el servidor rechaza el esquema, se reintenta una vez pidiendo JSON en
  el prompt. La salida se valida igual que ahora, y el uso de tokens se toma del campo `usage` si existe.
- **Coste:** 0, sin ventanas de cuota.

### 5.3 Trabajo interno

- Los usos internos actuales (el clasificador del router, `Organizar con IA`, la generación de flujos, los resúmenes y
  títulos) pasan por una única función, `internalStructured(req)`.
- Esa función usa `internalModel` si está configurado. Si es local y falla (servidor caído, JSON inválido tras el
  reintento), usa el modelo de la nube actual y emite **una sola vez** el aviso `local.internalFallback`, hasta que el
  local vuelva a responder.

### 5.4 Privacidad

Si `baseUrl` no es `localhost`, `127.0.0.1` ni `[::1]`, Ajustes muestra un aviso con código: «tu código se enviará a
esta dirección».

### 5.5 Prueba previa (primera tarea del plan)

OpenCode instala el paquete del proveedor compatible con OpenAI la primera vez, y para eso necesita red. Antes de
construir el adaptador hay que comprobar, con un servidor local real y OpenCode, que una tarea pequeña de agente
funciona con el proveedor inyectado: lee, edita y ejecuta un comando permitido.

**Plan B** si no funciona: la persona configura el proveedor una vez en su OpenCode, y Nexo detecta los modelos `ollama/…`
o `lmstudio/…` como locales: sin cuota, con estado del servidor por la URL. El resto del diseño no cambia.

### 5.6 Estimaciones según el equipo (añadido el 2026-12-26)

Al usar IA local, Nexo explica qué modelos le sirven a la persona según su equipo. Las cifras son **aproximadas**, y la
interfaz lo dice.

- **Datos del equipo** (`packages/core/src/machine.ts`). Se leen en local con `node:os` y `fs.statfs`, y nunca salen de
  la máquina:
  - la RAM total y libre;
  - el chip (`os.cpus()[0].model`);
  - si la memoria es compartida: macOS en arm64 (Apple Silicon) sí; en el resto se supone GPU con VRAM desconocida;
  - el disco libre donde Ollama guarda los modelos: `OLLAMA_MODELS` o `~/.ollama/models`, o su carpeta superior si aún
    no existe.
- **Datos de los modelos.** Si el servidor es Ollama (responde `GET {raíz}/api/tags`, donde la raíz es `baseUrl` sin
  `/v1`), Nexo lee:
  - de `/api/tags`: el tamaño (`size`), `details.parameter_size` y `details.context_length`;
  - de `/api/show`: `capabilities`, que dice si el modelo admite `tools`, y `general.parameter_count`;
  - de `/api/ps`: el contexto con el que está cargado de verdad (`context_length`).

  Con otros servidores (LM Studio, vLLM) solo hay ids, y la estimación se muestra como «sin datos».
- **Modelos de la nube de Ollama.** Un modelo con sufijo `-cloud` o `:cloud`, o con un tamaño menor de 1 MB en
  `/api/tags`, se marca como **«nube de Ollama»**: no se ejecuta en la máquina, sino en servidores externos. Lleva el
  aviso de privacidad de §5.4 y no se le calcula estimación.
- **Estimación de memoria** (función pura `estimateFit` en `packages/router` o `core`):
  - `necesaria ≈ tamaño en disco + memoria del contexto`;
  - `memoria del contexto ≈ 0,125 GB × (contexto / 1024) × (parámetros en miles de millones / 10)`. Con `qwen3:14b` a
    32k da unos 15 GB, y Ollama midió 14 GB;
  - `presupuesto` = el 75 % de la RAM total si la memoria es compartida, o el 60 % si no;
  - el resultado es **«va bien»** si la necesaria es ≤ el 80 % del presupuesto, **«justo»** si es ≤ el presupuesto, y
    **«no cabe»** en otro caso.
- **¿Sirve como agente?** Un modelo sirve como agente si:
  - admite `tools`;
  - tiene un contexto de carga de 32 768 o más (si no se conoce, «sin datos»);
  - no está en «no cabe»;
  - y, si se midió en «Probar conexión», su primera respuesta tarda menos de 60 s.

  En otro caso se marca **«solo trabajo interno»**.
- **Modelos recomendados.** Es una lista fija en Nexo (`LOCAL_RECOMMENDATIONS`). Cada modelo de código va con su nombre,
  el comando `ollama pull`, el tamaño aproximado en disco y los parámetros:
  - pequeño: `qwen2.5-coder:3b`, unos 1,9 GB;
  - mediano: `qwen2.5-coder:7b`, unos 4,7 GB;
  - grande: `qwen2.5-coder:14b`, unos 9 GB;
  - muy grande: `qwen2.5-coder:32b`, unos 20 GB.

  Cada uno se marca según si cabe en la RAM y en el disco libre. Nexo **no descarga** modelos; solo muestra el comando.
- **Avisos** (con código, en «Probar conexión» y en Doctor):
  - `local.smallContext`: el contexto de carga es menor de 32 768. La solución es `OLLAMA_CONTEXT_LENGTH=32768` o el
    ajuste de contexto del servidor.
  - `local.slowFirstToken`: la primera respuesta tardó más de 60 s.
  - `local.cloudModel`: el modelo se ejecuta en la nube de Ollama.
  - En el texto de ayuda: Ollama atiende una petición a la vez por defecto (`OLLAMA_NUM_PARALLEL`), y OpenCode hace una
    petición extra para el título.

## 6. Modelos de Gemini dinámicos

- `AntigravityAdapter.listModels()` ejecuta `agy models`, con un timeout de 20 s y una caché en el core de 1 h. Se
  puede refrescar desde Ajustes.
- **Análisis de la salida:** líneas `id<TAB>nombre`. Las variantes de esfuerzo (`-low`, `-medium`, `-high`, `-xhigh`)
  se agrupan en un solo modelo con el id base (`gemini-4-hydrogen`, `gemini-helium`) y el nombre sin el sufijo
  («Gemini Hydrogen»). `agyModelId(model, effort)` sigue componiendo el id con esfuerzo y, si esa variante no existe,
  usa la más cercana.
- **Filtrado:** se ignoran los `gemini-pro-orchestrator*` y los modelos de Claude servidos por Antigravity, porque Nexo
  usa Claude a través de Claude Code.
- **Respaldo:** si `agy` no está o falla, se usa la lista escrita a mano actual.
- **Ajustes:** se quita la nota sobre «Gemini 4 Argon» (`settings.routing.argonNote` o similar) en es y en.

## 7. Doctor

Comprobaciones nuevas, con código (`doctor.local.*`):

- `local.server`: responde o no, y cuántos modelos tiene. Solo aparece si `baseUrl` está configurado.
- `local.opencode`: OpenCode es necesario para el modo agente local. Si falta, es un aviso y se explica que el trabajo
  interno funciona sin él.
- `routing.staleModels`: escalones de la tabla que apuntan a ids que no están en el catálogo. Lista los modelos y su
  fila.
- `local.context`: el contexto de carga de Ollama es menor de 32 768 (§5.6). Es un aviso y solo aparece si el dato se
  conoce.

## 8. Interfaz

### 8.1 Ajustes → Enrutamiento de modelos

- **Filas:** una por tramo, con su descripción.
- **Escalones:** dentro de cada fila, los escalones van como **chips numerados** en horizontal. Cada chip lleva el icono
  del proveedor, el nombre del modelo y el estado del momento: disponible, sesión al N %, servidor apagado, el modelo ya
  no existe…
- **Editar la cadena:**
  - Cada chip tiene botones **← / →** para reordenar (accesibles con teclado; no se usa arrastrar y soltar) y **✕** para
    quitarlo. El último escalón no se puede quitar.
  - **«+ Añadir»** abre el selector de modelos actual, agrupado por proveedor (Claude, Gemini, OpenCode, Local). Solo se
    puede si la cadena tiene menos de 5 escalones.
- **Resumen por fila:** «Ahora usaría: X (motivo de los saltados)», calculado con `pick()`.
- **Restaurar valores de serie:** un botón que vuelve a `DEFAULT_TABLE`.

### 8.2 Ajustes → IA local (sección nueva)

- **Conexión:** campo de URL con los atajos «Ollama» (`http://localhost:11434/v1`) y «LM Studio»
  (`http://localhost:1234/v1`), y una clave opcional.
- **«Probar conexión»:** muestra los modelos, la latencia de una llamada mínima y si devuelve JSON con esquema.
- **Selector «Trabajo interno»:** «Modelo de la nube (actual)» o uno de los modelos locales.
- **Aviso de privacidad** de §5.4.
- **«Tu equipo y modelos»** (§5.6): la RAM, el chip y el disco libre. Una lista de los modelos instalados, cada uno con:
  - su estimación (va bien, justo o no cabe);
  - «sirve como agente» o «solo trabajo interno»;
  - la etiqueta «nube de Ollama» si corresponde.

  Debajo, los modelos recomendados con su comando `ollama pull` y si caben. Todo se presenta como aproximado.

### 8.3 Otros sitios

- **Detalle de la tarea:** los pasos de la elección (§4.2).
- **Cuotas:** la fila «Local · sin límite».
- **Ciudad:** el color de los obreros locales en la leyenda.

### 8.4 Restricciones

- **CSS:** el presupuesto va a 89,22 de 90 kB. La interfaz se construye **solo con clases y componentes existentes**:
  chips de proveedor, botones de icono, el selector de modelo y los campos de Ajustes. Si hiciera falta CSS nuevo, se
  dice y se decide antes de añadirlo.
- **i18n:** todo el texto va por `t()` en es y en, y los motivos llevan código (`router.skip.*`, `local.*`,
  `doctor.local.*`). `check-i18n` estricto se mantiene en 0.
- **Rendimiento:** se aplica el checklist de `docs/PERFORMANCE.md`. El JS de entrada se compara con el commit anterior,
  y el adaptador local y el analizador de `agy` viven en el core, no en el escritorio.

## 9. Tests

- **Router:**
  - orden estricto y cada motivo de salto;
  - el último escalón agotado (espera cuota);
  - la asignación manual;
  - el cambio a mitad de tarea al siguiente escalón, incluido el local caído;
  - `routeSteps`.
- **Migración:**
  - la tabla de serie v1, filas editadas y v1 con huecos o repetidos;
  - v2 válida e inválida;
  - leer v1 y escribir v2.
- **Adaptador local**, con un servidor HTTP falso compatible con OpenAI dentro del test:
  - `/models`, el timeout y el servidor caído;
  - `json_schema` y el reintento sin esquema;
  - `usage`.
- **OpenCode con el proveedor local:** el `OPENCODE_CONFIG_CONTENT` contiene los permisos, el proveedor y el modelo
  `nexo-local/<id>`.
- **Trabajo interno:** el fallback a la nube y el aviso único.
- **Antigravity:** el análisis de una salida grabada de `agy models` (agrupar el esfuerzo, filtrar orquestadores y
  Claude), la caché y el respaldo.
- **Equipo y estimaciones:**
  - `estimateFit` con casos conocidos (`qwen3:14b` a 32k en 24 GB compartidos da «va bien» o «justo»; un modelo de 20 GB
    en 16 GB da «no cabe»);
  - la detección de modelos de la nube;
  - «sirve como agente»;
  - el análisis de `/api/tags`, `/api/show` y `/api/ps` con un servidor falso;
  - `readMachine` con `os` y `statfs` inyectados.
- **Doctor:** `local.server`, `local.opencode`, `local.context` y `routing.staleModels`.
- **Escritorio:** las funciones del resumen por fila y del reordenado o añadido (límites 1–5, sin repetidos), y el aviso
  de privacidad.
- **Manual:** la prueba previa (§5.5) y una tarea de punta a punta con un modelo local en la app real.

## 10. Tandas

1. **Prueba previa:** OpenCode con el proveedor local inyectado (§5.5). Decide entre el plan A y el plan B.
2. **Datos, migración y router:** §3.1–3.2 y §4.
3. **Proveedor local y trabajo interno:** §3.3 y §5, incluidas las estimaciones según el equipo de §5.6.
4. **Gemini dinámico y Doctor:** §6 y §7.
5. **Interfaz y documentación:** §8, README/README.es, STATUS/ESTADO y las notas de implementación de este spec.

## 11. Fuera de alcance

- Editar los tramos de nivel o añadir tramos nuevos.
- Perfiles de prioridad con nombre («Ahorro», «Solo local»).
- Un arnés de agente propio para modelos locales.
- Descargar o gestionar modelos locales desde Nexo: eso lo hacen Ollama o LM Studio.
- Prioridad por rol de flujo o por repo.

## 12. Notas de implementación

Decisiones tomadas durante la ejecución que precisan o se apartan del spec.

**Prueba previa (§5.5)**
- Se confirma el plan A: OpenCode 1.18.33 acepta el proveedor `nexo-local` inyectado sin paso de instalación. `gemma4:e4b` funciona como agente y ejecuta herramientas.
- `qwen3:14b` agotó el tiempo a 32k de contexto.
- El contexto por defecto de Ollama (4096) es demasiado pequeño para usarlo como agente; de ahí el consejo de `OLLAMA_CONTEXT_LENGTH=32768` y el check `local.context`.

**Desviaciones y decisiones**
- Los modelos inyectados llevan `tool_call: true`, porque la ejecución buena de la prueba previa lo usaba.
- La prueba de esquema de `local.test` espera hasta 90 s. Un tiempo agotado cuenta como primer token lento y deja `jsonSchema` sin definir (desconocido), no en falso.
- Restaurar los valores por defecto envía `table: null` en `settings.update`; el tipo del parche admite `null`.
- `updateSettings` valida la tabla v2 tal como llega y guarda la normalizada.
- Al agotarse el último escalón se devuelve `quota.noProvider`, sin saltar a otros proveedores.
- La clave de la API local: la máscara `••••` está reservada (no vale como clave) y `''` la borra. Se redacta en el core al emitir los ajustes y se conserva si el parche no la trae. Solo se reutiliza para la misma `baseUrl`.
- `local.testResult.models` pasó a llamarse `ids`, y trae además `fits`, `machine` y `recommendations`.
- Evento `routing.preview` con deduplicación, reenviado entre repos.
- Los catálogos de modelos se sincronizan entre repos.
- `notInstalled` se infiere del proveedor que da el id cuando el adaptador no está instalado, para que el motivo sea alcanzable.
- El adaptador local cuenta como instalado si hay `baseUrl`; si el servidor no responde, `listModels` devuelve el `local.models` en caché.
- Color propio para lo local: `levelMid` (comparte tono con el aviso y el nivel 3; aceptable por estar en zonas distintas de la interfaz).
- El trabajo interno vuelve a la nube con un aviso único cuando el modelo local falla.

**Menores aplazados (seguimiento)**
- M-5: `routeSteps` en la ruta de tareas en cola.
- M-6: parseo de ajustes en el camino caliente.
- M-8: refresco del catálogo de `agy` por TTL.
- M-9: un solo aviso por repo.
- M-10: estado en vivo de los chips posteriores al escalón elegido.
- Comentario de documentación apilado en `orchestrator.ts` (`testLocal` perdió el suyo).
- Sincronización del campo de URL mientras se escribe.
