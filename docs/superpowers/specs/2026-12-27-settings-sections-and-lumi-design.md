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

**Entra (ampliación del 27-12, tras probar la app; ver §12):**
- Lumi flotante en una esquina, que sustituye al compañero de la barra superior.
- La bienvenida de primera instalación, guiada por Lumi.
- La exploración de la ciudad la primera vez que se abre un repositorio, con sugerencias para empezar.

**No entra (fases futuras):** cosméticos o logros de Lumi, Lumi en el informe semanal, Lumi en la ventana de la bandeja (tray) y el recorrido guiado por la interfaz.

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

> **Sustituido por §12.1:** Lumi deja la barra superior y pasa a flotar en una esquina. El tooltip, los globos (§6.2) y el panel (§6.3) se mantienen, pero ahora salen de la Lumi flotante.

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

## 12. Lumi más presente y primer uso (ampliación)

**Motivo.** En la prueba con la app real, la Lumi de 28 px en la barra superior quedaba demasiado escondida. Además, no había nada pensado para la primera instalación ni para la primera vez que se abre un repositorio. Las decisiones se tomaron con bocetos en el navegador: `lumi-presence-v2.html`, `first-install.html` y `first-repo.html`.

### 12.1 Lumi flotante

- **Posición:** `<LumiFloating>` reemplaza a `LumiCompanion` en la barra superior.
  - Por defecto va abajo a la derecha, con `position: fixed` y un margen de 20 px.
  - Usa `<Lumi size="md">` (64 px) con el ánimo, los tentáculos y la animación de siempre.
- **Globos y panel:**
  - El globo sale de Lumi hacia el centro de la ventana: a la izquierda si Lumi está en una esquina derecha, a la derecha si está en una izquierda.
  - Se mantienen la pausa al pasar el ratón, el clic que lleva al destino y el clic que lo descarta.
  - El panel (§6.3) se abre hacia arriba, o hacia abajo si Lumi está arriba.
- **Arrastrar:**
  - Lumi se puede arrastrar con el puntero. Al soltarla se ajusta a la esquina más cercana (4 posibles).
  - Un movimiento de menos de 4 px cuenta como clic, no como arrastre.
  - Con el teclado, el menú contextual o el panel ofrecen «Mover a otra esquina».
- **Minimizar:** Lumi se puede minimizar a una burbuja de 28 px con su cara.
  - Un clic la vuelve a abrir.
  - Mientras está minimizada, los globos siguen saliendo.
- **Persistencia:** la esquina y el estado minimizado se guardan en `localStorage`, en la clave `nexo.lumi.dock` con el formato `{ corner: 'br'|'bl'|'tr'|'tl', min: boolean }`. Un valor desconocido se trata como `{ corner: 'br', min: false }`.
- **Convivencia con otras piezas de la esquina:**
  - Los toasts (`Toasts.tsx`, `fixed bottom-6 right-6`) se apilan por encima de Lumi cuando Lumi ocupa esa esquina. La distancia al borde inferior es el alto de Lumi más un margen, y se da en estilo en línea.
  - Con el `TaskDrawer` abierto (480 px a la derecha), si Lumi está a la derecha se desplaza a la izquierda del drawer, también en estilo en línea.
  - `PermissionPrompt` y los modales (`z-50`) quedan por encima de Lumi, que va en `z-40`. El globo mantiene el `zIndex: 55` de la corrección final.
- **Pantallas donde se oculta:**
  - En la ciudad (`section === 'map'` con la ciudad visible), porque allí ya vive el Lumi 3D (§7). Su globo sí se muestra, anclado a la esquina.
  - Durante la bienvenida (§12.2), que tiene su propia Lumi grande.
- **Interruptor:** con «Mostrar a Lumi» apagado no se renderiza (§8).
- **Coste:** sustituye al compañero de la barra superior, así que el index no crece de forma apreciable.

### 12.2 Bienvenida de primera instalación

