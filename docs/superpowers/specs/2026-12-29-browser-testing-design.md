# Fase 27 · Pruebas en el navegador (primera entrega)

**Fecha:** 2026-12-29
**Estado:** borrador, pendiente de revisión.
**Rama:** `feat/phase-27-browser-testing`

## 1. Problema

El paso Tester solo puede ejecutar comandos. No puede abrir la aplicación, entrar y comprobar que lo que pide la tarea funciona en pantalla.

Arrancar una aplicación cualquiera de forma automática es complicado, y adivinar cómo se hace sale mal. **En esta entrega Nexo no arranca ni adivina nada:** la persona tiene la aplicación corriendo, da la dirección y escribe los pasos para entrar.

## 2. Decisiones

1. **La persona arranca la aplicación** como siempre (Valet, Docker, `pnpm dev`…).
2. **La dirección puede ser cualquiera que funcione en su máquina**, no solo `localhost`. Ejemplo: `https://acme.my-app.test/login`, servida por Valet.
3. **Los pasos para entrar son texto libre** escrito por la persona. Son opcionales: si la aplicación no pide login, se dejan vacíos.
4. **Las credenciales van aparte de los pasos.** En los pasos se escribe su nombre (`APP_USER`), nunca su valor.
5. **Apagado por defecto.** Se activa por paso del flujo, porque el navegador gasta bastantes tokens.
6. **Navegador oculto**, con un interruptor en Ajustes para verlo mientras trabaja.

**Fuera de alcance:** arrancar o parar la aplicación, preparar bases de datos, crear enlaces de Valet, generar tests de Playwright, comparar capturas y usar el navegador en Arena o en pasos paralelos.

## 3. Qué configura la persona

### 3.1 Una vez por repositorio (Ajustes → Código y git → «Pruebas en el navegador»)

| Campo | Ejemplo |
|---|---|
| Dirección | `https://acme.my-app.test/login` |
| Pasos para entrar | «Escribe APP_USER en Email y APP_PASSWORD en Password. Pulsa "Login to your account". Espera a ver el panel.» |
| Credenciales (nombre y valor) | `APP_USER`, `APP_PASSWORD` |
| Otros sitios permitidos | `fonts.googleapis.com` |
| Ver el navegador | apagado |

El valor de una credencial guardada no se vuelve a mostrar: solo se puede sustituir o borrar.

### 3.2 En cada tarea: «Dirección para probar»

**La dirección del repositorio puede servir otro código que el de la tarea.** Con Valet, `my-app.test` apunta al repositorio principal. El agente trabaja en `.hub/worktrees/<tarea>`, así que probaría código sin sus cambios.

La tarea tiene por eso su propio campo, que manda sobre el del repositorio. Caso real ya comprobado: el enlace `my-app-task` apunta al worktree de esa tarea, y su dirección es `http://acme.my-app-task.test/login`.

- El campo enseña la carpeta del worktree, con un botón para copiarla.
- Si la tarea no tiene dirección propia, se usa la del repositorio y el informe lleva el aviso «Probado en la dirección del repositorio: puede no incluir los cambios de esta tarea».
- Nexo no intenta deducir qué carpeta sirve una dirección.

### 3.3 En el flujo

Los pasos `tester` y `custom` tienen una casilla «Usar navegador» (`browser: true` en el YAML).

## 4. Qué ocurre al ejecutar el paso

1. **Comprobación previa, sin gastar tokens.** Nexo pide la dirección con un límite de 10 s. Si no hay dirección o no responde, el flujo queda en pausa con el motivo y no se lanza ningún agente. Cualquier respuesta HTTP por debajo de 500 vale, incluidas las redirecciones.
2. **Se añade el navegador al paso** como segundo servidor MCP, `browser`, junto al Context Hub.
3. **El agente recibe** la dirección, los pasos para entrar, los nombres de las credenciales y la descripción de la tarea. Se le pide comprobar cada criterio de aceptación y no cambiar código.
4. **El agente entrega un informe** con la herramienta `write_browser_report`.
5. **El navegador se cierra** al acabar el paso, también si se cancela o falla. La sesión no se guarda.

### 4.1 Informe

`write_browser_report { summary, checks: [{ criterion, result, note?, screenshot? }] }`, con `result` igual a `pass`, `fail` o `blocked`. Máximo 30 comprobaciones.

| Resultado | Efecto en el flujo |
|---|---|
| Todo `pass` | El paso termina bien |
| Algún `fail` | El paso falla y se aplica su `onFail` |
| Algún `blocked` y ningún `fail` | El flujo se pausa: hace falta la persona (por ejemplo, no pudo entrar) |
| No hay informe, o está vacío | Se trata como `blocked`: nunca se da por probado |

`blocked` no pasa por `onFail`: mandar al implementador a arreglar una contraseña mala solo gasta cuota.

### 4.2 Lo que ve la persona

El cajón de la tarea muestra una sección «Pruebas en el navegador»: dirección probada, aviso si es la del repositorio, resumen y lista de comprobaciones con su resultado y su captura. Al pulsar una captura se ve grande.

## 5. Diseño técnico

### 5.1 Navegador

- `@playwright/mcp`, con **versión fija**, como dependencia de `@hub/core`. `scripts/package-core.mjs` lo incluye en la app (ADR-0013).
- Usa Google Chrome si está instalado. Si no, el Chromium de Playwright. Doctor avisa si no hay ninguno y ofrece descargarlo; nunca se descarga sin pedirlo.
- Sesión aislada en memoria: no toca el perfil ni las sesiones de la persona.
- `writeMcpConfig` añade el servidor `browser` solo si el paso lo pide. La configuración se escribe en `.hub/runs/<run>/`, y las capturas en `.hub/runs/<run>/browser/`.

