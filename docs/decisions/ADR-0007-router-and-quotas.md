# ADR-0007 · Router, proyección de cuota y cambio de proveedor

**Estado:** aceptada (2026-12-14)

## Router (`@hub/router`, lógica pura y testeada)
- **Clasificación (§7.1):** primero heurísticas instantáneas (palabras clave sin tildes, módulos críticos configurables, archivos y módulos mencionados, tamaño). Después, en segundo plano, un modelo barato afina el nivel: Claude Haiku (`claude -p --json-schema` devuelve `structured_output` limpio) y, si no, Gemini Hydrogen (`agy -p --json-schema` mezcla texto, así que se extrae el último JSON). Si ambos fallan, quedan las heurísticas. El uso de la clasificación se suma a la tarea.
- **Candidatos (§7.3):** la fila del nivel + el modelo por defecto (Neon) + el respaldo de Claude por defecto (Sonnet).
- **Puntaje:** calidad para el nivel (penaliza más quedarse corto que pasarse) + 0,15 al modelo por defecto − penalización de cuota (crece desde el 50 % de 5 h y el 60 % de 7 d) − agotarse antes del reinicio − costo equivalente × 0,05.
- **Descartes:** sesión ≥ umbral (95 %), semana al 100 % o proyección en la que la tarea no cabe. La asignación manual siempre gana.

## Proyección (§8.4)
- Se guarda cada lectura de cuota de cuenta en `quota_samples` (una semana de historia).
- Tasa = pendiente de la última hora (con al menos 5 min de datos; si hubo un reinicio, se mide desde él) × factor de esfuerzo (bajo 0,6 · medio 1 · alto 1,5).
- El % que gastará la tarea sale de Δ% / Δtokens de la última hora × tokens estimados.

## Cambio de proveedor (§7.4)
- Se dispara cuando la sesión de 5 h llega al umbral durante una ejecución, o cuando una ejecución termina con `quotaExhausted`.
- Muestra `switch.proposed` con 6 s. Al confirmar, o si nadie responde: «Pasar la posta» al mejor candidato de otro proveedor, en el mismo worktree.
- **Deshacer** devuelve la tarea al modelo original. «Quedarme» no vuelve a preguntar en esa ejecución.
- Con «avisar antes de cambiar» desactivado, el cambio es inmediato.

## Uso adicional (overage), verificado el 2026-12-14
Con la sesión al 100 %, Claude Code sigue trabajando si la cuenta tiene uso adicional activo (`isUsingOverage: true`, `status: rejected`), que **se cobra aparte**. El parser lo marca como `overage`, sin tratar la ejecución como fallida. El orquestador avisa una vez por ventana y deja de asignar trabajo a ese proveedor hasta el reinicio.

## Robustez descubierta en la prueba en vivo
- El modelo de embeddings (~120 MB) se descargaba en cada repo y `passBaton` esperaba esa descarga sin límite. Ahora:
  - hay una caché única en `~/.hub-ia/models` (`HUB_MODELS_DIR`);
  - cada embedding tiene un tope de 4 s: si no llega, la memoria indexa y busca por palabras y completa los vectores después (`Memory.backfill`).
- Los errores del trabajo en segundo plano ya no se pierden: se emiten como `error`.
- Si relanzar falla, la tarea vuelve a «Por hacer».

## Pendiente
- Fila de nivel 3 de Gemini: «Gemini 4 Argon» no existe en Antigravity; se usa Neon hasta que el usuario decida.
- Los límites estimados para CLIs que no informan su cuota (§8.3) no hacen falta por ahora: Claude y Antigravity informan la suya.