- **Cuándo se abre:** reemplaza la apertura automática de la guía del Doctor (`App.tsx`, efecto de primer uso con `nexo:onboarding-seen`).
  - Solo se abre en las mismas condiciones que hoy: modo `live`, conexión `ws`, sin `nexo:onboarding-seen` y sin tareas.
  - Quien ya vio la guía no la ve.
- **Formato:** `<Welcome>` es un componente cargado en diferido (lazy) que ocupa toda la ventana, por encima de todo, con `z-50`. Tiene cuatro pasos, con puntos de progreso y la opción «Saltar» siempre visible:
  1. **Hola.** `<Lumi size="lg">` con el texto: «¡Hola! Soy Lumi. Coordino a tus IAs: reparto el trabajo y te aviso de lo importante». Botón «Empezar».
  2. **Tus IAs.**
     - Muestra los CLIs de `snapshot.cliTools` y la IA local, si está configurada, como chips verde o gris.
     - Lumi enciende un tentáculo por cada proveedor disponible, con `agents` = proveedores listos.
     - Si no hay ninguno, el texto lo dice y enlaza a Ajustes → Proveedores, reutilizando el mismo chequeo que el paso 1 del Doctor.
  3. **Tu primer proyecto.**
     - Si ya hay un repositorio abierto, el paso lo confirma («Ya tengo hub-ia») y sigue.
     - Si no, ofrece «Elegir carpeta…» con el mismo diálogo y comando (`workspace.addRepo`) que la barra superior.
  4. **Dos extras.** El monitor de cuota de Claude y el atajo de captura rápida, con los mismos chequeos y acciones que los pasos 2 y 3 del Doctor. Botón «Listo».
- **Al terminar o saltar:**
  - Se guarda `nexo:onboarding-seen`.
  - Lumi hace la animación de «vuelo» hacia su esquina: transform en ~0.6 s, sin animación con movimiento reducido.
- **La guía clásica:** el Doctor sigue disponible desde la paleta de comandos.
- **Comprobaciones:** se reutilizan las del Doctor, sin lógica duplicada. Si hace falta, se extrae a un hook compartido.

### 12.3 Primera vez que se abre un repositorio

- **Qué cuenta como primera vez:**
  - Un repositorio es nuevo si su ruta no está en `nexo.lumi.seenRepos` (`localStorage`, lista de rutas, máximo 50).
  - En el primer arranque con esta fase se siembra la lista con los repositorios ya abiertos, para que solo se exploren los que se abran después.
  - El repositorio elegido en la bienvenida sí se explora.
- **Exploración:**
  - Cuando el repositorio nuevo pasa a ser el activo y llega su snapshot con edificios, la ciudad los muestra apareciendo uno a uno, del más pequeño al más grande, en unos 3,5 s. Es una animación de escala vertical en el propio componente de edificio, con invalidaciones solo mientras dura.
  - A la vez, Lumi encadena tres o cuatro globos construidos con datos del snapshot:
    - el número de módulos (`buildings.length`);
    - el módulo más grande;
    - el lenguaje principal (`repoLanguages[0]`);
    - si se detectaron tests (`detectedTestCommand`).
  - Los globos usan la cola de §6.2, con `kind` nuevo `'explore'`. Este tipo no depende de las preferencias de notificaciones.
  - Al terminar, Lumi pasa a `success` (flash) y se marca el repositorio como visto.
  - Si el usuario sale del mapa durante la exploración, la animación se corta y el repositorio queda visto.
- **Sugerencias para empezar:**
  - Tras la exploración, una tarjeta junto a la Lumi flotante, o en el mapa si está oculta, ofrece hasta tres acciones que ya existen:
    - «Primera tarea»: abre el compositor de nueva tarea.
    - «Flujo a medida»: `flow.generateFromRepo`. Solo se muestra si el repositorio tiene CLAUDE.md o el comando está disponible; si no hay forma fiable de saberlo, se muestra siempre.
    - «Importar un ticket»: abre la importación existente.
  - La tarjeta se cierra con ✕ y desaparece sola cuando el repositorio tiene su primera tarea.
