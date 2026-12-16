# Plan 2 · Fases 5–9

Ideas elegidas por el usuario el 2026-12-14. Ciudad y gamificación (ideas 20–22) quedan para después de estas fases. Cada fase se cierra con tests verdes, un ADR y su commit.

## Fase 5 — Ahorro de cuota y dinero ✅ (ADR-0017, ADR-0018)
1. **Presupuesto por proveedor**: un tope del % semanal que pueden gastar los flujos automáticos y los disparadores. El router lo respeta. Las tareas manuales avisan, pero no se bloquean.
2. **Cola por cuota**: si el modelo elegido no tiene cuota y se reinicia pronto, se ofrece «esperar al reinicio» en vez de usar el respaldo. La tarea arranca sola cuando vuelve la cuota.
3. **Reutilizar trabajo previo**: al crear una tarea, se busca en el Context Hub una tarea o traspaso parecido y se muestra como sugerencia antes de gastar tokens.
4. **Informe semanal**: tokens por proveedor, lo que habría costado por API, el modelo más eficiente por rol y lo gastado de más (reintentos y pasos fallidos).
5. **Costo y calidad por rol**: con los resultados de flujos, Arena y fusiones, sugerir «para Tester, Hydrogen rinde igual que Sonnet a 1/5 del costo».

✅ Las cinco funcionan con el CLI simulado. El informe y las sugerencias se ven con los datos reales del repo de prueba.

## Fase 6 — Flujos y agentes ✅ (ADR-0019)
1. **Elegir el modelo** al añadir un paso en vivo (con límite de 12 pasos).
2. **Paso de aprobación humana**: el flujo se detiene, avisa y sigue cuando apruebas.
3. **Condiciones y reintento**: «si el Tester falla, vuelve al Implementer (máximo N veces)».
4. **Pasos en paralelo**: un grupo de pasos que corren a la vez sobre worktrees propios y se fusionan al terminar.
5. **Exportar e importar flujos** en YAML, desde Flujos.
6. **Disparadores nuevos**: por commit en una rama y por fallo de CI (`gh run list`). El disparador por horario ya existe (`schedule`).

✅ Las seis funcionan con el CLI simulado, tests verdes y ADR-0019.

## Fase 7 — Código y git ✅ (ADR-0020)
1. **Limpiar worktrees** huérfanos y de tareas fusionadas, con confirmación.
2. **Abrir el worktree** en el editor o en una terminal.
3. **Tests del proyecto como semáforo**: un comando configurable que corre tras cada paso y se ve en el canvas.
4. **Agente para conflictos de fusión** cuando la fusión choca con la rama principal.
5. **Revisión de PR como borrador local**: el Reviewer deja un comentario listo para copiar. Nada se publica en GitHub.

✅ Las cinco funcionan con el CLI simulado, tests verdes y ADR-0020.

## Fase 8 — Context Hub ✅ (ADR-0021)
1. **Explorador de memoria**: ver, buscar, editar y borrar decisiones, traspasos y notas.
2. **Importar documentos** existentes (README, ADRs, CLAUDE.md) como contexto inicial.
3. **Memoria por módulo**: al elegir un edificio del mapa se ven sus decisiones y tareas.

✅ Las tres funcionan con búsqueda híbrida y embeddings locales, tests verdes y ADR-0021.

## Fase 9 — Experiencia de uso ✅ (ADR-0022, ADR-0023)
1. **Notificaciones del sistema**: flujo terminado, aprobación pendiente, cuota agotada o recuperada.
2. **Paleta de comandos ⌘K** completa.
3. **Icono en la barra de menús** con cuotas y tareas en curso.
4. **Varios repos a la vez**, con cuotas compartidas. Es la más grande; va al final.

✅ Las cuatro funcionan con tests verdes, ADR-0022 y ADR-0023.

## Después de Fase 9 — Ciudad y gamificación ✅
- **Ideas 20–22 (ciudad viva y exploración) ✅:** mapa de calor por actividad (commits 30 d), buscador rápido de edificios con foco de cámara, coches de arcilla en las calles para rangos Ciudad/Metrópolis, modo ahorro de GPU (`frameloop="demand"` + toggle N8AO) y 6 temas oscuros de gradiente.
- **Entrar dentro de un edificio (drill-down) ✅ ([PLAN-3-DRILLDOWN.md](PLAN-3-DRILLDOWN.md), ADR-0024):** doble clic / botón / `Enter` para explorar edificios grandes como sub-ciudades navegables con breadcrumb, pestaña de Archivos, memoria por sub-módulo y «Organizar `<Módulo>` con IA» guardado en `.hub/city.json` v2.
- **Extras de uso real ✅:** rama base por tarea (worktree, diff y fusión atómica sobre una rama existente sin cambiar `HEAD`), descripción editable en tareas, estado de CLIs instalados y filtro `Flujo ▾` + lista colapsable.
