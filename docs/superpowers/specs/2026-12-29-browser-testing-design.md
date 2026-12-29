# Fase 27 · Pruebas en el navegador (primera entrega)

**Fecha:** 2026-12-29
**Estado:** implementado; falta la prueba real con una persona ([ADR-0025](../../decisions/ADR-0025-browser-testing.md)).
**Rama:** `feat/phase-27-browser-testing`

## 1. Problema

El paso Tester solo puede ejecutar comandos. No puede abrir la aplicación, entrar y comprobar que lo que pide la tarea funciona en pantalla.

Arrancar una aplicación cualquiera de forma automática es complicado, y adivinar cómo se hace sale mal. **En esta entrega Nexo no arranca ni adivina nada:** la persona tiene la aplicación corriendo, da la dirección e inicia sesión ella misma.

## 2. Decisiones

1. **La persona arranca la aplicación** como siempre (Valet, Docker, `pnpm dev`…).
2. **La dirección puede ser cualquiera que funcione en su máquina**, no solo `localhost`. Ejemplo: `https://acme.my-app.test/login`, servida por Valet.
3. **El login lo hace SIEMPRE la persona**, a mano, en la ventana que abre Nexo. El agente nunca inicia sesión.
4. **El agente SIEMPRE espera la confirmación de la persona.** No se lanza hasta que pulsa «Ya está listo, empezar», en cada paso con navegador y en cada repetición. No hay opción para saltárselo, ni cuando la aplicación no pide login ni en flujos automáticos.
5. **Nexo no pide, guarda ni transmite credenciales.**
6. **Apagado por defecto.** Se activa por paso del flujo, porque el navegador gasta bastantes tokens.
7. **El navegador es visible**, porque la persona tiene que entrar en él. El agente trabaja en esa misma ventana.

**Fuera de alcance:** arrancar o parar la aplicación, preparar bases de datos, crear enlaces de Valet, generar tests de Playwright, comparar capturas y usar el navegador en Arena o en pasos paralelos.

## 3. Qué configura la persona

### 3.1 Una vez por repositorio (Ajustes → Código y git → «Pruebas en el navegador»)

| Campo | Ejemplo |
|---|---|
| Dirección | `https://acme.my-app.test/login` |
| Indicaciones para preparar la prueba (opcional) | «Entra con el usuario de pruebas y elige el rol Administrador.» |
| Otros sitios permitidos | `fonts.googleapis.com` |

Las indicaciones son un recordatorio **para la persona**: se muestran al pedirle que entre y no se envían al agente. El campo avisa de que no se escriban contraseñas en él.

### 3.2 En cada tarea: «Dirección para probar»

**La dirección del repositorio puede servir otro código que el de la tarea.** Con Valet, `my-app.test` apunta al repositorio principal. El agente trabaja en `.hub/worktrees/<tarea>`, así que probaría código sin sus cambios.

La tarea tiene por eso su propio campo, que manda sobre el del repositorio. Caso real ya comprobado: el enlace `my-app-task` apunta al worktree de esa tarea, y su dirección es `http://acme.my-app-task.test/login`.

- El campo enseña la carpeta del worktree, con un botón para copiarla.
- Si la tarea no tiene dirección propia, se usa la del repositorio y el informe lleva el aviso «Probado en la dirección del repositorio: puede no incluir los cambios de esta tarea».
- Nexo no intenta deducir qué carpeta sirve una dirección.

### 3.3 En el flujo

Los pasos `tester` y `custom` tienen una casilla «Usar navegador» (`browser: true` en el YAML).

## 4. Qué ocurre al ejecutar el paso

