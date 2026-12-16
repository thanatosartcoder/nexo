# ADR-0014 · Adaptador OpenCode

## Contexto
La spec (§5.3) prevé OpenCode como respaldo por API key y sugiere `opencode serve` (HTTP). OpenCode 1.18 también trae `opencode acp`, el mismo protocolo que ya usamos con Antigravity. El usuario tiene sesión en MiniMax y acceso a OpenCode Zen (modelos gratis) y Go.

## Decisión
- **ACP en lugar de HTTP:** se usa `opencode acp`. El loop de Antigravity pasa a `acp/agent.ts` (`AcpAgentAdapter`) y ambos adaptadores son subclases. Cambian el binario, el id del modelo, la política de permisos y lo que pasa después de cada ejecución.
- **Permisos:** OpenCode no pide permiso por defecto. Hub IA lo lanza con todo en «ask» y aplica su política: comandos seguros (ADR-0008), archivos dentro del worktree y solo el Context Hub como MCP. Detalle en `adapters/src/opencode/NOTES.md`.
- **Qué modelos aparecen:** OpenCode alcanza decenas de modelos, casi todos de pago por API. Ninguno aparece hasta que el usuario lo marca en Ajustes (`opencodeModels`). Los elegidos se pueden asignar a tareas, flujos y la Arena.
- **Router:** el router automático no usa OpenCode. La tabla de niveles sigue siendo Claude/Gemini, para no gastar dinero por API sin que el usuario lo decida.
- **Costo:** se toma el que informa OpenCode (`usage_update.cost`).
- **Credenciales:** las guarda OpenCode (`opencode providers login`); Hub IA no las lee.

## Consecuencias
- Cualquier proveedor que OpenCode soporte queda disponible sin código nuevo.
- Los modelos gratis de Zen pueden usar el código para entrenar: Ajustes lo advierte.
