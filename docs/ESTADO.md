[English](STATUS.md) · Español

# Estado del proyecto

Lista de fases de Nexo (antes «Hub IA») y lo que se verificó al cerrar cada una. El detalle de cada fase está en los planes de [`docs/`](.) y en las decisiones de [`docs/decisions/`](decisions/).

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
- [x] Fase 5 · Ahorro de cuota y dinero: presupuesto por proveedor, cola por cuota, reutilizar trabajo previo, informe semanal y costo/calidad por rol ([PLAN-2](PLAN-2.md), ADR-0017, ADR-0018)
- [x] Fase 6 · Flujos y agentes: modelo por paso en vivo, aprobación humana, condiciones y reintento, pasos en paralelo, exportar/importar, disparadores por commit y por fallo de CI ([PLAN-2](PLAN-2.md), ADR-0019)
- [x] Fase 7 · Código y git: limpiar worktrees, abrir el worktree, tests como semáforo, agente para conflictos, revisión de PR como borrador local ([PLAN-2](PLAN-2.md), ADR-0020)
- [x] Fase 8 · Context Hub: explorador de memoria, importar documentos, memoria por módulo ([PLAN-2](PLAN-2.md), ADR-0021)
- [x] Fase 9 · Experiencia de uso: notificaciones, paleta ⌘K, icono en la barra de menús, varios repos a la vez ([PLAN-2](PLAN-2.md), ADR-0022, ADR-0023)
- [x] Ciudad viva y exploración: mapa de calor, buscador de edificios, coches, modo ahorro de GPU, 6 temas y entrar dentro de un edificio ([PLAN-3-DRILLDOWN](PLAN-3-DRILLDOWN.md), ADR-0024)
- [x] Fase 10 · Ciudad inteligente: desglose de lenguajes, Rayos X de impacto, capas del mapa, minimapa y «Seguir agente» ([PLAN-4](PLAN-4.md))
- [x] Fase 11 · Control real de agentes: aprobación de comandos en vivo, checklists en tareas, flujo desde `CLAUDE.md`, importar tickets de Jira / GitHub Issues / Linear ([PLAN-4](PLAN-4.md))
- [x] Fase 12 · IDE ligero: diff split/unified con comentarios al agente y terminal por worktree ([PLAN-4](PLAN-4.md))
- [x] Fase 13 · Analítica de cuotas y perfiles de workspace ([PLAN-4](PLAN-4.md))
- [x] Fase 14 · Escritorio nativo: captura rápida global, notificaciones accionables y sonidos, onboarding y Doctor ([PLAN-4](PLAN-4.md))
- [x] Fase 15 · Panel de PRs y CI de GitHub a través de `gh` ([diseño](superpowers/specs/2026-12-15-github-prs-ci-panel-design.md))
- [x] Fase 16 · Librería de prompts y reglas reutilizables ([diseño](superpowers/specs/2026-12-17-prompts-and-rules-library-design.md))
- [x] Fase 17 · Grafo de código por edificio: archivos clave para los agentes y herramientas MCP `key_files`, `find_files`, `related_files` ([diseño](superpowers/specs/2026-12-17-code-graph-design.md))
- [x] Fase 17b · Plano del edificio: vistas Constelación y Planta ([diseño](superpowers/specs/2026-12-17-building-plan-design.md))
- [x] Fase 18 · Interfaz en inglés: toda la interfaz, la bandeja y el menú, y todos los mensajes del core en español e inglés; sigue el idioma del sistema y se cambia en Ajustes → Idioma. Las plantillas de flujo siguen el idioma de la interfaz, el texto para los agentes va en inglés y un `check:i18n` estricto impide textos sin traducir ([diseño](superpowers/specs/2026-12-18-i18n-english-design.md))
- [x] Fase 19 · Prioridad de modelos e IA local: cadenas de prioridad ordenadas por nivel (1–5 modelos, orden estricto, restaurar valores por defecto, vista previa en vivo «usaría ahora»), proveedor local compatible con OpenAI (Ollama, LM Studio) como agente de OpenCode y para el trabajo interno, prueba de conexión con estimaciones según el equipo y modelos recomendados, modelos de Gemini dinámicos desde `agy models` y nuevas comprobaciones de Doctor ([diseño](superpowers/specs/2026-12-26-model-priority-and-local-ai-design.md))
- [x] Fase 20 · Ajustes por secciones y Lumi: Ajustes dividido en 7 secciones con barra lateral vertical; Lumi, la mascota pulpo, flotando en una esquina (arrastrable a cualquier esquina, minimizable, se aparta sola en la pantalla de PRs), con globos de notificación, panel de estado, lista de «Primeros pasos» con celebraciones, poses en las pantallas vacías y presencia 3D en la ciudad; Bienvenida 2.0 en el primer arranque (6 pasos animados: saludo, historias de las funciones, órbita de IAs con presets de prioridad, mini ciudad del proyecto, configuración rápida con selector de tema e idioma en vivo, primer paso con ideas para empezar); primera exploración de un repositorio con sugerencias (StarterCard); textos de la bienvenida y de la lista en espacios de nombres i18n de carga diferida; la pantalla de PRs ya no se desborda de la ventana con muchos checks de CI ([diseño](superpowers/specs/2026-12-27-settings-sections-and-lumi-design.md)). Verificado: 355 tests de desktop, 14/14 tareas de turbo. Presupuestos: CSS 89301 B (límite duro 90 kB); index eager + chunk de Lumi 167976 B frente a un tope de 168000 B, subido durante la fase de 164.2 kB a 168 kB por decisión (límite duro 450 kB). Para reabrir la bienvenida: `localStorage.removeItem('nexo:onboarding-seen')` en un repo sin tareas.
  - Diferido o aparcado: pulido del arte de Lumi (brazos en éxito, pose dormida, posado de tentáculos), apuntar los tentáculos durante el traspaso 3D, la revelación de la bienvenida que se dispara sin verse por el camino «Conectar una IA», el temporizador de historias que reinicia completo al reanudar, que un cambio confirmado por el usuario también muestre globo, globos no alcanzables por teclado y una lista de menores (lista completa en las notas de implementación del diseño, §11).
