# Fase 24 · El estado de merge obedece a las reglas del repo

## 1. Problema
La etiqueta «Listo para merge» y el botón Merge solo miran `mergeable` (sin conflictos). Ignoran las reglas de protección de la rama base: checks obligatorios, aprobaciones obligatorias, exigir rama al día. Un PR en borrador o desactualizado con `staging` sale como «Listo para merge» y Merge está activo. Tampoco hay forma de quitar el borrador ni de actualizar la rama.

## 2. Fuente de verdad
`mergeStateStatus` de GitHub (ya lo pide `LIST_FIELDS` y lo guarda `PrSummary.mergeStateStatus`). Es el campo que ya aplica la protección de rama. Valores: `BEHIND`, `BLOCKED`, `CLEAN`, `DIRTY`, `DRAFT`, `HAS_HOOKS`, `UNKNOWN`, `UNSTABLE`.

Función pura compartida `mergeReadiness(pr)` → `{ kind, canMerge, action? }`:

| mergeStateStatus | kind | canMerge | action |
|---|---|---|---|
| (cualquiera) con `isDraft` | `draft` | no | `markReady` |
| `BEHIND` | `behind` | no | `updateBranch` |
| `BLOCKED` | `blocked` (motivo: `reviewDecision === 'REVIEW_REQUIRED'/'CHANGES_REQUESTED'` → revisión; si no, checks obligatorios) | no | — |
| `DIRTY` o `mergeable === 'CONFLICTING'` | `conflicts` | no | (la existente: mandar a un agente) |
| `UNSTABLE` | `unstable` | sí (con aviso) | — |
| `CLEAN`, `HAS_HOOKS` | `ready` | sí | — |
| `UNKNOWN` o ausente | `checking` | no | — |
| PR no abierto | ninguno | no | — |

Si falta `mergeStateStatus` pero `mergeable === 'MERGEABLE'` y no es borrador → `checking` (no se asume listo).

## 3. Core
- Comando `pr.ready { number, undo? }` → `gh pr ready <n>` o `gh pr ready <n> --undo`. Evento de resultado con el mismo patrón que `pr.merge`/`pr.review` (ok + mensaje i18n, o error con código). Después refresca el PR.
- Comando `pr.updateBranch { number, rebase? }` → `gh pr update-branch <n>` (con `--rebase` si se pide). Mismo patrón. Después refresca.
- Args en array, sin shell; `number` entero positivo validado.
- Ninguna de las dos se lanza sola: solo por acción del usuario (no entran en el modo automático).

## 4. Escritorio
- La etiqueta de mergeabilidad del detalle y de la lista usa `mergeReadiness` (es/en): «Listo para merge», «Desactualizado con {base}», «Bloqueado: falta aprobación», «Bloqueado: faltan checks obligatorios», «Borrador», «Conflictos», «Checks no obligatorios fallando», «Comprobando…».
- Botón Merge desactivado cuando `!canMerge`, con `title` explicando el motivo. En `unstable` activo con aviso.
- Botón principal en la cabecera según `action`: «Marcar como listo» (borrador) o «Actualizar rama» (desactualizado). Confirmación con un clic (mismo patrón de confirmación que Merge). Estado ocupado mientras corre; error visible como los de merge/review.
- «Volver a borrador» en el menú Review para PRs abiertos que no son borrador.
- Lumi: en `prOpenSummary`, los estados `behind` («desactualizado con {base}, ¿lo actualizo?») y `draft` con checks en verde («todo en verde, puedes marcarlo como listo») usan estas reglas en vez de decir «listo».
- Sin clases nuevas de Tailwind; CSS ≤ 90 000 B.

## 5. Restricciones
Las de la fase 23 (CSS, JS de arranque, i18n, ZodError 0, selectores estables, sin timers en reposo). `gh` solo con args. No tocar `~/.hub-ia`, `.hub/`, ramas `hub/*`.

## 6. Tests
Tabla completa de `mergeReadiness`; core `pr.ready` (con y sin undo) y `pr.updateBranch` (con y sin rebase) con gh falso, número inválido rechazado; render de etiqueta y botones por estado; Merge desactivado en borrador/behind/blocked; mensajes de Lumi.

## 7. Notas de implementación
- Los conflictos tienen prioridad sobre BEHIND y BLOCKED; un `mergeStateStatus` DRAFT cuenta como borrador aunque `isDraft` sea falso.
- Etiquetas en español con «fusionar», igual que el botón.
- El core vuelve a pedir el detalle del PR vigilado hasta 3 veces cada 3 s mientras el estado es UNKNOWN (GitHub lo calcula en diferido).
- Tras «Marcar como listo» o «Actualizar rama» el botón queda ocupado hasta que el PR cambia, la acción falla o pasan 10 s.
- El globo de Lumi «¿lo actualizo?» no lleva botón propio: abre el PR, donde está «Actualizar rama».