- **Movimiento reducido o `lowGpu`:** los edificios aparecen sin animación, pero los globos y la tarjeta se muestran igual.
- **Con «Mostrar a Lumi» apagado:** no hay exploración ni globos. Solo se muestra la tarjeta de sugerencias, sin Lumi.

### 12.4 Restricciones y pruebas (ampliación)

- **Presupuestos:** `<Welcome>` y la tarjeta de sugerencias van en chunks lazy. `<LumiFloating>` sustituye al compañero, así que el index más el chunk Lumi siguen en torno a 163,7 kB, con un margen de +0,5 kB.
- **Tests unitarios:**
  - el ajuste a la esquina más cercana;
  - la lectura y escritura de `nexo.lumi.dock`;
  - el seeding y el límite de `seenRepos`;
  - los textos de exploración generados a partir de un snapshot: con y sin lenguajes, con y sin tests;
  - la condición de apertura de la bienvenida.
- **Tests de render:** `<Welcome>` en cada paso y `<LumiFloating>` minimizada y normal, con la mascota apagada.
- **Prueba manual:**
  - arrastrar Lumi a las 4 esquinas;
  - minimizarla;
  - abrir el drawer y los toasts;
  - borrar `nexo:onboarding-seen` y ver la bienvenida;
  - abrir un repositorio nuevo y ver la exploración y las sugerencias.

## 13. Bienvenida 2.0 y «Primeros pasos» (segunda ampliación)

Tras probar §12, el usuario encontró la bienvenida «muy simple y poco dinámica». Pidió que explique qué hace Nexo y que ayude a configurarlo para empezar bien. La maqueta aprobada está en `.superpowers/brainstorm/…/content/welcome-v3.html`. §13 reemplaza el formato de §12.2; la condición de apertura, el cierre y el comportamiento con la mascota apagada no cambian.

### 13.1 Estilo

- **Colores:** usa el tema activo de la app (variables `--color-*` y el gradiente de fondo de `themeGradientCss`), nunca colores fijos. La primera vez, el tema es Espresso.
- **Estética de la referencia:**
  - un objeto protagonista en el centro: Lumi con un halo dorado que respira;
  - mucho aire y títulos grandes;
  - etiquetas en mono mayúsculas;
  - pastillas de cristal (`--color-glass` y `--color-line`);
  - un botón redondo de cristal para avanzar y una barra de progreso fina con 6 segmentos;
  - «Saltar» siempre visible.
- **Movimiento:**
  - las escenas aparecen con fundido y el contenido entra en cascada;
  - el brillo del fondo se desplaza en cada paso.
  - Solo se animan `transform` y `opacity`, nunca la geometría.
  - Con movimiento reducido, todo aparece sin animación y las historias del paso 2 no avanzan solas.

### 13.2 Los seis pasos

1. **Hola.** Lumi entra desde abajo, flota y saluda con un tentáculo. Debajo, el título y una frase sobre qué es Nexo.
2. **Lo que puedes hacer.**
   - **Historias:** 6 funciones que avanzan solas cada ~4,2 s, con segmentos de progreso arriba. Si tocas la escena, la mitad derecha avanza y la izquierda retrocede; también funcionan las flechas del teclado.
   - **Escenas animadas:** cada función tiene la suya, hecha con CSS o SVG y sin 3D:
     - **Ciudad y Plano:** edificios que suben y un agente que camina.
     - **Worktrees:** ramas que se completan.
     - **Router y posta:** la posta salta entre proveedores.
     - **Context Hub:** una órbita alrededor de un núcleo.
     - **Flujos:** las cajas se iluminan en orden.
     - **Tickets, PRs y CI:** un ticket que se convierte en tarea y un aviso de CI.
   - Junto a cada escena: el título, la descripción y unas pastillas con las subfunciones.
