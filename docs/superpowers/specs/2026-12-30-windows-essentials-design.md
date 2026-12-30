# Nexo en Windows · Etapa 1: lo esencial

**Fecha:** 2026-12-30 · **Rama:** `feat/windows-essentials` · **Estado:** diseño aprobado en conversación, pendiente de revisión del spec

## 1. Objetivo

Que en Windows 10 u 11 (x64) se pueda instalar Nexo, crear una tarea, ejecutar un agente, cancelarlo, revisar el diff y fusionar, sin cambiar el comportamiento en macOS.

**Etapa 2, fuera de este documento:** terminal por tarea, pruebas en el navegador y monitor de cuota de Claude.

**Fuera de alcance:** Windows ARM (`sqlite-vec` no publica binario), WSL, firma del instalador, actualización automática y publicación de una versión oficial.

## 2. Decisiones

| Tema | Decisión |
|---|---|
| Diferencias entre sistemas | Un adaptador por sistema, elegido al arrancar. El código actual es el adaptador Unix y no cambia de comportamiento. |
| Tarea para Claude | macOS y Linux: argumento, como hoy. Windows: entrada estándar. |
| `cmd.exe` | Nexo nunca lanza un CLI a través de él. |
| Permisos | Lista común; reglas propias de cada sistema. Ante la duda no se permite. |
| Instalador | NSIS (`.exe`), por usuario, sin firma, generado en GitHub Actions. |
| Pruebas | Actions en cada cambio y una prueba manual en un equipo real. |

### Por qué no `cmd.exe`

Los CLIs instalados con npm son archivos `.cmd`, y Node no los ejecuta sin una shell. Pasar por `cmd.exe` tiene dos problemas: limita la línea a 8191 caracteres e interpreta `&`, `|`, `%` y `^`. El texto de una tarea puede venir de un ticket, así que podría acabar ejecutándose.

La entrada estándar evita además el límite de 32 767 caracteres que Windows pone a cualquier línea de comandos.

## 3. Procesos

### 3.1 Adaptador de plataforma

Un módulo nuevo en `packages/adapters` con dos implementaciones, `unix` y `windows`:

- `resolveProgram(name)`: devuelve el ejecutable y los argumentos previos, o un error claro.
- `spawnProgram(name, args, opts)`: lanza sin ventana de consola.
- `stopTree(child)`: detiene el proceso y sus hijos.

Lo usan todos los puntos que hoy llaman a `spawn` con un CLI, `git` o `gh`: `process.ts`, `acp/client.ts`, `pr-panel.ts`, `cli-status.ts` y `doctor.ts`. La implementación `unix` hace exactamente lo que hace hoy cada uno.

### 3.2 Encontrar programas en Windows

1. Las carpetas de `Path` (el nombre de la variable no distingue mayúsculas).
2. Las carpetas habituales: `%APPDATA%\npm`, `%LOCALAPPDATA%\Programs`, `%USERPROFILE%\.local\bin` y `%ProgramFiles%\nodejs`.
3. En cada carpeta, `.exe` antes que `.cmd`.

Si el resultado es un `.cmd` de npm, se lee para localizar el programa real y se ejecuta directamente (`node script.js` o el `.exe` al que apunta). Si su formato no se reconoce, no se ejecuta: el error nombra el archivo y Doctor lo muestra.

