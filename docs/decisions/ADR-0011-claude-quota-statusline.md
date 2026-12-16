# ADR-0011 · La cuota de Claude llega por la barra de estado

## Contexto
Claude Code solo informa la cuota de la cuenta (ventanas de 5 h y 7 días) dentro de una ejecución (`rate_limit_event`). Hub IA no veía el consumo de las demás sesiones del usuario, y una ventana ya reiniciada seguía mostrando su último valor.

No hay ningún comando documentado para leer el uso sin hacer una petición al modelo. Preguntar cada pocos minutos con una ejecución mínima costaría tokens y, con el uso adicional activado, dinero. Leer la API de uso con el token OAuth del CLI está prohibido por la spec.

## Decisión
- Claude Code le pasa a un comando `statusLine` el JSON de la sesión, que incluye `rate_limits.five_hour` y `rate_limits.seven_day` (`used_percentage`, `resets_at`). Esto está documentado en code.claude.com/docs/en/statusline.
- `scripts/claude-statusline.sh` se instala en `~/.hub/` y se configura como `statusLine` en `~/.claude/settings.json`:
  - guarda esas ventanas en `~/.hub/claude-usage.json` (escritura atómica);
  - muestra «Modelo · 5h N% · 7d N%» en la terminal;
  - no toca credenciales.
- El adaptador de Claude Code lee ese archivo en `readQuota()`. Como es una lectura local (`localQuota`), el núcleo la hace cada minuto y solo registra cambios (por mtime).
- Una ventana cuyo `resets_at` ya pasó se ignora: en la UI se ve «—» hasta tener un dato nuevo.

## Consecuencias
- El dato es el mismo que muestra `/usage` y no cuesta nada.
- Se actualiza solo mientras alguna sesión de Claude Code esté activa: sin sesiones, el consumo tampoco cambia.
- Requiere `jq`. Si el usuario ya tenía una barra de estado, hay que combinarla a mano.