1. **Comprobación previa.** La dirección debe ser `http` o `https` y no llevar usuario ni contraseña dentro (Ajustes y la tarea no la guardan así). Nexo pide la dirección con un límite de 10 s. Si no hay dirección o no responde, el flujo queda en pausa con el motivo. Cualquier respuesta HTTP por debajo de 500 vale, incluidas las redirecciones. No se verifica el certificado, porque Node no conoce el de Valet; el navegador sí lo verifica.
2. **Nexo abre la ventana** del navegador en esa dirección. Si ya estaba abierta para esta tarea en el mismo origen, la reutiliza y la trae al frente; si la dirección cambió de origen (por ejemplo, de puerto), la sustituye por una nueva.
3. **El flujo se pausa en «Esperando tu inicio de sesión»** y sale un aviso. La tarjeta muestra la dirección, las indicaciones y los botones **Ya está listo, empezar**, **Abrir la ventana otra vez** y **Cancelar**. No hay ningún agente en marcha, así que esperar no gasta tokens, y no hay límite de tiempo.
4. **La persona inicia sesión** y pulsa «Ya está listo, empezar». Si la aplicación no pide login, solo confirma.
5. **Entonces se lanza el agente**, conectado a esa ventana. Recibe la dirección y la descripción de la tarea. Antes de nada recarga la página que la persona dejó abierta, para ver los últimos cambios; no vuelve a la dirección configurada si es la del login. Se le pide comprobar cada criterio de aceptación, no cambiar código, no iniciar ni cerrar sesión y no escribir contraseñas.
6. **El agente entrega un informe** con la herramienta `write_browser_report`.

**Si la sesión caduca a mitad**, el agente no intenta entrar: marca lo que falta como `blocked`. El flujo vuelve al punto 3 y repite el paso cuando la persona confirma, con el mismo modelo si aún tiene cuota.

**Si la persona cierra la ventana** mientras espera, la tarjeta ofrece abrirla otra vez. Si la cierra con el agente trabajando, el paso acaba como `blocked`.

**La ventana se cierra** cuando el flujo termina o se cancela, al marcar la tarea como hecha durante la espera (el flujo sigue esperando y puede abrirla otra vez) y al salir de Nexo. Al cerrarla se borra su perfil temporal, con la sesión. Entre repeticiones sigue abierta, así que normalmente basta con confirmar.

### 4.1 Informe

`write_browser_report { summary, checks: [{ criterion, result, note?, screenshot? }] }`, con `result` igual a `pass`, `fail` o `blocked`. Máximo 30 comprobaciones.

| Resultado | Efecto en el flujo |
|---|---|
| Todo `pass` | El paso termina bien |
| Algún `fail` | El paso falla y se aplica su `onFail` |
| Algún `blocked` y ningún `fail` | El flujo se pausa y vuelve a esperar a la persona (por ejemplo, la sesión caducó) |
| No hay informe, o está vacío | Se trata como `blocked`: nunca se da por probado |

`blocked` no pasa por `onFail`: mandar al implementador a arreglar una sesión caducada solo gasta cuota.

### 4.2 Lo que ve la persona

El cajón de la tarea muestra una sección «Pruebas en el navegador»: dirección probada, aviso si es la del repositorio, resumen y lista de comprobaciones con su resultado y su captura. Al pulsar una captura se ve grande.

## 5. Diseño técnico

### 5.1 Navegador

- `@playwright/mcp`, con **versión fija**, como dependencia de `@hub/core`. `scripts/package-core.mjs` lo incluye en la app (ADR-0013).
- Usa Google Chrome si está instalado. Si no, el Chromium de Playwright. Si el repositorio usa pruebas en el navegador y no hay ninguno, Doctor avisa y ofrece descargar Chromium; nunca se descarga sin pedirlo, y se hace con `--no-remove` para no borrar los navegadores de otros proyectos.
- **El core abre el navegador**, no el servidor MCP: así la ventana existe antes que el agente y sobrevive entre repeticiones. Usa un perfil temporal propio por tarea (permisos `700`, fuera del repositorio), sin tocar el perfil ni las sesiones de la persona.
- El agente se conecta con `--cdp-endpoint` a un puerto aleatorio de `127.0.0.1`, con `--snapshot-mode none`: la página solo llega con `browser_snapshot`, porque un agente puede no tener permiso para leer un archivo fuera de su worktree. Ese puerto se cierra con la ventana.
- `writeMcpConfig` añade el servidor `browser` solo si el paso lo pide **y la persona ha confirmado**. La configuración se escribe en `.hub/runs/<run>/`, y las capturas en `.hub/runs/<run>/browser/`.
- Un módulo nuevo del core, `browser-session.ts`, abre, reutiliza, vigila y cierra la ventana de cada tarea. El motor de flujos solo conoce sus estados: esperando, confirmada y cerrada.

