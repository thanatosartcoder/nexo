# Fase 20: Ajustes por secciones y Lumi, la mascota

**Fecha:** 2026-12-27 · **Rama:** `feat/phase-20-settings-lumi` · **Estado:** diseño aprobado en conversación, pendiente de revisión del spec

## 1. Objetivo

Dos mejoras de la interfaz de Nexo:

1. **Ajustes por secciones.** La pantalla de Ajustes es hoy una sola columna con 16 bloques, y hay que hacer demasiado scroll. Pasa a tener un menú vertical con 7 secciones.
2. **Lumi, la mascota.** Lumi es un pulpo, el coordinador de la ciudad. Sus tentáculos representan a los agentes en marcha.

Lumi aparece en cuatro sitios:
- en la barra superior, como compañero;
- en los avisos importantes, que anuncia con un globo;
- en la ciudad, en 3D;
- en las pantallas vacías.

## 2. Alcance

**Entra:**
- Ajustes con 7 secciones, menú lateral y la última sección recordada.
- El componente SVG `<Lumi>`, con 5 estados de ánimo y 3 tamaños.
- La función pura `lumiMood()`, que calcula el ánimo a partir del estado del store.
- Lumi en la barra superior, con tooltip, globos de eventos y un panel con resumen.
- Lumi en 3D en la ciudad: estanque, tentáculos iluminados y bolas de luz hacia los edificios.
- `<EmptyState>` con Lumi en 6 poses, para las pantallas vacías.
- Un interruptor «Lumi» en Ajustes → General.

**No entra (fases futuras):** onboarding con Lumi, cosméticos o logros de Lumi, Lumi en el informe semanal y Lumi en la ventana de la bandeja (tray).

## 3. Ajustes por secciones

### 3.1 Agrupación

| Sección (id) | Contenido (bloques actuales) |
|---|---|
| **General** (`general`) | Idioma, Gradiente de fondo, Notificaciones y barra de menús, Lumi (nuevo, §8) |
| **Modelos y enrutado** (`routing`) | Tabla de asignación, Cambio de suscripción, Presupuesto para trabajo automático, Clasificador, Precios equivalentes |
| **IA local** (`local`) | IA local (con la vista 3D del equipo) |
| **Proveedores** (`providers`) | CLIs instalados y sesión, Modelos de OpenCode |
| **Código y git** (`code`) | Código y git, Comandos permitidos, Grafo de código |
| **Workspaces** (`workspaces`) | Perfiles de workspace |
| **Integraciones** (`integrations`) | Integraciones · Importar tickets |

Si al implementar aparece algún bloque que no está en la tabla, va a la sección que mejor encaje y se anota en §11.

### 3.2 Comportamiento

- **Menú vertical** dentro de la pantalla, a la izquierda, de unos 200 px. Cada sección tiene un icono de `lucide-react` y su nombre, y la activa se resalta.
  - Accesibilidad: el menú es un `role="tablist"` con `aria-orientation="vertical"`. Las flechas arriba y abajo mueven la selección, e Inicio y Fin saltan a la primera y a la última.
- **Una sola sección visible.** Al cambiar de sección, el contenido vuelve arriba.
- **Recuerda la última sección** en `localStorage`, con la clave `nexo.settings.section`. La primera vez se abre General.
- **Enlaces directos.**
  - El store expone `openSettings(section?: SettingsSection)`, que hace `setSection('settings')` y fija la sección.
  - Los sitios que hoy llevan a Ajustes la usan con su sección: `TasksScreen.tsx:254`, `TopBar.tsx:377/664/830` y `DoctorModal.tsx:358`. Por ejemplo, la cuota lleva a `routing`, y un CLI ausente lleva a `providers`.
  - Si un enlace no sabe qué sección abrir, no la indica y se abre la última recordada.
- **Ventana estrecha** (menos de 900 px de ancho del área de contenido): el menú pasa a ser una fila de pestañas con scroll horizontal.
- **Paleta de comandos:** si ya busca ajustes, abre la sección correcta. Si no lo hace, queda fuera del alcance.

### 3.3 Estructura del código

- `SettingsScreen.tsx` (unas 1400 líneas) se divide en `screens/settings/` con estos archivos:
  - `SettingsScreen.tsx`, el contenedor con el menú;
  - un archivo por sección: `GeneralSection.tsx`, `RoutingSection.tsx`, `LocalAiSection.tsx`, `ProvidersSection.tsx`, `CodeSection.tsx`, `WorkspacesSection.tsx`, `IntegrationsSection.tsx`;
  - `sections.ts`, con los ids, iconos, claves i18n y el orden.
- **Los bloques se mueven, no se reescriben.** Se conservan sus props, textos y comportamiento, y sus tests siguen pasando.
- Las secciones se cargan sin `lazy`: son pequeñas y ya están en el chunk principal.