3. **Tus IAs.**
   - **Detección:** cada CLI o la IA local aparece en una pastilla alrededor de Lumi y enciende un tentáculo con el color de su proveedor. Si falta alguno, su pastilla queda punteada, con «Instalar →» o «Iniciar sesión →».
   - **Prioridad:** debajo se elige «Ahorro / Equilibrio / Calidad». Aplica un preset a la cadena de prioridad de la fase 19 usando su comando real. Si el preset no se puede expresar con lo que ya existe, el implementador lo anota y el controlador decide.
4. **Tu proyecto.**
   - El repositorio elegido, o «Elegir carpeta…» como en §12.2.
   - Una mini ciudad hecha con CSS se levanta edificio a edificio con los módulos más grandes del snapshot.
   - Contadores animados: número de módulos y lenguaje principal en %, más el comando de tests detectado.
5. **Ajustes rápidos.**
   - **Tema:** las 6 muestras de `THEME_LIST`. Al tocar una, toda la bienvenida cambia en vivo, con una transición del fondo, y se guarda con la misma acción que Ajustes → General.
   - **Idioma:** Español o English. Cambia en vivo con `setLocale`.
   - **Avisos de Lumi:** las mismas preferencias de notificación que Ajustes.
   - **Extras:** atajo de captura y monitor de cuota, con los chequeos y las acciones de `useSetupChecks`.
6. **Primer paso.**
   - Lumi propone 3 ideas de primera tarea pensadas para el repositorio. Salen de una función pura que recibe el snapshot: módulo grande sin tests, explicar la arquitectura, una tarea corta del linter o de la documentación según lo detectado.
   - Al elegir una, la bienvenida se cierra y el texto queda en el campo `#new-task`. No se crea ninguna tarea sin que el usuario la envíe.
   - Pastillas secundarias: «Generar un flujo a medida» e «Ir a la ciudad».

### 13.3 «Primeros pasos» en el panel de Lumi

- **Dónde:** una sección del panel de Lumi con un anillo de progreso (n de 6) y estos 6 puntos:
  1. conectar una IA;
  2. abrir un repositorio;
  3. crear la primera tarea;
  4. revisar un diff y fusionar;
  5. probar un flujo;
  6. añadir una regla al Context Hub.
- **Cuándo se marca un punto:** solo cuando el usuario lo hace de verdad, detectado por los eventos y el snapshot del store, nunca con un clic. El estado se guarda en `nexo.lumi.checklist`. Una vez marcado, no se desmarca.
- **Acciones:** cada punto pendiente tiene un enlace que lleva a hacerlo: abrir `#new-task`, ir a Flujos, ir a Context Hub → Reglas, etc.
- **Celebración:** al marcar un punto, Lumi muestra un globo de celebración con su ánimo de éxito y un pequeño confeti CSS junto a Lumi. Con movimiento reducido no hay confeti.
- **Visibilidad:**
  - Al completar los 6, la sección se convierte en un «¡Ya dominas Nexo!» que se puede cerrar para siempre.
  - Mientras queden puntos, Lumi muestra un indicador discreto de progreso.
  - Con la mascota apagada, la sección no aparece.

### 13.4 i18n

- **Toda la bienvenida pasa por `t()`**, en español e inglés con la misma calidad, y `check-i18n` debe dar 0.
- **Por qué hace falta cargar los textos aparte:** hoy el diccionario español entero es eager, así que los textos nuevos inflarían el index por encima del límite.
  - Se añade al sistema de i18n la carga de **espacios de nombres diferidos**: `i18n/ns/welcome.es.ts` y `i18n/ns/welcome.en.ts`, cargados con `loadNamespace('welcome')`.
  - Se fusionan con el diccionario activo y se vuelven a fusionar en cada `setLocale`.
  - Las claves están tipadas.
  - Se cargan dentro del chunk lazy de la bienvenida, antes de pintarla.