En la parte nativa (`core.rs`, `shell_path.rs`) se busca Node igual, se usa `USERPROFILE` en lugar de `HOME` y se separa `Path` con las funciones de la biblioteca estándar. La ruta del núcleo se entrega sin el prefijo `\\?\`.

### 3.3 Tarea para Claude

`ClaudeCodeAdapter` recibe del adaptador de plataforma cómo entregar la tarea. En Windows, `-p` va sin texto y la tarea se escribe en la entrada estándar.

`--append-system-prompt` sigue como argumento salvo que el CLI admita un archivo. **Por comprobar** al implementar. Si no lo admite y la línea supera el límite, la ejecución falla con un mensaje claro, sin recortar el texto.

La llamada `structured` sigue la misma regla.

Un test fija los argumentos exactos de macOS. Gemini y OpenCode ya reciben la tarea por la entrada estándar (ACP) y no cambian.

### 3.4 Cancelar y cerrar

- **Cancelar:** `stopTree` termina el árbol de procesos. El adaptador anota la cancelación antes de detenerlo, porque Windows no informa de `SIGTERM`.
- **Salir:** la app cierra la entrada estándar del núcleo; el núcleo lo interpreta como petición de cierre y guarda la base de datos. Tras 2 segundos se termina lo que quede. Esta señal solo se activa en Windows.
- **Cierre inesperado:** la app mete el núcleo en un *Job Object* que se termina al cerrarse la app. Los agentes heredan el grupo.

## 4. Permisos

El filtro de `commands.ts` conserva la lista, las opciones peligrosas y las reglas de bash y zsh. En Windows usa sus propias reglas para separar palabras y detectar expansiones:

- **Rutas:** `\` y `/`, unidad (`C:\x`, `D:x`), red (`\\servidor\x`) y `..\`. Lo que quede fuera del worktree pide permiso.
- **`cmd` y PowerShell:** piden permiso `%VAR%`, `!VAR!`, `$`, `^`, el acento grave, `( )`, `{ }`, `@` y las comillas sin cerrar.
- **Nombres:** `npm`, `npm.cmd` y `NPM` son el mismo comando.
- No se sabe qué consola ejecutará el comando, así que se aplican las reglas de las dos a la vez.

Gemini y OpenCode preguntan a la persona. Claude niega lo que no está en la lista, como hoy.

**Por comprobar** al implementar: qué consola usa cada CLI en Windows y cómo se escriben las reglas de Claude para PowerShell. Hasta confirmarlo, solo se envían las reglas `Bash(...)` actuales.

## 5. Escritorio

- **Editor:** los mismos editores, con el buscador de 3.2 y sus carpetas de instalación habituales.
- **Terminal externa:** Windows Terminal (`wt.exe`) y, si no está, PowerShell.
- **Ventana:** barra de título normal de Windows.
- **Atajos:** la interfaz muestra `Ctrl` en lugar de `⌘`. Se revisa que cada atajo responda también a `Ctrl`.
- **Funciones de la etapa 2:** el núcleo indica en el `snapshot` qué funciones admite el sistema. La interfaz muestra «Todavía no disponible en Windows», y un flujo con `browser: true` avisa antes de empezar.
- **CSS:** la hoja inicial está en 89,89 kB de 90 kB. No se añaden clases nuevas de Tailwind.

## 6. Diagnóstico

Botón «Copiar diagnóstico» en Doctor, en todos los sistemas:

- **Incluye:** versión de Nexo, sistema, Node, CLIs encontrados con su versión y ubicación, resultado de cada comprobación y las últimas 50 líneas del registro del núcleo.
- **Oculta:** carpeta y nombre de usuario, rutas de los repos, correos, tokens y la parte de las direcciones web que va tras el dominio.
- Muestra el texto ya filtrado antes de copiarlo. No envía nada.

## 7. Instalador

- Destino NSIS en modo `currentUser`. macOS conserva `app` y `dmg`.
- `package-core.mjs` lanza `pnpm` y `npm` de forma compatible con Windows. Ya elige los binarios nativos del sistema donde se ejecuta.
- El workflow de Windows gana un trabajo que depende de los tests, genera el instalador y lo guarda como artefacto. Se ejecuta a mano y en `main`, no en cada PR.
- **Requisitos de quien lo usa:** Git, Node 22.13 o posterior y al menos un CLI con sesión iniciada.

## 8. Pruebas

**En GitHub Actions, con CLIs falsos:**
- un `.cmd` de npm y uno desconocido;
- rutas con espacios y tildes;
- una tarea de más de 40 000 caracteres;
- texto con `&`, `|`, `%`, `^`, comillas y saltos de línea, que debe llegar idéntico;
- un agente con procesos hijos que deben desaparecer al cancelar;
- la tabla de comandos permitidos y bloqueados.

Los tests de macOS no se modifican para que pasen en Windows: los que dependan de Unix se omiten allí de forma explícita y con motivo.

**En un Mac, aparte de la app:** una tarea enviada a Claude real por la entrada estándar.

**En un equipo con Windows, a mano:**
1. Instalar y abrir Nexo.
2. Doctor encuentra los CLIs.
3. Crear una tarea y ejecutarla.
4. Cancelar otra a medias.
5. Revisar el diff y fusionar.
6. Cerrar Nexo y comprobar que no quedan procesos.

La etapa se da por terminada cuando pasan los seis pasos. Hasta entonces, la documentación dice «experimental».

## 9. Orden de trabajo

1. Lista real de fallos de los tests en Windows.
2. Adaptador de plataforma y parte nativa (sección 3).
3. Permisos (sección 4).
4. Escritorio y diagnóstico (secciones 5 y 6).
5. Instalador, documentación y prueba manual (secciones 7 y 8).

## 10. Riesgos

- **GitHub Actions no asigna máquinas a la cuenta** a fecha de hoy, tampoco de Linux. Sin resolverlo no hay tests en Windows ni instalador.
- **Formato de los `.cmd`:** lo decide npm y puede cambiar. Un formato desconocido da un error claro.
- **Dos caminos de lanzamiento:** el uso diario en macOS no prueba el de Windows. Lo cubren los tests y la prueba manual.