## 4. El componente `<Lumi>`

### 4.1 API

```ts
type LumiMood = 'idle' | 'working' | 'success' | 'error' | 'sleeping';
type LumiPose = 'default' | 'notebook' | 'fishing' | 'sandcastle' | 'drawing' | 'reading' | 'trophy';
interface LumiProps {
  mood: LumiMood;
  /** Provider of each lit tentacle, at most 8. */
  agents?: Provider[];
  size: 'sm' | 'md' | 'lg';
  pose?: LumiPose;
  /** Accessible description, already translated. */
  label: string;
}
```

### 4.2 Arte

- **SVG dibujado a mano en un componente de React.** Lleva gradientes radiales y highlights, como el boceto aprobado, y no carga ninguna imagen externa.
  - La cabeza (manto) lleva un gradiente según el ánimo: azul en `idle` y `working`, verde en `success`, rojo en `error` y gris en `sleeping`.
  - Tiene ojos con brillo, mejillas, boca expresiva y ocho tentáculos.
- **Tentáculos:** se iluminan tantos como `agents.length`, como máximo 8, cada uno con el color de su proveedor (`providerColor` de `@hub/ui`). El resto quedan en reposo, en azul oscuro. En `md` y `lg` llevan ventosas y en `sm` no.
- **Tamaños:**
  - `sm` (unos 28 px): sin ventosas, sin manchas y con los tentáculos simplificados.
  - `md` (unos 64 px).
  - `lg` (unos 160 px): con todo el detalle.
- **Poses** (solo con `lg`): un accesorio y los tentáculos en otra posición. La libreta, la caña, el castillo, la tinta en el aire, el libro y el trofeo son formas SVG simples.
- **Expresiones por ánimo:**

| Ánimo | Ojos | Boca | Extra |
|---|---|---|---|
| `idle` | abiertos, parpadeo ocasional | sonrisa | flota despacio |
| `working` | concentrados (arcos) | «o» pequeña | tentáculos activos balanceándose |
| `success` | felices (arcos hacia arriba) | abierta y sonriente | brazos arriba, chispas que suben |
| `error` | abiertos con cejas | ondulada | temblor, nube de tinta |
| `sleeping` | cerrados (líneas) | pequeña | más hundido, «zz» que sube |

### 4.3 Animación y estilos

- Solo CSS: `@keyframes` con nombres con prefijo `lumi-`, en el `<style>` de `<LumiStyles />` (ver abajo).
- **Sin clases nuevas de Tailwind ni CSS global.** El CSS está en 89.22 de 90 kB.
- Los keyframes son `lumi-bob`, `lumi-blink`, `lumi-sway`, `lumi-shake` y `lumi-rise`.
- Con `prefers-reduced-motion: reduce` todas las animaciones quedan desactivadas mediante una media query dentro del mismo `<style>`, y solo cambian la expresión y los colores.
- Para que el `<style>` no se duplique, los keyframes y la media query viven en un único `<LumiStyles />` montado una vez en `App` (un `<style>` de React, no CSS global). Si el interruptor está apagado, no se monta.

### 4.4 Accesibilidad

- `role="img"` y `aria-label={label}`. Ejemplo: «Lumi: 3 agentes trabajando».
- Las piezas decorativas llevan `aria-hidden`.

## 5. `lumiMood()`: de dónde sale el ánimo

Es una función pura en `state/lumi.ts`, testeable. Solo lee datos que el store ya tiene; no hay cambios en el core.

```ts
interface LumiInput {
  running: { provider: Provider }[];   // tasks with status running
  flash?: { mood: 'success' | 'error'; until: number };  // last notable event
  allChainsExhausted: boolean;          // every step of every chain out of quota
  now: number;
}
function lumiMood(x: LumiInput): { mood: LumiMood; agents: Provider[] };
```

- **Prioridad:**
  1. `flash`, si todavía está vigente (`now < until`).
  2. `sleeping`, si `allChainsExhausted` y no hay nada en marcha.
  3. `working`, si hay tareas en marcha.
  4. `idle` en cualquier otro caso.
- El `flash` dura unos 4 s (`LUMI_FLASH_MS = 4000`). Lo dispara la cola de globos (§6.2) cuando muestra un evento `success` o `error`.
- `agents` son los proveedores de las tareas en marcha, en orden de inicio y como máximo 8.
- **«Sin cuota en toda la cadena»:** se calcula con el `routePreview` de la Fase 19. Es cierto cuando ninguna fila tiene `chosen` y todos sus pasos tienen como motivo `session` o `weekly`.

## 6. Lumi en la barra superior

### 6.1 El compañero