- **Textos que se mueven:** las claves `welcome.*` que hoy están en `es.ts` y `en.ts` pasan al espacio de nombres, para liberar bytes del index.
- **Paridad:** un test comprueba que el espacio de nombres tiene las mismas claves en `es` y en `en`.
- **«Primeros pasos»:** sus textos, que son pocos, pueden ir en el diccionario principal si caben en el presupuesto. Si no, en otro espacio de nombres cargado con el panel.
- **Cambio de idioma en el paso 5:** la bienvenida se vuelve a pintar en el idioma nuevo.

### 13.5 Restricciones y pruebas

- **Presupuestos:**
  - El tope de la fase es index más el chunk Lumi ≤ 168 kB y se mantiene; mover las claves `welcome.*` debería dar margen.
  - CSS ≤ 90 kB, sin clases nuevas de Tailwind: todo el estilo de la bienvenida va en estilo inline o en un `<style>` dentro del chunk lazy, con las variables del tema.
  - Ningún `<style>` global nuevo en el index.
- **Tests unitarios:**
  - `loadNamespace`: fusión, re-fusión al cambiar el idioma y paridad;
  - las ideas de primera tarea;
  - el preset de prioridad;
  - la detección de cada punto de «Primeros pasos» y que un punto marcado no se desmarca;
  - el avance de las historias, extraído como función pura.
- **Tests de render:** cada paso y la sección de «Primeros pasos», con 0, 3 y 6 puntos hechos.
- **Prueba manual:** la bienvenida entera con cambio de tema e idioma en vivo, y completar puntos de «Primeros pasos» viendo la celebración.

## 11. Notas de implementación

Resumen de lo que se decidió y se difirió durante la implementación (fuente: el registro de la fase). Presupuesto final: CSS 89301 B; index eager + chunk de Lumi 167976 B frente a un tope de 168000 B; 355 tests de desktop y 14/14 tareas de turbo.

### Decisiones (Ruling)

- **`MANTLE`**: la Tarea 2 lo exporta desde `Lumi.tsx`; la Tarea 7 no copia valores.
- **`lumiMood()`**: recibe el número de tareas en curso y `tentacleAgents()` aparte; es equivalente al arreglo `running` del §5.
- **Deshacer**: el aviso con Deshacer se mantiene junto al globo (el §6.2 manda el cambio al globo), para no perder nunca el Deshacer. Coste: una afordancia duplicada.
- **Globo de cuota**: sin hora («hasta las {hora}»), porque `RoutePreview` no trae una hora de reinicio fiable.
- **`tests.failed`**: globo sin objetivo y con texto genérico (el aviso no trae `taskId`). `tentacleAgents` conserva el orden de la lista de tareas (la tarea no tiene hora de inicio). El texto de «cambiado» omite el proveedor.
- **Globo de CI**: solo para un PR que estaba en `prevPrs` sin fallo y ahora falla; varios PRs nuevos en rojo dan un único globo `lumi.bubble.ciFailedMany {count}` hacia el primero. Un PR que llega ya en rojo no da globo (la insignia de IconRail sigue).
- **Tick en reposo**: se arregla en el helper (devuelve `q` si está ocioso), no con un guardia en el store.
- **Globo y panel**: la primera decisión (ocultar el globo con el panel abierto) se revisó a **pausar la cola mientras el panel está abierto**, así nada caduca sin verse.
- **Ola de arreglos final**: incluyó los menores baratos (cerrar al pulsar, retorno temprano en `apply`, sin descarga de `Lumi3D` con la mascota apagada, avisos de repo que conservan el toast, texto plano de «cambiado», singular/tooltip, `try` en secciones, línea en blanco).
- **Pantallas vacías**: `EmptyState` en `TaskList` solo sin tareas; el trofeo de Logros solo si no hay nada desbloqueado (si no, vuelve `achievements.empty`). Coste: menos apariciones de Lumi.
- **Presupuesto de la Tarea 6**: cuenta el index más el chunk eager de Lumi (medida honesta).
- **Tarea 7**: se aceptan los 33 B de más (el cargador lazy de la ciudad; el index está muy por debajo de 450 kB). `ROAD_CLEARANCE = POND_OUTER (1.4) + 0.375`, margen de huella `POND_OUTER`, 6 anillos y fallback comprobado: el §7.1 manda.
- **Tarea 2**: las caras de `working`/`error` y las mejillas se alinean con el §4.2 en la primera ronda de arreglos.
- **Tarea 9**: el tope de la fase sube a 166.5 kB por la ampliación (dock flotante y arrastre).
- **Tarea 10**: el tope de JS sube a 168.0 kB para las cadenas de la Tarea 11 (el diccionario es está eager). «Conectar una IA» marca la bienvenida como vista, la cierra sin vuelo y abre `openSettings('providers')` (coste: no se vuelve a ver; Doctor en la paleta). Sin jsdom: se prueban `finishWelcome` y `pickAndAddRepo` como funciones puras o inyectables.
- **Tarea 11**: la acción de ticket enfoca `#new-task`, que ya importa URLs de tickets; dos acciones de inicio caen en el mismo campo.
- **Revisión final de la ampliación**: en la ciudad, la bienvenida se cierra sin vuelo (coste: sin vuelo en la pantalla del primer uso por defecto).
- **Ampliación 2 (§13)**: los textos de la bienvenida pasan a espacios de nombres i18n lazy en `i18n/ns/` (fuera de la regla de `check-i18n`, pero tipados y con test de paridad), porque el diccionario es eager rompería el tope de 168 kB. Coste: un mecanismo nuevo que mantener.
- **Tarea 13**: cerrar desde los pasos 2/4/5 (sin Lumi) no hace vuelo. Se aceptan las transiciones de color al pasar el ratón (M-5), la carrera previa de `setLocale` (M-2) y que `t()` acepte claves de la bienvenida (M-6).
- **Tarea 15**: los veteranos reciben tarea/regla/flujo/fusión marcados en silencio en el primer snapshot (no ven esas celebraciones). Se acepta un margen de 764 B (167236 B) en vez de 1 kB; la ola final debía ser neutra en bytes.
- **Revisión final 2**: la ola de arreglos debía ser neutra en bytes en el código eager (se financió con `safeStorage` de `locale.ts`).

