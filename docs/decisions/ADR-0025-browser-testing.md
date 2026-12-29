# ADR-0025 · Pruebas en el navegador

- **Estado:** Aceptado
- **Fecha:** 2026-12-29
- **Contexto:** [diseño de la Fase 27](../superpowers/specs/2026-12-29-browser-testing-design.md)

## Contexto

El paso Tester solo podía ejecutar comandos: no podía abrir la aplicación y comprobar en pantalla lo que pide la tarea. Arrancar una aplicación cualquiera y darle al agente las credenciales son dos cosas que Nexo no puede hacer bien ni con seguridad.

## Decisión

1. **La persona arranca la aplicación, inicia sesión y confirma siempre.** Es la única forma de lanzar un paso con navegador (`workflow.browserReady`), también en flujos automáticos, repeticiones, cambios de proveedor y tras reiniciar. Nexo no pide, guarda ni transmite credenciales, y rechaza direcciones que lleven usuario o contraseña dentro.
2. **La ventana la abre el core**, no el servidor MCP: existe antes que el agente, sobrevive entre repeticiones y usa un perfil temporal propio que se borra al cerrarla. El agente se conecta a ella con `@playwright/mcp` en versión fija, que viaja con la app (ADR-0013).
3. **El límite de sitios lo pone el navegador** (`--host-resolver-rules`), sin proxy, porque un proxy resuelve los nombres por su cuenta y se saltaría la regla.
4. **Lista cerrada de herramientas** en `@hub/adapters`: sin ejecutar código en la página, subir archivos ni leer las cabeceras de una petición. `browser_close` tampoco está, pero no impide cerrar la ventana: `browser_tabs` puede cerrar pestañas. Si ocurre, la persona la abre otra vez.
5. **`blocked` no pasa por `onFail` ni por el modelo de respaldo.** El flujo vuelve a esperar a la persona y conserva el mismo modelo, si aún tiene cuota. Sin informe, nada se da por probado.

## Consecuencias

- Un flujo automático con estos pasos espera a que haya alguien.
- El agente actúa con la sesión de la persona y puede cambiar datos reales: conviene una cuenta de prueba.
- El puerto de control del navegador es local, aleatorio y temporal, pero otro programa de la máquina podría usarlo mientras la ventana está abierta.
- La aplicación no se arranca sola, y la dirección debe servir el código de la tarea (por ejemplo, un enlace de Valet por worktree).
- Las aplicaciones que solo se alcanzan a través de un proxy no se pueden probar.
- La app empaquetada crece unos 17 MB (`@playwright/mcp`, `playwright` y `playwright-core`). Los navegadores no se incluyen.