- Va a la izquierda de la barra superior (`TopBar.tsx`), como un logo vivo, con `<Lumi size="sm">`.
- Al pasar el ratón crece un poco (escala unos 1.15, transición de transform) y muestra un tooltip con el resumen, por ejemplo «3 agentes trabajando · Claude al 90%».
- Al hacer clic abre el panel (§6.3).

### 6.2 Los globos

**Eventos que generan globo:**

| Evento (origen) | Ejemplo de texto (es) | Ánimo | Destino al hacer clic | Preferencia |
|---|---|---|---|---|
| Tarea terminada, lista para revisar | «"{title}" está lista para revisar» | success | la tarea | `workflowFinished` |
| Tarea fallida o tests fallidos | «"{title}" falló en las pruebas» | error | la tarea | `testsFailed` |
| Cambio de modelo a mitad de tarea (sin confirmación) | «Cambié a {model}: se acabó la cuota de {provider}» | working | la tarea | `quotaExhausted` |
| Sin cuota en toda la cadena | «Sin cuota en toda la cadena; pauso hasta las {time}» | sleeping | Cuotas | `quotaExhausted` |
| PR mergeado | «¡PR #{n} mergeado!» | success | el PR | `prOrCi` |
| CI de un PR fallido | «El CI del PR #{n} falló» | error | el PR | `prOrCi` |

**Comportamiento:**
- **Cola en `state/lumiBubbles.ts`,** con funciones puras más un slice del store. Muestra un globo cada vez, durante 5 s (`LUMI_BUBBLE_MS = 5000`). El tiempo se pausa con el ratón encima, y la cola guarda como máximo 5 globos (si llega uno más, se descarta el más antiguo).
- **Respeta las `NotificationPrefs`** que ya existen: si una preferencia está desactivada, ese evento no genera globo.
- **Origen de los eventos:** se reutilizan los mismos puntos del store que hoy generan esos toasts y avisos. Esos eventos pasan a ser globos y dejan de ser toasts; el resto de toasts sigue igual.
- **El globo** sale de Lumi hacia abajo y a la derecha, con su pico apuntando a Lumi. Usa estilos que ya existen (`glass`, borde, sombra), sin clases nuevas. Lleva `role="status"` y `aria-live="polite"`.
- **`SwitchNotice`:**
  - Los cambios de modelo que no piden confirmación pasan al globo.
  - Cuando el cambio pide confirmación, `SwitchNotice` sigue apareciendo con sus botones.
- **Interruptor apagado (§8):** los eventos vuelven a ser toasts normales, como antes de esta fase.

### 6.3 El panel

- Es un popover bajo la barra superior que se cierra con Escape o con un clic fuera. Sigue el patrón de los menús que ya existen en `TopBar.tsx`.
- **Contenido:**
  1. `<Lumi size="md">` con el ánimo actual y una frase de estado.
  2. Las tareas en marcha: un punto del color de su tentáculo, el título y el modelo. Al hacer clic se abre la tarea.
  3. La cuota más usada de cada proveedor, como una barra pequeña (reutilizando lo de Cuotas si es posible).
  4. Las últimas 5 cosas que anunció Lumi, con la hora. Al hacer clic se va al destino del globo.

## 7. Lumi en la ciudad (3D)

### 7.1 Lugar

- Un estanque redondo al borde de la ciudad, junto a la plaza principal.
- Lo coloca la función pura `lumiSpot(buildings, roads)`, que busca la esquina libre más cercana al centro, fuera de las huellas de los edificios y las carreteras. Así se adapta cuando la ciudad crece.
- El agua es un disco con `meshPhysicalMaterial` (transmisión baja, roughness baja y clearcoat), rodeado de un anillo de piedras sencillas.

### 7.2 Modelo

- Geometría hecha en código: un nuevo archivo `city/Lumi3D.tsx`, dentro del chunk lazy de la ciudad.
- **Manto:** una esfera deformada, con `meshPhysicalMaterial` y clearcoat. Su color sigue el ánimo con las mismas paletas que el SVG.
- **Ocho tentáculos:** `TubeGeometry` sobre curvas Catmull-Rom. La animación mueve los puntos de control en `useFrame`, con una oscilación suave. Los tentáculos activos llevan un material emisivo con el color de su proveedor.
- **Ojos:** esferas blancas con la pupila oscura.
- Usa las luces de la ciudad, sin luces nuevas salvo un brillo pequeño en los tentáculos activos.

### 7.3 Comportamiento