### Aparcado (parked)

- **Arte de Lumi** (T2): brazos arriba en éxito, «hundida» al dormir y reposado de tentáculos en las poses. Decisión: pulido del arte diferido a la revisión manual con la persona usuaria. Coste: Lumi menos expresiva hasta entonces.
- **Apuntado de tentáculos durante el vuelo de la bola** (§7.3, T7). Decisión: cosmético, el encargo lo omitió; seguimiento. Coste: traspaso menos expresivo.
- **Revelación sin verse en «Conectar una IA»** (`openSettings` no limpia `exploring`). Decisión: real, diferido. Coste: una animación desperdiciada o parcial.
- **Temporizador de historias**: al reanudar reinicia el `STORY_MS` completo. Decisión: cosmético, diferido.

### Menores diferidos

- **Ajustes (T1)**: deps del efecto del `ResizeObserver` (`[settings]` → `!!settings`); sin test de teclado/aria del tablist; las flechas no dan la vuelta y el primer frame es `narrow=false`; `openSettings.test` depende del singleton del store. Las secciones se desmontan al cambiar; solo se pierde el borrador de la clave nueva en IA local (no es una regresión).
- **Lumi (T2)**: la Lumi de muestra en Ajustes no se anima con la mascota apagada; doble línea en blanco en `Lumi.tsx`.
- **Cola y globos (T3-T5)**: `pause()` sin `current` no hace nada (el componente debe pausar si hay hover y aparece `current`); `resume` con `shownAt` indefinido conserva `pausedAt`; el tipo `SwitchProposal` viene del store (ciclo de tipos); `lumiFlash` nunca se limpia; `pr.listed` y `routing.preview` sin test en el store; `newestSwitch` hace `findIndex` por ítem (O(n²), n≤5); mutación de `getInitialState` en tests (restaurada).
- **Pantallas vacías (T6)**: título e indicación redundantes en Prompts/Reglas y `py-10` extra; el botón de crear en PRs también sale en el filtro de cerrados; con todo hecho y sin filtro, `TaskList` dice «ninguna tarea coincide» (texto engañoso).
- **Ciudad (T7)**: sin bolas de luz en subciudades (fallo seguro); las bolas parten de altura fija; propiedad del cursor al pasar por el manto; rendimiento de `lumiSpot` por orden de la rejilla; `prefers-reduced-motion` también apaga tinta, chispas y bolas; el literal `0.2` de la piedra no está atado a las constantes; JSDoc dice «radio del estanque»; diagonal de esquina de calle con margen ~0.15; el bucle de fallback acotado podría devolver un sitio bloqueado (inalcanzable).
- **Lumi flotante (T9)**: +0.08 kB de CSS sin identificar (sospechan claves de estilo computadas); el globo tapa el toast inferior en la ciudad (subir los toast); el área de pulsación del botón de restaurar minimizada es invisible; la comprobación de ciudad ignora el estado conectado; sin tests de arrastre con jsdom.
- **Bienvenida (T10-T11)**: `Escape` en la ventana ignora un diálogo apilado; `runDoctor()` al montar la bienvenida; `DoctorModal` duplica el literal de la clave de visto en vez de importar la constante de `welcomeGate`; `starterFor` no se limpia al cambiar de repo; `StarterCard` con `role=dialog` sin foco ni Esc; la ref de revelación queda no ociosa tras limpiar (inocuo); instalación nueva + alta fallida en la bienvenida + primer snapshot de otro repo Z deja Z como visto, sin explorar.
- **Tarea 13-15**: `shouldFly` importado a mitad de archivo en `welcomeLogic.test.ts`; los ids de modelo del router copiados sin test de deriva (el test con devDep de `@hub/router` se añadió en la ola final); preset sobre tabla personalizada sin deshacer; `←/→` capturadas globalmente en el paso 2; el avance de historias no se pausa (WCAG 2.2.2, resuelto en la ola final); píldoras invisibles del paso 3 enfocables; mini ciudad sin edificios o con alturas lineales; copia de `generateFlow` sin test de paridad; tests de render sin efectos; el confeti se vuelve a disparar si `Floating` se remonta con un festejo vigente; timeout de foco sin limpiar en `ChecklistSection`; `beforeEach` de `lumiStore.test` oculta la coexistencia festejo/globo; el chunk `LumiFx` se carga en cada arranque (no al primer uso); líneas en blanco en `LumiFloating`.
- **Revisión final 1 (para seguimiento)**: un cambio confirmado por la persona usuaria también da globo (el §6.2 dice solo el no confirmado); chispas en cualquier éxito; el globo no es alcanzable por teclado (lo tapa el panel); bucles CSS en reposo y CPU (comprobar en la prueba manual).

### Extras posteriores al plan

- `93933b8`: la pantalla de PRs se desbordaba de la ventana con muchos checks de CI (ya ocurría en `main`): `min-w-0` en las raíces de pantalla, rama truncada y hueco en la barra de CI.
- `fd5ee8d`: Lumi se eleva el 40 % del alto de la ventana en la pantalla de PRs (elección de la persona usuaria). index + Lumi 167586 B.
- `fad143c`: el arrastre sigue al puntero 1:1 (sin transición mientras se arrastra) y se acomoda en su esquina con un deslizamiento FLIP (`el.animate`); el botón de minimizar sale del área de arrastre. index + Lumi 167982 B.
- `da124e9`: al soltar, Lumi se queda en su sitio sin deslizamiento (transición apagada mientras se acomoda; sin glide por debajo de 4 px); el easing lento de la elevación pasa a `ease-out`; se quita la memoización del tooltip por bytes. index + Lumi 167976 B (24 B de margen).
- El cambio del nombre visible de la app a «Nexo» (antes `hub-ia-desktop`) llega por separado.