### 5.2 Sitios permitidos

Chromium arranca con `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE <host>…`, con el host de la dirección y los «otros sitios permitidos». Así el límite lo pone el navegador, no las instrucciones al agente. No se usa `--allowed-origins`: su propia ayuda dice que no es un límite de seguridad.

Consecuencia: si la página usa un CDN o un servidor de Vite en otro host, hay que añadirlo. El informe incluye los hosts bloqueados para que se vea qué falta.

### 5.3 Permisos

- Herramientas permitidas: navegar, volver, instantánea, clic, escribir, rellenar formularios, seleccionar, teclas, pasar el cursor, esperar, diálogos, pestañas, tamaño, consola, red, captura y cerrar.
- Denegadas: `browser_run_code_unsafe`, `browser_evaluate`, `browser_file_upload` y `browser_drop`.
- **Claude:** cada herramienta permitida va en `--allowedTools`. **Antigravity y OpenCode:** `decidePermission` y `decideOpencode` aceptan esa misma lista. La lista vive en un solo sitio de `@hub/adapters`.
- Sin `browser: true`, el servidor no existe y las herramientas se niegan.

### 5.4 Credenciales

- Se guardan en `~/.hub-ia/browser/<id del repo>.env`, con permisos `600`: fuera del repositorio, de SQLite y del estado que recibe la interfaz, que solo conoce los nombres.
- Se pasan con `--secrets`. El agente escribe `APP_PASSWORD`, el navegador pone el valor real y las respuestas lo muestran como `<secret>APP_PASSWORD</secret>`.

### 5.5 Datos y protocolo

- **DB, migración nueva:** `tasks.test_url TEXT` y la tabla `browser_reports (run_id, url, from_repo, summary, checks, at)`.
- **Ajustes por repositorio:** dirección, pasos, otros sitios y «ver navegador», en el mismo sitio que `test_command` (ADR-0022).
- **Flujos:** `StepSchema.browser: z.boolean().optional()`, válido solo en `tester` y `custom`. `flowToYaml` lo escribe solo si es `true`.
- **Comandos:** `task.update.testUrl` y `browser.secrets.set { name, value | null }`. El valor viaja del escritorio al core y no vuelve en ningún evento.
- **Context Hub:** `write_browser_report`, activa solo en estos pasos (`HUB_BROWSER=1`), con el mismo patrón que `write_review_draft`. Rechaza capturas fuera de la carpeta del run.
- **Capturas:** la interfaz las pide al core por run y nombre de archivo, con el token existente (ADR-0012).

## 6. Comprobado antes de escribir este documento

Con `@playwright/mcp` 0.0.88 y Google Chrome en la máquina de desarrollo:

- Abre `https://acme.my-app.test/login` y ve los campos Email y Password. Acepta el certificado de Valet sin desactivar la seguridad HTTPS. No se intentó iniciar sesión.
- Con la regla de hosts, `https://example.com` y `http://1.1.1.1` quedan bloqueados.
- Con credenciales falsas en una página local, la página recibe el valor real y las respuestas lo muestran tapado.
- `http://acme.my-app-task.test/login` responde 200 y el enlace apunta al worktree de esa tarea.
- Una captura **con nombre explícito** se guarda en la carpeta de trabajo, que sería el worktree. Se pedirá al agente no poner nombre, y Nexo descartará del worktree cualquier captura que aparezca durante el paso.

**Sin comprobar:** el navegador dentro de `agy` y de OpenCode, y el empaquetado en la app compilada. Son lo primero que debe probar el plan.

## 7. Riesgos

- **La prueba toca datos reales de la base local.** El agente crea y edita registros. Ajustes lo advierte y recomienda un usuario y un tenant de prueba. Una aplicación local también puede hablar con servicios externos (en Esa aplicación, NetSuite) desde su propio servidor: la regla de hosts solo limita al navegador.
- **Las credenciales no son invisibles.** Taparlas evita que acaben en prompts y registros, pero no es una barrera: codificadas de otra forma en una URL pueden aparecer (pasó con el email en la prueba), y las capturas pueden mostrarlas. Hay que usar solo cuentas de prueba.
- **Texto malicioso en la página.** El agente lee lo que ve. Lo limitan los sitios permitidos, la lista de herramientas y los permisos de comandos que ya existen.
- **Dos tareas en la misma base de datos** pueden estorbarse. Esta entrega no lo evita.

## 8. Pruebas

- **Esquema:** `browser` se acepta en `tester` y `custom`, se rechaza en el resto y sobrevive al viaje YAML ↔ borrador.
- **Core:** la dirección de la tarea manda sobre la del repositorio; si no responde, pausa sin lanzar el agente; cada fila de la tabla de 4.1; `mcp.json` solo lleva `browser` cuando toca.
- **Credenciales:** permisos `600`; el valor no aparece en eventos, en la base de datos, en `mcp.json` ni en el prompt.
- **Adaptadores:** cada uno permite la lista y niega el resto, con y sin `browser`.
- **Context Hub:** valida el informe y rechaza rutas de captura fuera del run.
- **Navegador real** (se salta si no hay Chrome): página local con login, credencial tapada y host externo bloqueado.
- **Escritorio:** la sección del cajón con los tres resultados y el aviso de dirección del repositorio; Ajustes nunca muestra un valor guardado.
- **Presupuestos:** los de `docs/PERFORMANCE.md`. El CSS está en 89,81 kB de 90, así que la interfaz reutiliza clases existentes.

## 9. Después

1. Nexo prepara, arranca y cierra la aplicación de cada worktree con los comandos que dé la persona.
2. El agente convierte lo probado en tests de Playwright del repositorio (Esa aplicación ya tiene `test:e2e`).