- **Mismo ánimo y mismos tentáculos que en la barra superior,** con los datos que da `lumiMood()`.
- **Repartir trabajo:** cuando una tarea pasa a «running», una bola de luz del color de su proveedor sale de Lumi y viaja en arco hasta el edificio de esa tarea. Dura unos 1.2 s. A la vez, el tentáculo correspondiente apunta hacia el edificio.
- **`error`:** una nube de tinta (sprites oscuros que se desvanecen) en el agua.
- **PR mergeado:** una fuente de chispas sale del agua.
- **`sleeping`:** Lumi queda medio sumergido.
- **Al hacer clic** se abre el mismo panel que en la barra superior (§6.3).

### 7.4 Rendimiento

- **Sin canvas nuevo:** va dentro de la escena de la ciudad.
- **Con `lowGpu`:**
  - el agua es un `meshStandardMaterial` sin reflejos;
  - los tentáculos tienen la mitad de segmentos;
  - no hay chispas, tinta ni bolas de luz.
- **Con movimiento reducido:** Lumi flota quieto, sin balanceo, y solo cambia de color y de expresión.
- **Bucle de render:** Lumi no cambia el `frameloop` de la ciudad.
  - Si la ciudad está en `'demand'`, Lumi solo invalida mientras duran las animaciones puntuales (bola de luz, chispas, tinta) y, cuando terminan, se queda quieto.
  - El balanceo suave en reposo solo corre cuando la ciudad ya está en `'always'`.

## 8. Interruptor «Lumi»

- **Ajuste nuevo** en `HubSettings`: `mascot?: boolean`, con `true` por defecto (si falta el ajuste, cuenta como activado). Está en Ajustes → General y se guarda con el `settings.update` de siempre.
- **Desactivado:**
  - no hay Lumi en la barra superior;
  - los globos vuelven a ser toasts;
  - `<EmptyState>` muestra solo el texto y el botón;
  - Lumi no aparece en la ciudad.
- **Movimiento reducido:** se respeta siempre, aunque el interruptor esté activado.

## 9. Pantallas vacías: `<EmptyState>`

- **Componente:** `components/EmptyState.tsx`, con estas props:

```ts
{ pose: LumiPose; title: string; hint?: string; action?: { label: string; onClick: () => void } }
```

- **Uso:**

| Pantalla (clave actual) | Pose | Título / botón (es, orientativo) |
|---|---|---|
| Tareas (`tasks.list.empty`) | `notebook` | «Nada en marcha. ¿Qué construimos?» · **Nueva tarea** |
| PRs (`prs.empty.*`, salvo búsqueda) | `fishing` | «Ningún PR por aquí» · **Crear PR** |
| Worktrees (`worktrees.empty`) | `sandcastle` | «Sin worktrees activos» |
| Lienzo (`canvas.empty`, `canvas.emptyEditing`) | `drawing` | «Lienzo en blanco» · **Añadir paso** |
| Contexto (`context.memory.contextEmpty`, `context.prompts.noneYet`, `context.rules.noneYet`) | `reading` | «Aún no hay nada guardado» · **Crear** |
| Logros (`achievements.empty`) | `trophy` | «Tu primer logro está a una tarea» |

- **Los estados vacíos de búsqueda sin resultados** (`*.noneMatch`, `prs.empty.search`) se quedan con su texto, sin Lumi.
- **Los botones** usan las acciones que cada pantalla ya tiene. Si una pantalla no tiene una acción obvia, no lleva botón.

## 10. Restricciones y verificación

- **Presupuestos:**
  - CSS ≤ 90 kB (hoy 89.22): sin clases nuevas de Tailwind ni CSS global.
  - JS index ≤ 450 kB (hoy 153.64): el SVG de Lumi y la cola de globos van en el index, con un objetivo de ≤ +10 kB entre los dos.
  - `Lumi3D` va en el chunk lazy de la ciudad.
  - `grep -c ZodError` en el chunk index debe dar 0.
- **Rendimiento:**
  - selectores de Zustand estables;
  - nada de backdrop-blur nuevo;
  - pasar el checklist de `docs/PERFORMANCE.md`.
- **i18n:** todos los textos nuevos van por `t()`, en es y en. `check-i18n` debe dar 0.
- **Tests:**
  - unitarios de `lumiMood()`, de la cola de globos (orden, duración, pausa, límite y preferencias), de `lumiSpot()` y de la sección recordada de Ajustes;
  - de render de `<Lumi>` en los 5 ánimos y los 3 tamaños, y de `<EmptyState>` con y sin acción y con la mascota desactivada, todos con `renderToString`;
  - de que `openSettings(section)` abre la sección correcta.
- **Prueba manual en la app real:**
  - recorrer las 7 secciones;
  - ver a Lumi en la barra superior trabajar, celebrar y fallar con tareas reales;
  - ver los globos y el panel;
  - ver a Lumi en la ciudad;
  - comprobar las pantallas vacías;
  - comprobar el interruptor apagado.

## 11. Notas de implementación

*(Se rellena durante y después de la implementación.)*
