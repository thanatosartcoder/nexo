## Qué cambia

<!-- Resumen breve del cambio y por qué. Enlaza el issue si existe: «Closes #123». -->

## Cómo probarlo

<!-- Pasos para comprobarlo a mano (repo de prueba, CLI simulado, pantalla concreta…). -->

## Capturas

<!-- Obligatorio si cambia algo visible: capturas o un GIF de antes y después. -->

## Checklist

- [ ] La rama sale de `main` y usa un prefijo (`feat/`, `fix/`, `docs/`, `refactor/`, `perf/`, `test/`, `chore/`).
- [ ] `pnpm test && pnpm typecheck` pasan.
- [ ] `pnpm --filter @hub/desktop build` sin avisos; `index-*.js` dentro del presupuesto de [docs/PERFORMANCE.md](../docs/PERFORMANCE.md) (≤ 450 kB). Tamaño actual: ___ kB.
- [ ] Revisé el checklist de rendimiento (popovers sin `pop`/`backdrop-blur` sobre el mapa, selectores `useHub` estables, `React.lazy` en pantallas nuevas, transacciones SQLite en lote).
- [ ] Textos de interfaz y documentación en español; código, comentarios y commits en inglés.
- [ ] Añadí o actualicé tests del comportamiento que cambia.
- [ ] Actualicé la documentación (README, `docs/`, ADR si es una decisión de arquitectura).
- [ ] Todos los commits están firmados (`git commit -s`) y acepto que mi contribución se publique bajo la licencia del proyecto (PolyForm Noncommercial 1.0.0).
