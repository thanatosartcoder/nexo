# Plan: Fase 21, marca única (el nudo) y el logo en la bienvenida

> **Para agentes:** usar subagent-driven-development. Los pasos llevan casillas.

**Objetivo:** unificar la marca en el nudo, con el icono de la app en la variante A, y que la bienvenida la use: apertura, chispa como hilo conductor y cierre.
**Spec:** `docs/superpowers/specs/2026-12-27-brand-knot-design.md`. Es la autoridad; los valores exactos están en sus §3 a §6.
**Mockup aprobado:** `/private/tmp/claude-501/s/671455742895/scratchpad/welcome-logo-mockup.html`. Contiene la geometría, los tiempos y los colores de referencia.

## Restricciones globales
- CSS ≤ 90 kB (hoy 89 301 B).
- No se añaden clases de Tailwind nuevas. Tailwind escanea todos los strings, comentarios incluidos.
- JS de arranque (index + `Lumi-*.js`) ≤ 168 500 B (hoy 167 976 B).
- `grep -c ZodError` en el chunk index debe dar 0.
- `node apps/desktop/scripts/check-i18n.mjs` debe dar 0.
- Solo se animan `transform` y `opacity`, más `stroke-dashoffset` durante la apertura. Se respeta el movimiento reducido. No hay timers en reposo. Los selectores de Zustand deben ser estables.
- El código, los comentarios y los commits van en inglés. El nombre visible es «Nexo».
- No tocar `~/.hub-ia`, `.hub/` ni ramas `hub/*`.
- Trailer de commit: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Gate:
  - `pnpm turbo run typecheck test --filter=@hub/desktop...`
  - `pnpm --filter @hub/desktop build`
  - medir los tamaños

### Tarea 1: Marca unificada (icono, bandeja, logo con tema)
**Archivos:**
- `apps/desktop/src-tauri/app-icon.svg`
- `apps/desktop/src-tauri/icons/*` (regenerados)
- `icons/tray*.png`, solo si hace falta, con un script en `scripts/`
- `packages/ui/src/tokens.css`, o donde viva `--color-gold`
- `apps/desktop/src/components/IconRail.tsx` (`Logo`), con test

**Pasos:**
- [ ] Reescribir `app-icon.svg` según spec §3.
- [ ] Regenerar los iconos con `pnpm tauri icon src-tauri/app-icon.svg`, desde `apps/desktop`.
  - Borrar las salidas extra que no existían antes (por ejemplo `android/` o `ios/`), para que `icons/` conserve el mismo conjunto de archivos.
- [ ] Revisar `tray.png` y `tray-alert.png`: rasterizarlos sobre fondo oscuro con sharp y mirarlos.
  - Si no son el nudo, generar las plantillas según spec §4 con un script versionado.
- [ ] Añadir `--logo-a` y `--logo-b` en `:root` más las 5 reglas `[data-theme=…]` (spec §5).
- [ ] Hacer que `Logo` las use, y añadirle `id="nexo-logo"` al `<svg>`. La Tarea 2 lo necesita.
- [ ] Test: el render de `Logo` contiene `var(--logo-a)` y `id="nexo-logo"`.
- [ ] Pasar el gate y hacer commit `feat(desktop): one brand mark — knot app icon and theme-aware logo`.

### Tarea 2: Coreografía del logo en la bienvenida
**Archivos:**
- `apps/desktop/src/components/welcome/*`: un componente nuevo `LogoIntro.tsx` y la lógica pura en `welcomeLogic.ts` o en un `logoIntro.ts` nuevo
- `welcomeStyles.ts`
- textos en el namespace i18n `welcome`, solo si hay texto visible nuevo (por ejemplo, un aria-label para saltar la apertura)

**Pasos:**
- [ ] Lógica pura con tests:
  - `introPlan({ reduced, seenIntro })` devuelve `'play' | 'skip'`. La apertura solo se reproduce la primera vez que se muestra el paso 1 en cada apertura de la bienvenida.
  - `sparkX(step, total, width)` devuelve la posición de la chispa en la barra de progreso.
- [ ] `LogoIntro`: el nudo grande se dibuja, la chispa se enciende y salta, aparece el destello y entra Lumi (spec §6.1, tiempos exactos).
  - Se salta con un clic o una tecla, y muestra el estado final.
  - Keyframes en `welcomeStyles` con el prefijo `nx-wl-`.
- [ ] Chispa viajera en la barra de pasos (spec §6.2), con `transform` y transición. Las escenas de los pasos 3 y 4 arrancan cuando llega la chispa.
  - Usar `sceneTiming.ts` si ya existe ahí la lógica de arranque.
- [ ] Cierre (spec §6.3): una chispa vuela al logo de la barra lateral y `#nexo-logo` late dos veces con `element.animate()`.
  - Late también si no hay vuelo.
  - Con movimiento reducido no hay latido.
- [ ] Tests de render: el paso 1 contiene `pathLength="100"`; la chispa de progreso existe.
- [ ] Pasar el gate y hacer commit `feat(desktop): the knot opens and closes the welcome`.

### Tarea 3: Cierre de fase
- [ ] Prueba manual con el usuario.
- [ ] Documentar en README.md y README.es.md (la marca), en STATUS y ESTADO (Fase 21) y en las notas §11 de la spec.
- [ ] PR contra `feat/phase-20-settings-lumi`, o contra main si el #6 ya se fusionó. Preguntar antes de hacer push.
