[English](README.md) · Español

<div align="center">

# Nexo

**Un escritorio para trabajar con varios agentes de IA a la vez: comparten el contexto, se reparten la cuota y ves tu código como una ciudad.**

[![Licencia: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/licencia-PolyForm%20Noncommercial%201.0.0-c98a5e)](LICENSE)
![Plataformas: macOS · Linux sin probar](https://img.shields.io/badge/plataformas-macOS%20%C2%B7%20Linux%20(sin%20probar)-6b7280)
![Node 22.13+](https://img.shields.io/badge/node-22.13%2B-3c873a)
![pnpm 11](https://img.shields.io/badge/pnpm-11-f69220)
![Tauri 2](https://img.shields.io/badge/tauri-2-24c8db)

![La ciudad del código de Nexo: cada edificio es un módulo del repositorio, con la lista de tareas a la izquierda](docs/images/es/ciudad.png)

</div>

> **Idioma:** la app está disponible en español e inglés. Sigue el idioma del sistema y puedes cambiarlo cuando quieras en Ajustes → Idioma. Los agentes te escriben en ese idioma; el código, los documentos y los commits siguen el del proyecto.

## ¿Qué es Nexo?

Nexo es una app de escritorio (macOS; Linux en camino) que orquesta los **CLIs oficiales** de IA que ya usas (Claude Code, Antigravity y OpenCode) sobre tu repositorio:

- **Un solo contexto para todos los agentes.** Decisiones, traspasos y notas viven en un Context Hub local (servidor MCP) que todos los agentes leen y escriben.
- **Usa la cuota que te queda.** Un router elige el modelo según la dificultad de la tarea y la cuota de cada suscripción. Si una se agota, la tarea **pasa la posta** a otro proveedor con todo su contexto.
- **Cada tarea en su worktree.** Los agentes trabajan en `.hub/worktrees/<tarea>` (rama `hub/<tarea>`); tú revisas el diff y fusionas o descartas.
- **Tu código como una ciudad.** Cada módulo es un edificio; las calles son los imports y los operarios son los agentes trabajando.

Nexo no usa claves de API ni toca los tokens OAuth de tus CLIs: lanza los binarios oficiales que tienes instalados, con tus suscripciones.

> Nexo se llamaba antes «Hub IA». Por eso las rutas internas siguen siendo `~/.hub-ia`, `.hub/` y los paquetes `@hub/*`.

## Contenido

- [Funciones](#funciones)
- [Requisitos](#requisitos)
- [Cómo iniciarlo (desarrollo)](#cómo-iniciarlo-desarrollo)
- [Empaquetar](#empaquetar)
- [Para quién es](#para-quién-es)
- [Arquitectura](#arquitectura)
- [Datos y privacidad](#datos-y-privacidad)
- [Estado](#estado)
- [Contribuir](#contribuir)
- [Licencia](#licencia)

## Funciones

### La ciudad del código

Nexo analiza el repositorio y dibuja cada módulo como un edificio en 3D: la altura sale de las líneas de código, las calles son los imports entre módulos y los agentes aparecen como operarios en el edificio donde trabajan. Al terminar flujos ganas pisos para tus edificios.

- Capas del mapa: actividad de los últimos 30 días, módulos sin tests, complejidad y fallos de agentes.
- **Rayos X**: resalta qué edificios y calles toca una tarea o una rama.
- Desglose de lenguajes del repo y de cada edificio, minimapa, buscador y «Seguir agente».
- **Entrar en un edificio** grande para verlo como una sub-ciudad, y «Organizar con IA» para agrupar módulos.

![La ciudad con agentes trabajando: andamios en los edificios con tareas en curso y el progreso del flujo arriba a la izquierda (orquestador simulado)](docs/images/es/ciudad-agentes.png)

### Plano del edificio: Constelación y Planta

Desde la ficha de un edificio, **Plano** muestra sus archivos y cómo se importan entre sí (el grafo de código de la fase 17). Las salas son archivos (más grandes cuanto más importantes), los pasillos son imports y las puertas llevan a otros edificios.

- **Constelación** (por defecto): un grafo de fuerzas donde cada carpeta tiene su color y las puertas a otros módulos quedan alrededor.
- **Planta**: el mismo grafo dibujado como plano arquitectónico, con alas por carpeta.
- Desde una tarea, el plano marca qué archivos recibió el agente («plano entregado») y cuáles editó («obras»).

| Constelación | Planta |
|---|---|
| ![Plano en estilo Constelación del módulo desktop: archivos como estrellas agrupadas por carpeta y puertas hacia shared, ui, workflows y otros módulos](docs/images/es/plano-constelacion.png) | ![Plano en estilo Planta del módulo desktop: archivos como salas dentro de las alas src y src-tauri, con puertas a otros módulos en los bordes](docs/images/es/plano-planta.png) |

El mismo índice da a los agentes los **archivos clave** del edificio al empezar una tarea y tres herramientas MCP (`key_files`, `find_files`, `related_files`) para no explorar el repo a ciegas. En Ajustes → Grafo de código puedes medir si eso reduce la exploración.

### Tareas, Kanban y worktrees

- Escribe una tarea en la barra superior o pega un enlace de **Jira, GitHub Issues o Linear** para importarla.
- Kanban con arrastrar y soltar: Por hacer → En curso → Revisión → Hecho.
- Checklists en la descripción (`- [ ]`) con el avance en la tarjeta.
- Detalle con la salida del agente en vivo, tokens, costo equivalente, **terminal en el worktree** y diff estilo IDE (lado a lado o unificado, con comentarios que se envían al agente).
- Fusionar o descartar el worktree; un agente puede resolver los conflictos de fusión.
- Pantalla de **Worktrees** para abrir, limpiar los huérfanos y ver su estado.

![Kanban de tareas con columnas Por hacer, En curso, Revisión y Hecho](docs/images/es/kanban.png)

### Router por cuota y «Pasar la posta»

- Un clasificador barato pone a cada tarea un nivel del 1 al 5, y una **tabla editable** decide qué modelo de cada proveedor la hace.
- El router mira cuánta cuota queda en cada ventana (5 h y 7 d) y elige en consecuencia; puede esperar al reinicio de la cuota en vez de gastar el respaldo.
- Cuando un proveedor llega al umbral (95 % por defecto), avisa durante 6 s y la tarea pasa a otro proveedor **con su contexto**. Puedes quedarte o deshacer el cambio.
- **Pasar la posta** a mano: cambia de modelo a mitad de una tarea dejando una indicación para el siguiente agente.
- Presupuesto semanal para lo que se lanza solo (flujos por horario, por commit o por PR).

| Aviso de cambio de suscripción | Tabla de asignación |
|---|---|
| ![Aviso de cambio: Claude Sonnet al 95 % de la sesión, la tarea pasará a Gemini 4 Neon y el contexto viaja por el Context Hub (orquestador simulado)](docs/images/es/cambio-de-suscripcion.png) | ![Tabla de asignación del router: modelo de Claude y de Gemini para cada nivel de tarea](docs/images/es/router.png) |

### Prioridad de modelos e IA local

- **Cadenas de prioridad**: cada nivel de complejidad (1–5) tiene una lista ordenada de 1 a 5 modelos, de cualquier proveedor. El router los prueba en orden estricto y toma el primero que esté instalado y tenga cuota. **Restaurar valores por defecto** recupera la tabla original, y una vista previa en vivo, **«usaría ahora»**, muestra qué modelo elegiría cada nivel en este momento.
- **IA local**: apunta Nexo a cualquier servidor compatible con OpenAI por URL (Ollama, LM Studio). Un modelo local funciona como **agente** a través de OpenCode y para el **trabajo interno** (clasificar, resumir) por `/chat/completions`, sin gastar cuota.
- Una **prueba de conexión** lista los modelos del servidor y comprueba que el modelo responde y sigue un esquema.
- **Estimaciones según tu equipo**: Nexo lee tu RAM y tu disco, dice si cada modelo cabe y sugiere **modelos recomendados** con su comando `ollama pull`.
- **Aviso de privacidad**: si la URL no es local, Nexo avisa de que tus prompts y tu código saldrán de tu equipo.
- Consejo: el contexto por defecto de Ollama (4096 tokens) se queda corto para usarlo como agente. Arráncalo con uno mayor, por ejemplo `OLLAMA_CONTEXT_LENGTH=32768 ollama serve`.
- **Modelos de Gemini dinámicos**: la lista sale de `agy models`, con una lista de respaldo cuando la CLI no está disponible.
- **Doctor** añade comprobaciones del servidor local, de OpenCode, del contexto local y de los escalones de la cadena que apuntan a modelos que ya no existen.

### Ajustes por secciones, Lumi y el primer uso

- **Ajustes en 7 secciones**: una barra lateral vertical reemplaza la página larga única, y Nexo recuerda la última sección que usaste.
- **Lumi, la mascota pulpo**: una pequeña compañera flotante en una esquina de la ventana. Arrástrala a cualquier esquina, minimízala o apágala en Ajustes. Se aparta sola en la pantalla de PRs para no tapar los checks.
  - Muestra **globos de notificación** para los eventos importantes (una tarea que termina o falla, un check de CI que se pone en rojo, un cambio de proveedor con Deshacer) y tiene un **panel** con el historial reciente.
  - El panel incluye una lista de **«Primeros pasos»** que se marca sola mientras usas Nexo, con una pequeña celebración por cada paso.
  - Lumi también aparece en la ciudad del código (en un estanque, pasando trabajo a los edificios) y en las pantallas vacías.
- **Bienvenida 2.0**, en el primer arranque: 6 pasos animados. Saludo; historias de las funciones; tus IAs en órbita, con **presets de prioridad**; una mini ciudad hecha con tu proyecto; una configuración rápida con **selector de tema e idioma en vivo**; y un primer paso con **ideas para empezar**.
- **Primera exploración de un repositorio**: la primera vez que abres un repo, Lumi lo explora y una tarjeta de inicio sugiere por dónde empezar (**StarterCard**).
- Los textos de la bienvenida y de la lista viven en **espacios de nombres i18n de carga diferida**, así que no cuestan nada hasta que se necesitan.
- Para volver a ver la bienvenida, abre las devtools en un repo sin tareas y ejecuta `localStorage.removeItem('nexo:onboarding-seen')`.

### Lumi consciente y modo automático

- **Lumi dice lo que importa en cada pantalla**: PRs listos para fusionar o fallando, tareas esperando aprobación, cuotas, flujos y el impacto en la ciudad. Cuánto habla es configurable (Ajustes → Lumi y automatización).
- **«Enviar a un agente» en los errores**: un check de CI fallido, una tarea fallida, tests fallidos o un conflicto de fusión muestran un botón en el globo de Lumi. El agente arregla el error en su propio worktree aislado y se detiene en **En revisión**. Nunca hace push, nunca fusiona y nunca comenta en GitHub.
- **Modo automático opcional**, apagado por defecto, con estos controles:
  - un interruptor por tipo de error;
  - un tope diario por repo (3 por defecto);
  - alcance: solo mis PRs, o todos;
  - una guarda contra bucles: una tarea relanzada por la automatización no se vuelve a relanzar si falla;
  - una comprobación de cuota antes de lanzar.
- **Nueva sección de Ajustes, «Lumi y automatización»**: cuánto habla Lumi, los interruptores por tipo, el tope diario y el alcance.

### El nudo de la marca y un tema que llega a todo

- **Una sola marca, el nudo**: el icono de la app es el nudo sobre bronce, y la bandeja y el logo dentro de la app usan la misma marca.
- **La bienvenida abre con el nudo**: se dibuja solo, una chispa se desprende y se convierte en Lumi, la chispa viaja por los pasos y un pulso final ilumina el logo.
- **Toda la interfaz sigue el tema elegido**: el texto, el acento del logo, las terminales, el canvas de agentes, y los edificios, techos, calles y minimapa de la ciudad.
- **Las etiquetas de la ciudad nunca se apilan**: las que se solapan se ocultan en vez de amontonarse.
- **Las barras de herramientas se parten en líneas** en vez de solaparse cuando la ventana es estrecha.

### Perfiles de GitHub en PRs y CI

- **Fotos de GitHub en toda la pantalla de PRs**: junto a cada PR de la lista, en la cabecera del PR, en revisores, revisiones, comentarios, hilos y commits. Si una foto no carga ves las iniciales en el acento del tema; los bots llevan un icono de bot; los equipos salen como texto con un icono de equipo.
- **Tarjeta de perfil al pasar el ratón o con el teclado**: nombre, bio, empresa, ubicación, seguidores y repos, el gráfico de contribuciones del año en el color de tu tema, y «En este repo»: PRs abiertos, mergeados y revisados, tiempo medio hasta el merge y % de CI en verde en sus últimos 30 PRs mergeados.
- **Cuando GitHub oculta las contribuciones de alguien** (repos privados de la organización), el gráfico se reconstruye con la actividad que tú puedes ver: sus PRs, los commits de sus PRs y sus revisiones, marcado como «visible para ti».
- **Tu propio perfil junto al título de PRs**: foto, nombre y tus contribuciones del último año.
- Todo pasa por tu propio `gh`; los perfiles se guardan en caché (1 h, la actividad del repo 10 min) y la política de seguridad de la app solo permite el servidor de fotos de GitHub.

### El estado de fusión obedece a las reglas del repositorio

- **La etiqueta de fusión y el botón Fusionar siguen la protección de rama de GitHub** (`mergeStateStatus`): «Listo para fusionar» solo cuando GitHub lo permitiría; si no, «Desactualizado con {base}», «Bloqueado: falta aprobación», «Bloqueado: faltan checks obligatorios», «Borrador», «Conflictos con la base», «Checks no obligatorios fallando» o «Comprobando…». Fusionar se desactiva cuando GitHub lo rechazaría, y su tooltip dice por qué.
- **Marcar como listo, actualizar rama, volver a borrador**: un botón en la cabecera marca un borrador como listo (`gh pr ready`) o pone al día una rama desactualizada (`gh pr update-branch`, opcionalmente con rebase); «Volver a borrador» está en el menú Review. Cada acción pide un clic de confirmación y nunca se lanza sola.
- **Lumi sigue las mismas reglas**: avisa de que un PR está desactualizado o bloqueado, sugiere marcar como listo un borrador en verde y solo dice que un PR está listo cuando GitHub lo dice.

### Flujos supervisados

- **Los flujos se detienen tras cada paso para que lo revises**: el interruptor «Supervisado», encendido por defecto al aplicar un flujo a mano, pausa después de cada paso de agente sin gastar tokens. Marca un paso con «Pausar después de este paso» (`pause: true`) para que siempre pare ahí. Las automatizaciones nunca pausan salvo en pasos marcados.
- **Una tarjeta de punto de control enseña qué hizo el paso**: lo que hizo el agente y lo que dejó pendiente, los riesgos que vio, los archivos que cambió con `+/−`, el resultado de los tests y los tokens, y «Ver diff del paso» con exactamente los cambios de ese paso.
- **Tú decides cómo sigue**: aprobar con instrucciones para el siguiente paso, rehacer este paso con tus correcciones, editar las instrucciones del siguiente o saltarlo. Los comentarios en el diff del paso rehacen el paso con ellos.

### Paso Publicar

Termina un flujo con un paso **Publicar**, o pulsa **Publicar…** en cualquier tarea que ya haya corrido. Nexo prepara el pull request y te espera.

1. En un flujo, un agente lee los cambios y escribe un borrador: título, descripción, mensaje de commit y nombre de rama. Desde una tarea, Nexo prepara uno básico sin gastar tokens.
2. La tarjeta muestra el borrador, el destino y los archivos. Edita lo que quieras y desmarca lo que no deba entrar. Los archivos que parecen secretos (`.env`, claves) empiezan desmarcados.
3. Pulsa **Publicar como borrador**. Solo entonces Nexo hace el commit, sube la rama y abre el pull request como borrador, o actualiza el que la rama ya tenga.

Si algo falla, la tarjeta dice en qué paso y conserva lo hecho: publicar otra vez sigue desde ahí. Cuando un hook de git rechaza el cambio, **Enviar a un agente** lo manda a arreglar y la tarjeta vuelve.

- Nexo nunca fuerza una subida, ni se salta los hooks, ni sube a la rama de destino o a una protegida.
- Solo publica en el remoto `origin`. No admite pull requests de forks, y el paso no puede ir dentro de un paso en paralelo.
- Usa tu sesión de `gh`, como la pantalla de PRs.

### Pruebas en el navegador

Un paso Tester o personalizado puede abrir tu aplicación en un navegador y comprobar la tarea en pantalla. Está apagado por defecto.

1. Arranca tu aplicación como siempre. Nexo nunca la arranca.
2. Pon la dirección en **Ajustes → Código y git → Pruebas en el navegador** (por ejemplo `https://my-app.test/login`) y marca **Usar navegador** en el paso del flujo.
3. Cuando el flujo llega a ese paso, Nexo abre una ventana de navegador. **Inicia sesión tú** y pulsa **Ya está listo, empezar**. Hasta entonces no se lanza ningún agente.
4. El agente comprueba los criterios de aceptación en esa ventana y deja en la tarea un informe con capturas.

**Prueba el código de la tarea.** Tu dirección de siempre suele servir la carpeta principal, no el worktree de la tarea. Dale a la tarea su propia **Dirección para probar**. Con Laravel Valet, enlaza cada worktree una vez: ejecuta `valet link my-app-task` dentro de la carpeta que muestra la tarea y usa `http://my-app-task.test`. Esa carpeta necesita sus propias dependencias y configuración.

Antes de usarlo:

- El agente actúa con **tu** sesión y puede cambiar datos reales. Usa una cuenta de prueba.
- Cualquier otro sitio está bloqueado. Añade tu CDN, servidor de Vite o proveedor de login en **Otros sitios permitidos**.
- Los flujos automáticos con estos pasos esperan a que alguien confirme.
- Nexo no guarda contraseñas, rechaza las direcciones que las lleven dentro y borra el perfil de la ventana cuando el flujo termina.
- Necesita Google Chrome o Chromium; si no hay ninguno, Doctor ofrece descargar Chromium. No funciona a través de un proxy, ni en pasos paralelos ni en Arena.

### Una consola del agente legible

- **Qué está haciendo, en palabras claras**: «Lee 7 archivos», «Ejecuta los tests», «Mira la página» o por qué no se permitió un comando, en el idioma de la app. **Ver detalles** muestra los comandos y mensajes exactos. También vale para ejecuciones antiguas.
- **Pulsa una fila para ver más**: los archivos que leyó (cada uno se abre en tu editor), los que cambió con sus `+` y `−` (se abren en Ver cambios), el comando completo para copiarlo o el motivo exacto de un error. Las ejecuciones antiguas de Gemini no guardaron los nombres de los archivos leídos.
- **Barra mientras corre un comando**: con el tiempo que lleva; en un commit avisa de que git puede estar ejecutando las comprobaciones del proyecto. No muestra porcentaje porque los agentes no lo dan.
- **Vista previa grande**: los `.md` y las imágenes de la tarea se ven dentro de Nexo al pulsarlos, también desde Ver cambios.
- **Resumen y filtros**: cuántos archivos leyó y cambió, cuántos comandos ejecutó y qué no salió bien, con **Todo**, **Cambios** y **Problemas** para ir directo.
- **Cada herramienta en su propia línea con estilo**: las ediciones de archivos en verde con la ruta y el conteo `+añadidas −quitadas`, los comandos en ámbar, las lecturas y búsquedas atenuadas, y además el progreso de la lista de tareas, los subagentes y las herramientas MCP.
- **El markdown del agente, con formato**: títulos en el color de acento, negritas, código en línea, viñetas, citas y bloques de código, en vez de asteriscos en crudo.
- **Vista ampliada**: un botón en la salida del agente la abre casi a pantalla completa con letra más grande; Esc la cierra.

### Cuotas y uso

Porcentaje usado de cada ventana, cuándo se reinicia y si llegas con el ritmo actual; informe semanal con lo que habría costado por API, éxito al primer intento y desperdicio; comparativa de calidad y costo por modelo y rol. Con el icono de la **barra de menús** ves las cuotas sin abrir la ventana.

![Pantalla de Cuotas y uso con las ventanas de 5 horas y 7 días de Gemini y Claude (orquestador simulado)](docs/images/es/cuotas.png)

La cuota de Claude se lee de la barra de estado de Claude Code, sin gastar tokens (ADR-0011). Doctor la instala en un clic; a mano necesita `jq`:

```sh
mkdir -p ~/.hub && cp scripts/claude-statusline.sh ~/.hub/ && chmod +x ~/.hub/claude-statusline.sh
```

y en `~/.claude/settings.json`:

```json
"statusLine": { "type": "command", "command": "~/.hub/claude-statusline.sh" }
```

### Flujos y canvas de agentes

Los flujos encadenan agentes con roles (Planner, Implementer, Reviewer, Tester, Docs…), cada uno con su modelo, su respaldo y su tope de tokens. Se guardan como YAML en `.hub/flujos/` y se versionan con git.

- Cuatro plantillas (Feature completa, Bugfix rápido, Refactor seguro, Revisión cruzada de PR), generar un flujo describiéndolo o **desde tu `CLAUDE.md`**.
- Pasos de aprobación humana, condiciones y reintentos, pasos en paralelo, tests del proyecto como semáforo.
- Disparadores: manual, por nivel de tarea, por horario, por commit en una rama, por fallo de CI y por pull request.
- El **canvas** muestra el flujo como nodos (React Flow), con la línea de tiempo de tokens y el avance en vivo.

| Editor de flujos | Canvas de agentes |
|---|---|
| ![Editor del flujo «Feature completa»: pasos con rol, modelo, respaldo y herramientas MCP, y a la derecha disparador y presupuesto](docs/images/es/flujos.png) | ![Canvas con los nodos Planner, Implementer, Reviewer y Tester conectados al Context Hub y la línea de tiempo de tokens](docs/images/es/canvas.png) |

### Context Hub: memoria, prompts y reglas

Un servidor MCP local que Nexo conecta a cada agente, con 11 herramientas (`get_project_context`, `search_memory`, `save_decision`, `get_handoff`, `write_handoff`, `key_files`, …).

- **Memoria** con búsqueda híbrida (palabras clave + embeddings locales): decisiones, traspasos, notas, documentos importados y `CONTEXT.md`, filtrable por módulo.
- `CONTEXT.md` es la fuente única: Nexo genera `CLAUDE.md`, `GEMINI.md` y `AGENTS.md` a partir de él sin pisar tus ediciones manuales.
- **Prompts** reutilizables con variables (`{{tarea}}`, `{{rama}}`, `{{archivos}}`…) que se invocan con `/` al escribir una tarea o desde un paso de flujo.
- **Reglas** (estilo, seguridad, verificación) que se aplican solas por alcance y rol, o se vinculan a prompts, flujos y tareas.

![Context Hub en la pestaña Prompts: el prompt «Corregir bug» con sus reglas vinculadas y variables detectadas](docs/images/es/context-hub-prompts.png)

### Y además

- **Arena**: 2 o 3 modelos resuelven la misma tarea en paralelo, cada uno en su worktree; comparas y eliges la ganadora.
- **PRs y CI**: panel de pull requests y checks de GitHub a través de `gh`; desde un check en rojo lanzas un agente que lo arregla.
- **Varios repos** a la vez, con perfiles de workspace y cuotas compartidas.
- **Aprobación de comandos en vivo**: si un agente pide algo fuera de la lista de comandos seguros, decides tú (una vez, siempre en este repo o denegar).
- Paleta de comandos **⌘K**, captura rápida de tareas con un atajo global, notificaciones nativas accionables.
- **Doctor**: comprueba CLIs, sesión, statusline, SQLite, worktrees, el servidor de IA local y los escalones de prioridad obsoletos, y repara en un clic.
- **Logros**: la XP premia la eficiencia (flujos terminados, tareas bajo presupuesto, revisiones cruzadas), nunca gastar tokens. Desbloquea estatuas, parques y otros adornos para la ciudad.

![Pantalla de Logros con el nivel, los objetivos de la semana y los logros por desbloquear](docs/images/es/logros.png)

> Las capturas se hicieron con el propio código de Nexo como proyecto de ejemplo. Las marcadas como «orquestador simulado» usan los datos de demostración que trae la UI cuando no hay un orquestador conectado (proyecto ficticio `reservas-app`). Las capturas de la interfaz en inglés están en el [README en inglés](README.md).

## Requisitos

| Herramienta | Versión | Para qué |
|---|---|---|
| Node.js | 22.13 o más reciente | El orquestador (usa `node:sqlite`). También en la máquina donde se use la app empaquetada. |
| pnpm | 11 | Monorepo (`packageManager: pnpm@11.1.2`). |
| Rust | estable, 1.92+ | La app de escritorio (Tauri 2). No hace falta para la UI en el navegador. |
| git | cualquiera reciente | Worktrees, diff, fusión, churn. |
| Dependencias de Tauri | según el sistema | Ver [docs/EMPAQUETAR.md](docs/EMPAQUETAR.md). |

CLIs de IA compatibles (al menos uno, con su sesión iniciada):

| CLI | Binario | Modelos |
|---|---|---|
| [Claude Code](https://docs.claude.com/en/docs/claude-code) | `claude` | Claude Opus, Sonnet y Haiku |
| Antigravity CLI | `agy` (modo ACP) | Gemini 4 (Neon, Carbon, Hydrogen) |
| [OpenCode](https://opencode.ai) | `opencode` | Los modelos que tengas configurados en OpenCode |

Opcionales: [`gh`](https://cli.github.com/) para PRs, CI e importar issues; `jq` para la cuota real de Claude.

## Cómo iniciarlo (desarrollo)

```bash
pnpm install
pnpm app                                  # app de escritorio: lanza ella misma el orquestador
```

**App de escritorio:** la primera vez pide la carpeta del proyecto (se guarda en `~/.hub-ia/config.json`). Desde ahí, al abrir la app arranca el orquestador sobre esa carpeta y lo detiene al salir; si la app muere de golpe, el orquestador se cierra solo en unos 2 s. Para cambiar de proyecto, pulsa su nombre en la barra superior. Si ya hay un orquestador en el puerto 4317 (por ejemplo, `pnpm core`), la app usa ese.

Otras formas de arrancarlo:

```bash
pnpm --filter @hub/desktop dev            # solo la UI en el navegador: http://localhost:1420
pnpm core --repo /ruta/a/tu/repo          # orquestador a mano en :4317 (para el navegador o depurar)
pnpm fake-core                            # orquestador simulado por WebSocket en :4317
pnpm test && pnpm typecheck               # tests y tipos de todo el monorepo
```

- **Solo navegador:** si no hay ningún orquestador corriendo, la UI usa uno simulado dentro de la página (aparece la etiqueta **Simulado**). Sirve para trabajar en la interfaz sin CLIs ni cuota.
- **Con `pnpm core`:** escribe una tarea en la barra superior, ábrela (**Ver detalle**), pulsa **Iniciar** y usa **Pasar la posta**. En modo desarrollo, el botón **Simular: Claude al 95%** del mapa dispara el aviso de cambio de suscripción.
- **Opciones del orquestador:** `--port` (o `HUB_PORT`), `--global-db <ruta>` (o `HUB_GLOBAL_DB`), `HUB_NO_EMBED=1` para memoria solo por palabras clave.
- El orquestador exige un token para conectarse (ADR-0012); se guarda en `~/.hub-ia/core-token` y el servidor de Vite se lo pasa a la UI en desarrollo.

## Empaquetar

```bash
pnpm --filter @hub/desktop tauri build
```

Compila la interfaz, empaqueta el orquestador con `scripts/package-core.mjs` (ADR-0013) y genera `Nexo.app` y el `.dmg` en `apps/desktop/src-tauri/target/release/bundle/`.

- **macOS:** probado.
- **Linux:** debería funcionar, pero **aún no se ha probado**: `tauri build --bundles deb,rpm,appimage` con las dependencias de WebKitGTK.
- **Windows:** no soportado todavía (el shell usa grupos de procesos y un shell Unix para encontrar `node` y los CLIs).
- Hay que empaquetar en cada sistema: `onnxruntime-node` y `sqlite-vec` son binarios nativos de cada plataforma. La app usa el `node` del sistema (22.13+).

La guía completa, paso a paso para cada sistema y con solución de problemas, está en **[docs/EMPAQUETAR.md](docs/EMPAQUETAR.md)**.

## Para quién es

- **Quien paga más de una suscripción de IA** (por ejemplo, Claude y Gemini) y quiere aprovechar las dos sin copiar el contexto a mano cada vez que una se agota.
- **Quien quiere delegar tareas a agentes con control**: cada tarea aislada en su worktree, diff antes de fusionar, presupuestos, aprobación de comandos y revisión cruzada entre proveedores.
- **Quien quiere entender un repositorio**: la ciudad, las capas y el plano de cada edificio ayudan a ver qué módulos pesan, cuáles cambian y cómo se conectan.
- **Equipos pequeños** que quieren compartir reglas, prompts y flujos versionados en el repo (`.hub/flujos/`, `CONTEXT.md`).

Lo que no es: Nexo no es un servicio en la nube ni un modelo propio. No sustituye a los CLIs, los orquesta. Hoy es una herramienta personal y local: cada persona la ejecuta en su máquina con sus propias suscripciones.

## Arquitectura

Monorepo con pnpm y Turborepo. El shell de escritorio solo arranca y vigila el orquestador; toda la lógica vive en Node y la interfaz habla con él por WebSocket (ADR-0001, ADR-0002).

```mermaid
flowchart LR
  subgraph App["App de escritorio (Tauri 2 · Rust)"]
    UI["Interfaz<br/>React 19 · three.js · React Flow"]
    Shell["Shell: ventana, bandeja,<br/>notificaciones, atajo global"]
  end
  Core["Orquestador<br/>@hub/core (Node 22)"]
  Hub["Context Hub<br/>servidor MCP"]
  CLIs["CLIs oficiales<br/>claude · agy · opencode"]
  Repo[("Tu repositorio<br/>worktrees · .hub/")]
  DB[("SQLite<br/>.hub/hub.sqlite<br/>~/.hub-ia/global.sqlite")]

  Shell -- "lanza y vigila" --> Core
  UI <-- "WebSocket + token" --> Core
  Core -- "lanza" --> CLIs
  CLIs <-- "MCP" --> Hub
  Core --> Repo
  Core --> DB
  Hub --> DB
```

| Paquete | Qué hace |
|---|---|
| `apps/desktop` | Interfaz (React + Vite) y shell de Tauri (`src-tauri/`). |
| `packages/core` | Orquestador: tareas, ejecuciones, worktrees, router, flujos, Arena, PRs, servidor WebSocket. |
| `packages/adapters` | Adaptadores de Claude Code, Antigravity (ACP) y OpenCode; comandos seguros. |
| `packages/context-hub` | Servidor MCP: memoria híbrida, traspasos, índice de código, sincronización de `CONTEXT.md`. |
| `packages/router` | Clasificador de tareas, tabla de asignación y selección por cuota. |
| `packages/workflows` | Formato YAML de flujos, validación y plantillas. |
| `packages/city` | Módulos, imports, layout de la ciudad y del plano. |
| `packages/gamification` | XP, niveles, logros y objetivos semanales. |
| `packages/db` | Esquema y migraciones de SQLite. |
| `packages/shared` | Tipos y protocolo de eventos compartidos. |
| `packages/ui` | Tokens de diseño, temas y comprobación de contraste. |
| `packages/fake-core` | Orquestador simulado para la UI y los tests. |

Más contexto: [docs/SPEC.md](docs/SPEC.md), [docs/PLAN.md](docs/PLAN.md) y las decisiones en [docs/decisions/](docs/decisions/).

## Datos y privacidad

Todo se guarda en tu máquina. Nexo no tiene servidor ni telemetría.

| Dónde | Qué |
|---|---|
| `~/.hub-ia/config.json` | Carpeta del proyecto elegida en la app de escritorio. |
| `~/.hub-ia/global.sqlite` | Datos compartidos entre proyectos: uso y cuotas, perfiles, prompts y reglas. |
| `~/.hub-ia/core-token` | Token del orquestador (solo legible por tu usuario). |
| `~/.hub-ia/models/` | Modelo de embeddings local (~120 MB). |
| `~/.hub-ia/logs/core.log` | Registro del orquestador. |
| `<proyecto>/.hub/hub.sqlite` | Tareas, ejecuciones, memoria, ajustes, ciudad e índice de código del proyecto. |
| `<proyecto>/.hub/worktrees/`, `.hub/runs/` | Worktrees de las tareas y salidas de las ejecuciones. |
| `<proyecto>/.hub/flujos/*.yaml`, `.hub/city.json` | Flujos y organización de la ciudad: pensados para versionarse con git. |

Nexo añade `.hub/worktrees/`, `.hub/runs/`, `.hub/models/` y `.hub/*.sqlite*` a `.git/info/exclude` para no ensuciar tu repo.

Las credenciales opcionales de Jira o Linear (Ajustes → Integraciones) se guardan solo en tu máquina, nunca en el repo.

Conexiones a internet: la descarga del modelo de embeddings la primera vez (Hugging Face), `gh` si usas PRs/CI/issues, y Jira o Linear si los configuras. Ten en cuenta que **los CLIs de IA sí envían tu código a sus proveedores** (Anthropic, Google, el que uses en OpenCode), igual que si los usaras desde la terminal.

## Estado

Las fases 0 a 27 están terminadas: núcleo, router y cuotas, flujos y canvas, ciudad y logros, ahorro de cuota, código y git, Context Hub, varios repos, IDE ligero, analítica, escritorio nativo, PRs y CI, prompts y reglas, grafo de código y plano del edificio, interfaz en inglés, prioridad de modelos e IA local, y ajustes por secciones con Lumi y la nueva bienvenida, el nudo de la marca con un tema que llega a todo, Lumi consciente con un modo automático opcional, perfiles de GitHub en PRs y CI, y un estado de fusión que obedece a las reglas del repositorio, una consola del agente legible, flujos supervisados con un punto de control tras cada paso, y pruebas en el navegador con tu propio login.

La lista completa, con lo que se verificó en cada fase, está en **[docs/ESTADO.md](docs/ESTADO.md)**.

## Contribuir

Las contribuciones son bienvenidas. Lee **[CONTRIBUTING.md](CONTRIBUTING.md)** antes de abrir un pull request. En resumen:

- `main` está protegida: no se puede hacer `push` directo; todo entra por **pull request**.
- Ramas `feat/…`, `fix/…`, `docs/…`; commits en inglés con *conventional commits*, firmados con `git commit -s`.
- Código, commits y documentación en inglés; los textos de la interfaz viven en los diccionarios de `apps/desktop/src/i18n/` (español e inglés) y `pnpm check:i18n` no debe encontrar textos sin traducir.
- `pnpm test && pnpm typecheck` en verde y el [checklist de rendimiento](docs/PERFORMANCE.md) revisado.

## Licencia

Nexo se publica con la **[PolyForm Noncommercial License 1.0.0](LICENSE)**.

Copyright (c) 2026 Roibert David Peñaloza Valencia ([@thanatosartcoder](https://github.com/thanatosartcoder)).

En pocas palabras (el texto que vale es el de [LICENSE](LICENSE)):

- **Puedes** usarlo, estudiarlo, modificarlo y compartirlo para fines **no comerciales**: uso personal, aprendizaje, investigación, proyectos por hobby, y uso dentro de organizaciones sin ánimo de lucro, instituciones educativas, organismos públicos de investigación o gobierno.
- Si lo compartes o publicas una versión modificada, tiene que ir con esta misma licencia (o su URL) y la línea `Required Notice` del archivo LICENSE.
- **No puedes** usarlo con fines comerciales: venderlo, ofrecerlo como servicio de pago, incluirlo en un producto comercial ni usarlo para el trabajo de una empresa con ánimo de lucro.
- Para cualquier uso comercial necesitas **permiso por escrito del autor**. Escríbele a través de su [perfil de GitHub](https://github.com/thanatosartcoder).

Nexo es **código disponible** (*source-available*), no código abierto según la definición de la OSI: puedes ver y modificar el código, pero la licencia restringe el uso comercial.
