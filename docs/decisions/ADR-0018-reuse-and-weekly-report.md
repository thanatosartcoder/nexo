# ADR-0018 · Reutilizar trabajo e informe semanal

## Contexto
Plan 2, Fase 5.3–5.5. Hub IA ya registra cada ejecución, su rol, su modelo, sus tokens y su costo equivalente, además de los traspasos. Faltaba usar esos datos para gastar menos.

## Decisión
- **Trabajo parecido (5.3):** al abrir una tarea que no se ha ejecutado, se buscan hasta 3 tareas previas que no estén pendientes. Cuentan como parecidas si cumplen una de dos condiciones:
  - comparten al menos el 60 % de las palabras de contenido del título y la descripción;
  - su traspaso está cerca en significado (distancia de embeddings ≤ 0,8).

  Todo es local: no se llama a ningún modelo. «Partir de aquí» arranca la ejecución con el traspaso de esa tarea en el prompt, y le indica si su código ya está fusionado o no.
- **Informe semanal (5.4):** se calcula con SQL sobre `usage_events`, `runs` y `tasks`. Incluye:
  - tokens, ejecuciones y costo equivalente por proveedor, frente a la semana anterior;
  - tareas fusionadas y tokens por tarea;
  - desperdicio: tokens de ejecuciones fallidas o detenidas.
- **Modelos por rol (5.5):** en 30 días, por cada par rol y modelo, se muestran el % de pasos terminados (terminados / (terminados + fallidos)), los tokens y el USD por paso terminado. Las propuestas de Arena quedan fuera.
  - Hay sugerencia cuando, en un mismo rol, un modelo cuesta ≤ 60 % del más usado y termina casi igual (≤ 10 puntos menos). Ambos necesitan al menos 2 pasos.
  - Hay aviso si el desperdicio supera el 15 % de la semana.
- Nada cambia solo: las sugerencias son texto y el usuario decide si ajusta sus flujos.

## Consecuencias
- «Terminado» no significa «bien hecho». Es la señal disponible hoy, hasta que los pasos de tests (Fase 7) den una señal de calidad mejor.
- Con pocos datos casi no habrá sugerencias, y eso es intencional.
