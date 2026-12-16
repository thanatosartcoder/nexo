# Hub IA

App de escritorio que unifica las suscripciones de IA, con un contexto compartido, un router por cuota y una ciudad del código.
Plan: `docs/PLAN.md` · Decisiones: `docs/decisions/` · Referencias visuales: `referencia-ui/`.

## Requisitos
Node 22+, pnpm 11, Rust (stable).

## Comandos
```bash
pnpm install
pnpm app                                  # app de escritorio: lanza ella misma el orquestador
pnpm --filter @hub/desktop dev            # solo la UI en el navegador: http://localhost:1420
pnpm core --repo /ruta/a/tu/repo          # orquestador a mano en :4317 (para el navegador o depurar)
pnpm fake-core                            # orquestador simulado por WebSocket en :4317 (opcional)
pnpm test && pnpm typecheck
```
**App de escritorio:** la primera vez pide la carpeta del proyecto (se guarda en `~/.hub-ia/config.json`). Desde ahí, al abrir la app arranca el orquestador sobre esa carpeta y lo detiene al salir. Si la app muere de golpe, el orquestador se cierra solo en unos 2 s. Para cambiar de proyecto, pulsa su nombre en la barra superior. El registro queda en `~/.hub-ia/logs/core.log`. Si ya hay un orquestador en :4317 (por ejemplo `pnpm core`), la app usa ese.

**Navegador:** si no hay ningún orquestador corriendo, la UI usa uno simulado dentro del proceso (aparece la etiqueta **Simulado**).
Con `pnpm core` corriendo: escribe una tarea en la barra superior, ábrela (**Ver detalle**), pulsa **Iniciar** y usa **Pasar la posta**. Cada tarea trabaja en `.hub/worktrees/<tarea>` (rama `hub/<tarea>`). En modo dev, el botón **Simular: Claude al 95%** del Mapa dispara el aviso de cambio de suscripción.

## Estado
- [x] Fase 0: sistema de diseño, shell, Mapa (ciudad de arcilla) y Kanban con datos simulados, más el aviso de cambio con Deshacer
- [x] Fase 1 (aceptación verificada con CLIs reales: Claude → Gemini):
  - [x] Adaptador de Claude Code
  - [x] Context Hub MCP (6 herramientas, búsqueda híbrida, sincronización de CONTEXT.md)
  - [x] Orquestador, worktrees, Pasar la posta, `usage_events`, cuota real
  - [x] Panel de detalle con terminal
  - [x] Adaptador de Antigravity CLI (`agy acp`), que reemplaza a Gemini CLI en planes individuales
  - [x] La app de escritorio lanza y supervisa el orquestador (elige carpeta, reinicia, cierra con la app)
- [x] Fase 2 (aceptación verificada en vivo: simular 95 % → aviso → cambio solo a los 6 s → Claude continúa con el contexto → Deshacer):
  - [x] Router: heurísticas + clasificador barato, tabla editable en Ajustes, selección según la cuota
  - [x] Proyección de cuota con mensajes por esfuerzo, popover y pantalla de Cuotas
  - [x] Cambio de proveedor con aviso de 6 s, Quedarme y Deshacer; aviso de uso adicional (overage)
  - [x] Icono en la barra de menú / bandeja con la vista de cuotas
  - [x] Kanban con arrastrar y soltar
- [x] Fase 3 (aceptación verificada en vivo: «Feature completa» de punta a punta en un repo de prueba, cada nodo avanzando en el canvas, diff y merge):
  - [x] Flujos en `.hub/flujos/*.yaml` con validación zod (errores con línea), watcher y las 4 plantillas
  - [x] Ejecución paso a paso con traspaso, respaldo por paso, presupuestos (80 % aviso, 100 % pausa o respaldo), pausar/reanudar/cancelar
  - [x] Disparadores manual, por nivel y programado (cron); PR y Arena quedan para después
  - [x] Editor de flujos (pasos, YAML, disparadores, presupuesto, opciones) y generación por descripción
  - [x] Canvas de agentes con React Flow: paleta, nodos, Context Hub, línea de tiempo de tokens e inspector; vista en vivo
  - [x] Diff del worktree, fusionar (`--no-ff`) o descartar
  - [x] Comandos seguros para los agentes (lista editable en Ajustes, ADR-0008)
- [x] Fase 4 (aceptación verificada en vivo: un flujo real en `src/usuarios` sumó un piso, «+120 XP» y el logro «Primer piso» con su estatua):
  - [x] `@hub/city`: módulos, LOC, churn, grafo de imports, layout por fuerzas en cuadrícula, posiciones estables en `city_buildings`
  - [x] La ciudad se recalcula al cambiar archivos o de rama; calles = imports; «Reorganizar la ciudad»
  - [x] `@hub/gamification`: XP solo por eficiencia (nunca por tokens), niveles, rangos, rachas, 8 logros, objetivos semanales, cosméticos
  - [x] Pantalla de Logros; estatua, fuente, parque, mirador, dron, horizonte, corona, modo nocturno y casco dorado en el mapa
  - [x] Arena: 2–3 modelos en paralelo en worktrees propios, comparación lado a lado y elección de ganadora; también como paso de un flujo

### Compilar la app
`pnpm --filter @hub/desktop tauri build` compila la interfaz, empaqueta el núcleo (`scripts/package-core.mjs`, ADR-0013) y genera `Hub IA.app`. Necesita Node 22.13 o más reciente en la máquina donde se ejecute. El núcleo exige un token para conectarse (ADR-0012).

### Cuota real de Claude (opcional, recomendado)
Hub IA lee el uso de tu cuenta desde la barra de estado de Claude Code, sin gastar tokens (ADR-0011). Necesita `jq`:

```sh
mkdir -p ~/.hub && cp scripts/claude-statusline.sh ~/.hub/ && chmod +x ~/.hub/claude-statusline.sh
```

Después añade esto a `~/.claude/settings.json`:

```json
"statusLine": { "type": "command", "command": "~/.hub/claude-statusline.sh" }
```