### 5.2 Sitios permitidos

Chromium arranca con `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE <host>…`, con el host de la dirección y los «otros sitios permitidos». Va con `--no-proxy-server`, porque un proxy resuelve los nombres por su cuenta: una aplicación accesible solo por proxy no se puede probar. Así el límite lo pone el navegador, no las instrucciones al agente. No se usa `--allowed-origins`: su propia ayuda dice que no es un límite de seguridad.

Consecuencia: si la página usa un CDN o un servidor de Vite en otro host, hay que añadirlo. Lo mismo ocurre si el login pasa por Google o Microsoft. La tarjeta de espera lo recuerda, porque la persona lo notaría al intentar entrar.

### 5.3 Permisos

- Herramientas permitidas: navegar, volver, instantánea, clic, escribir, rellenar formularios, seleccionar, teclas, pasar el cursor, esperar, diálogos, pestañas, tamaño, consola, lista de peticiones y captura.
- Denegadas: `browser_run_code_unsafe`, `browser_evaluate`, `browser_file_upload`, `browser_drop`, `browser_close` y `browser_network_request`. Esta última muestra las cabeceras de una petición, que pueden llevar el token de la sesión.
- **Claude:** cada herramienta permitida va en `--allowedTools`. **Antigravity y OpenCode:** `decidePermission` y `decideOpencode` aceptan esa misma lista. La lista vive en un solo sitio de `@hub/adapters`.
- Sin `browser: true`, el servidor no existe y las herramientas se niegan.

### 5.4 Espera de la confirmación

- Estado nuevo del flujo: `status = 'paused'` con `note = 'browser_login'`, igual que los puntos de control de la Fase 26. Se presenta como `waiting_approval`.
- `workflow.browserReady { workflowRunId }` es la **única** forma de lanzar el paso. `workflow.resume` y `workflow.approve` se rechazan en este estado, y Lumi no puede confirmarlo.
- La confirmación vale para un solo lanzamiento y no se guarda. Si Nexo se reinicia, la ventana se ha cerrado y hay que entrar y confirmar de nuevo.
- Los cambios de proveedor y el modelo de respaldo relanzan el paso, así que también vuelven a esperar la confirmación.

### 5.5 Datos y protocolo

- **DB, migración nueva:** `tasks.test_url TEXT`, `workflow_runs.browser_launch` y `browser_wait` (la espera) y la tabla `browser_reports (run_id, url, from_repo, summary, checks, at)`.
- **Ajustes por repositorio:** dirección, indicaciones y otros sitios, en el mismo sitio que `test_command` (ADR-0022).
- **Flujos:** `StepSchema.browser: z.boolean().optional()`, válido solo en `tester` y `custom`. `flowToYaml` lo escribe solo si es `true`.
- **Comandos:** `task.update.testUrl`, `browser.shot` (pide una captura), `workflow.browserReady { workflowRunId }` y `workflow.browserOpen { workflowRunId }`, que abre la ventana otra vez.
- **Context Hub:** `write_browser_report`, activa solo en estos pasos (`HUB_BROWSER_DIR`, la carpeta de capturas), con el mismo patrón que `write_review_draft`. Rechaza capturas fuera de la carpeta del run.
- **Capturas:** la interfaz las pide al core por run y nombre de archivo, por la conexión existente (ADR-0012). Solo se sirven las que nombra el informe.

## 6. Comprobado antes de escribir este documento

Con `@playwright/mcp` 0.0.88 y Google Chrome en la máquina de desarrollo:

- Abre `https://acme.my-app.test/login` y ve los campos Email y Password. Acepta el certificado de Valet sin desactivar la seguridad HTTPS. No se intentó iniciar sesión.
- Con la regla de hosts, `https://example.com` y `http://1.1.1.1` quedan bloqueados.
- En una página local de prueba, un navegador abierto aparte tenía ya la sesión iniciada. El agente se conectó, vio la página de dentro y, al terminar, la ventana siguió abierta. Un segundo agente también pudo usarla. La prueba fue sin ventana visible.
- `http://acme.my-app-task.test/login` responde 200 y el enlace apunta al worktree de esa tarea.
- Las capturas sin nombre explícito van a la carpeta indicada. Con nombre van a la carpeta de trabajo del servidor del navegador: Nexo lo arranca en la carpeta del run, así que nunca caen en el worktree.

**Comprobado después, durante la implementación:** Claude, Gemini (`agy`) y OpenCode usan el navegador contra una página local, con la carpeta de capturas fuera de su directorio de trabajo, como en la app. El paquete del core carga y encuentra `@playwright/mcp` y Playwright.

**Sin comprobar:** la prueba completa con una persona (ventana visible, login real, cerrar la ventana y cerrar Nexo) y la app compilada de principio a fin.

## 7. Riesgos

- **La prueba toca datos reales de la base local.** El agente crea y edita registros. Ajustes lo advierte y recomienda un usuario y un tenant de prueba. Una aplicación local también puede hablar con servicios externos (en Esa aplicación, NetSuite) desde su propio servidor: la regla de hosts solo limita al navegador.
- **El agente actúa con la sesión de la persona**, con todos sus permisos. No ve la contraseña, pero puede hacer lo que haga ese usuario: conviene una cuenta de prueba.
- **«No iniciar sesión» es una instrucción al agente**, no un bloqueo técnico. Lo que sí está garantizado es que Nexo no le da ninguna credencial.
- **El puerto de control del navegador** lo podría usar otro programa de la misma máquina mientras la ventana está abierta. Es local, aleatorio y temporal.
- **Un flujo automático se queda esperando** si no hay nadie. Es intencionado.

- **Texto malicioso en la página.** El agente lee lo que ve. Lo limitan los sitios permitidos, la lista de herramientas y los permisos de comandos que ya existen.
- **Dos tareas en la misma base de datos** pueden estorbarse. Esta entrega no lo evita.

## 8. Pruebas

- **Esquema:** `browser` se acepta en `tester` y `custom`, se rechaza en el resto y sobrevive al viaje YAML ↔ borrador.
- **Core:** la dirección de la tarea manda sobre la del repositorio; si no responde, pausa sin lanzar el agente; cada fila de la tabla de 4.1; `mcp.json` solo lleva `browser` cuando toca.
- **Confirmación:** ningún agente arranca sin `workflow.browserReady`, tampoco en flujos automáticos, repeticiones, cambios de proveedor, modelo de respaldo o tras reiniciar; `resume` y `approve` se rechazan; una confirmación no sirve para dos lanzamientos.
- **Ventana:** se reutiliza entre repeticiones; se cierra y se borra el perfil al terminar o cancelar; cerrarla a mano no rompe el flujo.

- **Adaptadores:** cada uno permite la lista y niega el resto, con y sin `browser`.
- **Context Hub:** valida el informe y rechaza rutas de captura fuera del run.
- **Navegador real** (se salta si no hay Chrome): página local con sesión ya iniciada, el agente la ve y un host externo queda bloqueado.
- **Escritorio:** la sección del cajón con los tres resultados y el aviso de dirección del repositorio; la tarjeta de espera con las indicaciones y sus tres botones.
- **Presupuestos:** los de `docs/PERFORMANCE.md`. El CSS está en 89,81 kB de 90, así que la interfaz reutiliza clases existentes.

## 9. Después

1. Nexo prepara, arranca y cierra la aplicación de cada worktree con los comandos que dé la persona.
2. El agente convierte lo probado en tests de Playwright del repositorio (Esa aplicación ya tiene `test:e2e`).