- [x] Fase 21 · Nudo de la marca y barrido de tema: una sola marca, el nudo (icono de la app sobre bronce, bandeja y logo dentro de la app, con acento según el tema); la bienvenida abre con el nudo dibujándose, una chispa que se convierte en Lumi, la chispa viajando por los pasos y un pulso final en el logo (también suena con la mascota apagada); colores de texto por tema; terminales, canvas de agentes y los edificios, techos, calles, minimapa y brillos de la ciudad siguen el tema; los grupos de la barra de herramientas se parten en vez de solaparse; las etiquetas de la ciudad nunca se apilan; el panel de Lumi siempre cabe en la ventana; la Ciudad 3D ahora carga diferida ([diseño](superpowers/specs/2026-12-27-brand-knot-design.md)). Verificado: 393 tests de desktop, 14/14 tareas de turbo. Presupuestos: CSS 89788 B frente a un tope de 90000 B, con muy poco margen; index eager + chunk de Lumi 138990 B frente a un tope de 168500 B (fijado por decisión para esta fase), por debajo porque la Ciudad ya no es eager a través de MapScreen (límite duro 450 kB).
  - Diferido o aparcado: el test del Logo no comprueba las variables CSS por tema; el helper `make` de `welcomeLogic.test.ts` sigue con `as never`; la ref `started` de MiniCity se fija con datos vacíos o bajo StrictMode; el pase de etiquetas asigna una clausura, un sort y un Set por fotograma (unas 50 etiquetas, solo en fotogramas renderizados); las calles del tema espresso quedan algo más claras que antes.

## Pendiente

- Empaquetado probado en Linux y soporte de Windows (ver [EMPAQUETAR.md](EMPAQUETAR.md)).
- «Modo piloto nocturno» y presupuesto por tarea (backlog de [PLAN-4](PLAN-4.md)).
