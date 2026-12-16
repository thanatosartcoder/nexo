# ADR-0012 · Token y origen para el WebSocket del núcleo

## Contexto
El núcleo escucha en `ws://127.0.0.1:4317`. Escuchar solo en loopback no basta:
- Los navegadores permiten que cualquier página abra un WebSocket a `127.0.0.1` sin restricciones de CORS.
- Una web maliciosa abierta en el navegador podía conectarse y lanzar agentes que ejecutan comandos en tus repos.
- También podía leer el estado: tareas, diffs y memoria del proyecto.

## Decisión
- **Token del núcleo:** al arrancar, el núcleo usa `HUB_TOKEN` si existe. Si no, usa `~/.hub-ia/core-token`, que crea la primera vez (32 bytes aleatorios, permisos `0600` en una carpeta `0700`).
- **Conexión:** cada conexión debe llevar `?token=…`, que se compara en tiempo constante.
- **Origen:** solo se aceptan los orígenes de la app: `tauri://localhost`, `http(s)://tauri.localhost` y `http://localhost:1420`/`127.0.0.1:1420` en desarrollo. Una conexión sin `Origin` (un programa local) solo necesita el token.
- **Cómo obtiene la UI el token:**
  - En la app: el comando Tauri `core_token` lee el archivo.
  - En el navegador (desarrollo): el servidor de Vite lo sirve en `/__hub/token`, solo a peticiones `Sec-Fetch-Site: same-origin`.

## Consecuencias
- Otras webs y otros usuarios del equipo ya no pueden manejar el núcleo.
- Un proceso tuyo con acceso a tu carpeta personal sí puede leer el token. Es el mismo nivel de confianza que ya tienen tus CLIs.
- `fake-core` (solo datos simulados) sigue sin token.
