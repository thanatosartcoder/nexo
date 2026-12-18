# Cómo contribuir a Nexo

¡Gracias por querer ayudar! Esta guía resume cómo preparar el entorno, cómo trabajar con ramas y pull requests y qué revisamos antes de fusionar.

Antes de empezar algo grande (una pantalla nueva, un adaptador, soporte de Windows…), abre un issue para hablarlo. Así evitamos trabajo duplicado o que no encaje con el plan.

## 1. Preparar el entorno

Requisitos: Node 22.13+, pnpm 11, Rust estable (1.92+) y, para la app de escritorio, las dependencias de Tauri de tu sistema (ver [docs/EMPAQUETAR.md](docs/EMPAQUETAR.md)).

```bash
git clone https://github.com/thanatosartcoder/nexo.git
cd nexo
pnpm install
pnpm test && pnpm typecheck      # todo en verde antes de tocar nada
pnpm app                         # app de escritorio en modo desarrollo
```

Para trabajar solo en la interfaz no necesitas Rust: `pnpm --filter @hub/desktop dev` abre la UI en <http://localhost:1420> con un orquestador simulado. Más detalles en el [README](README.md#cómo-iniciarlo-desarrollo).

No necesitas claves de API ni gastar cuota para la mayoría de los cambios: los tests usan un CLI simulado y la UI tiene un orquestador simulado.

## 2. Ramas y pull requests

**`main` está protegida.** Nadie (tampoco quien mantiene el proyecto) puede hacer `push` directo a `main`. Una regla de GitHub lo impide y además:

- todo cambio entra por **pull request**;
- no se permite `push --force` sobre `main`;
- no se puede borrar `main`.

El flujo es:

1. Haz un fork (o una rama, si tienes acceso) a partir de `main` actualizado.
2. Nombra la rama según el tipo de cambio:

   | Prefijo | Para |
   |---|---|
   | `feat/…` | funcionalidad nueva (`feat/linux-tray`) |
   | `fix/…` | corrección de un error (`fix/plan-door-labels`) |
   | `docs/…` | solo documentación (`docs/readme`) |
   | `refactor/…` | cambios internos sin cambio de comportamiento |
   | `perf/…` | mejoras de rendimiento |
   | `test/…` | solo tests |
   | `chore/…` | dependencias, configuración, scripts |

3. Abre el pull request contra `main` y rellena la plantilla (checklist incluido).
4. Mantén el PR pequeño y centrado en una cosa. Si crece, divídelo.

## 3. Commits

- **En inglés**, con el estilo *conventional commits* que ya usa el repo: `tipo(alcance): descripción en imperativo`.

  ```text
  feat(desktop): connect constellation doors to their files
  fix(core): only record run metrics module for eligible runs
  docs: add building plan design spec
  ```

  Alcances habituales: `desktop`, `core`, `city`, `context-hub`, `db`, `shared`, `workflows`, `router`, `adapters`, `gamification`, `ui`.
- Un commit por cambio lógico; que cada commit compile y pase los tests si es posible.
- **Firma tus commits** con `git commit -s` (ver [sección 7](#7-licencia-de-las-contribuciones)).

## 4. Idioma y estilo de código

Reglas de [AGENTS.md](AGENTS.md), que también aplican a personas:

- **Nombre visible:** la app se llama **Nexo**. No cambies las rutas internas heredadas (`~/.hub-ia`, `.hub/`, ramas `hub/<tarea>`, paquetes `@hub/*`).
- **Idioma:** textos de la interfaz y documentación (`docs/`) en **español**; identificadores, comentarios de código y mensajes de commit en **inglés**.
- **Arquitectura:** antes de cambiar algo estructural, lee `docs/SPEC.md`, los planes de `docs/` y las decisiones de `docs/decisions/`. Si tomas una decisión de arquitectura nueva, añade un ADR.
- TypeScript estricto; sin `any` nuevos salvo justificación. Cada paquete tiene sus tests junto al código (`*.test.ts`).
- Añade o actualiza tests para el comportamiento que cambies.

## 5. Checklist de rendimiento (obligatorio)

Después de cualquier cambio en UI, WebGL, estado, IPC o el núcleo, aplica [docs/PERFORMANCE.md](docs/PERFORMANCE.md). En resumen:

- Popovers, menús y modales sobre el mapa 3D: `bg-panel-solid` + `animate-[menu-in_.11s_ease-out]`; nunca `animate-[pop_…]` ni `backdrop-blur-*` encima del `<Canvas>`.
- Selectores de Zustand (`useHub`) estables: nada de `s.foo ?? []` ni `.filter()`/`.map()` dentro del selector; usa constantes `EMPTY` y `useMemo`.
- Pantallas y modales nuevos con `React.lazy`; dependencias pesadas (> 100 kB) en chunks diferidos.
- `React.memo` en nodos 3D repetidos; nada de `new THREE.*` dentro de `useFrame` sin memoizar.
- Streams frecuentes agrupados por frame; `invoke(...)` de Tauri deduplicados; escrituras SQLite en lote dentro de una transacción.
- Presupuestos: `dist/assets/index-*.js` **≤ 450 kB** (≤ 140 kB gzip), CSS inicial ≤ 90 kB, 0 avisos de chunks de Vite.

Comprueba:

```bash
pnpm --filter @hub/desktop build   # revisa el tamaño de index-*.js
pnpm test && pnpm typecheck
```

## 6. Qué revisamos en un pull request

- [ ] `pnpm test && pnpm typecheck` en verde.
- [ ] `pnpm --filter @hub/desktop build` sin avisos y dentro de los presupuestos de [docs/PERFORMANCE.md](docs/PERFORMANCE.md) (indica el tamaño de `index-*.js` en el PR).
- [ ] Checklist de rendimiento revisado.
- [ ] Textos de la interfaz en español; código y commits en inglés.
- [ ] Capturas o un GIF si cambia algo visible.
- [ ] Documentación actualizada (README, `docs/`, ADR si aplica).
- [ ] Commits firmados con `Signed-off-by`.

## 7. Licencia de las contribuciones

Nexo se publica con la [PolyForm Noncommercial License 1.0.0](LICENSE). Al enviar un pull request:

- aceptas que tu contribución se publique bajo esa misma licencia, y que quien mantiene el proyecto pueda distribuirla con ella;
- confirmas que la escribiste tú o que tienes derecho a aportarla (no copias código con una licencia incompatible ni de tu empleador sin permiso).

Lo confirmas firmando cada commit con `git commit -s`, que añade una línea como esta (al estilo del [Developer Certificate of Origin](https://developercertificate.org/)):

```text
Signed-off-by: Tu Nombre <tu@email.com>
```

Si olvidaste firmar, puedes corregirlo con `git commit --amend -s` (último commit) o `git rebase --signoff main` (toda la rama) y volver a subir la rama.

## 8. Reportar errores y proponer ideas

Abre un issue en <https://github.com/thanatosartcoder/nexo/issues> con:

- qué hiciste, qué esperabas y qué pasó;
- sistema operativo y versión, versión de Node (`node -v`) y qué CLIs de IA usas (Claude Code, Antigravity, OpenCode);
- el resultado de **Doctor** (Ajustes → Ejecutar Doctor) si tiene que ver con CLIs o la puesta a punto;
- las últimas líneas de `~/.hub-ia/logs/core.log` y, si es visual, una captura.

Revisa que el log no contenga rutas o nombres que no quieras publicar.

Para fallos de seguridad (por ejemplo, algo que exponga el token del orquestador o permita ejecutar comandos sin aprobación), no abras un issue público: escribe directamente a quien mantiene el proyecto desde su perfil de GitHub.
