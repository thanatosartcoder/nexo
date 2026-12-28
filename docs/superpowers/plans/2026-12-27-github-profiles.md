# Plan: Fase 23, fotos y perfiles de GitHub en PRs y CI

> **Para agentes:** usa subagent-driven-development. Los pasos llevan casillas.

**Objetivo:** fotos de perfil en la lista y el detalle de PRs, una tarjeta de perfil al pasar el ratón (datos, contribuciones y actividad en el repo) y tu perfil arriba de la pantalla de PRs.

**Spec:** `docs/superpowers/specs/2026-12-27-github-profiles-design.md`. Es la autoridad y tiene los valores exactos.

**Mapa:** `.superpowers/sdd/2026-12-27-github-profiles/code-map.md`.

## Restricciones globales
- **CSS:** la hoja global debe quedar en 90 000 B o menos (hoy pesa 89 788 B). No se añaden clases nuevas de Tailwind, tampoco en comentarios ni en tests. Se reutilizan clases existentes, estilos en línea o atributos SVG.
- **JS:** el JS de arranque (index + `Lumi-*.js`) debe quedar en 168 500 B o menos (hoy pesa 139 367 B). Lo nuevo va en el chunk perezoso de PRs. Se informa también del tamaño de `store-*.js` (hoy unos 51 429 B).
- **Comprobaciones:** `grep -c ZodError` sobre el chunk index da 0, y `node apps/desktop/scripts/check-i18n.mjs` da 0.
- **Rendimiento:** selectores de Zustand estables. Sin timers en reposo. Solo se animan `transform` y `opacity`, y se respeta reduced motion.
- **Idioma:** código, comentarios y commits en inglés. Los textos visibles van por i18n en es y en.
- **Lo que no se toca:** `~/.hub-ia`, el `.hub/` de repos reales y las ramas `hub/*`. Los tests usan un gh falso y bases en memoria.
- **CSP:** solo se añade `https://avatars.githubusercontent.com` a `img-src`.
- **Trailer de commit:** `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Gate:** `pnpm turbo run typecheck test`, luego `pnpm --filter @hub/desktop build`, luego los tamaños.

### Tarea 1: Perfiles en el core (shared + core)
**Archivos:**
- `packages/shared/src/{types,events}.ts` y un helper `avatarUrl` en shared
- `packages/core/src/pr-panel.ts` (o un archivo nuevo, `gh-profile.ts`), `orchestrator.ts`
- tests en `packages/core/src/`

Pasos:
- [ ] `GhProfile`, `PrSummary.authorIsBot?`, el comando `gh.profile {login}` y el evento `gh.profile {login, profile?, error?}`, según §2 de la spec.
- [ ] El helper puro `avatarUrl(login, px)`, con su test.
- [ ] `mapPrSummary` conserva `author.is_bot`, que pasa a `authorIsBot`.
- [ ] La consulta GraphQL única con alias, según §2 (`user`, `contributionCalendar`, 3 `search` con `issueCount` y la muestra de 30 PRs mergeados). Owner y repo salen de donde ya los obtenga el código.
- [ ] El mapeo puro de la respuesta a `GhProfile`, con niveles 0–4, mediana en horas, `ciGreenRate` y `sample`.
- [ ] La caché por servicio:
  - [ ] datos básicos y contribuciones durante 1 h, y actividad durante 10 min, con reloj inyectable;
  - [ ] las peticiones simultáneas del mismo login comparten una sola promesa;
  - [ ] «usuario no encontrado» se guarda 1 h; el resto de errores no se guarda.
- [ ] Los bots no consultan `user` y devuelven un perfil mínimo.
- [ ] El orquestador maneja `gh.profile` y emite el evento. Si hay workspace, el evento se reenvía para el repo activo.
- [ ] Tests:
  - [ ] el mapeo;
  - [ ] la caché y los TTL;
  - [ ] la promesa compartida;
  - [ ] bots;
  - [ ] usuario no encontrado;
  - [ ] fallo de gh;
  - [ ] el comando de punta a punta con gh falso.
- [ ] Gate y commit `feat(core): fetch GitHub profiles, contributions and repo activity`.

### Tarea 2: Fotos en la pantalla de PRs (escritorio)
**Archivos:**
- `apps/desktop/src-tauri/tauri.conf.json` (CSP)
- `apps/desktop/src/components/prs/Avatar.tsx` (nuevo, solo lo importa el chunk de PRs)
- `screens/PrsScreen.tsx`
- tests

Pasos:
- [ ] Añadir `https://avatars.githubusercontent.com` a la CSP `img-src`, y nada más.
- [ ] El componente `Avatar` (§4.1 de la spec):
  - [ ] `img` redonda con lazy y no-referrer;
  - [ ] si falla, las iniciales sobre el color de acento;
  - [ ] para bots, el icono `Bot`.
- [ ] Poner el avatar en:
  - [ ] la fila de la lista;
  - [ ] la cabecera del detalle;
  - [ ] los chips de revisores;
  - [ ] las reseñas;
  - [ ] los comentarios;
  - [ ] los hilos;
  - [ ] los commits.

  Cada avatar envuelve el `@login` en un ancla preparada para la tarjeta de la Tarea 3: un prop o un wrapper `ProfileAnchor` que de momento no hace nada.
- [ ] Tests:
  - [ ] el render del avatar;
  - [ ] el fallback (la lógica pura de iniciales);
  - [ ] el bot;
  - [ ] que la fila de la lista muestra el avatar.
- [ ] Gate y commit `feat(desktop): GitHub avatars on PRs & CI`.

### Tarea 3: Tarjeta de perfil al pasar el ratón (escritorio)
**Archivos:**
- `components/prs/{ProfileCard,ContributionGraph,ProfileAnchor}.tsx`
- un helper puro de colocación, compartido con LumiPanel si encaja sin romperlo
- el slice mínimo del store para `ghProfiles` y la acción `loadGhProfile`
- i18n
- tests

Pasos:
- [ ] Store:
  - [ ] `ghProfiles: Record<login, {profile?, error?, loading}>`;
  - [ ] `loadGhProfile(login)`, que envía `gh.profile` solo si no hay nada cargado ni cargando;
  - [ ] el `case 'gh.profile'`;
  - [ ] limpiarlo al cambiar de repo.

  Que sea mínimo, porque el store es eager.
- [ ] `ProfileAnchor`:
  - [ ] la tarjeta se abre con hover tras 350 ms y se cierra 150 ms después de salir, con los timers cancelados al salir o al desmontar;
  - [ ] también se abre con el foco del teclado y se cierra con Esc;
  - [ ] carga el perfil al abrirse por primera vez.
- [ ] `ProfileCard`:
  - [ ] cabecera, gráfico, «En este repo» con la nota de la muestra, esqueleto mientras carga y error;
  - [ ] colocación medida dentro de la ventana.
- [ ] `ContributionGraph`:
  - [ ] SVG de 53×7;
  - [ ] color de acento del tema con opacidad según el nivel;
  - [ ] `<title>` en cada celda;
  - [ ] el total del año.
- [ ] Tests:
  - [ ] la geometría del gráfico;
  - [ ] la colocación pura;
  - [ ] la tarjeta en sus estados de carga, datos y error;
  - [ ] que el perfil se pide una sola vez;
  - [ ] el store.
- [ ] Gate y commit `feat(desktop): GitHub profile card with contributions and repo activity`.

### Tarea 4: Tu perfil arriba de PRs (escritorio)
**Archivos:**
- `screens/PrsScreen.tsx`
- quizá `components/prs/ViewerProfile.tsx`
- i18n
- tests

Pasos:
- [ ] Junto al título, mostrar tu avatar, tu nombre y «N contribuciones este año». Al pasar el ratón se abre tu tarjeta.
- [ ] Pedir el perfil una vez al montar, con `prViewerLogin`.
- [ ] Si todavía no hay login, no mostrar nada.
- [ ] Tests:
  - [ ] el render con perfil;
  - [ ] el render sin login;
  - [ ] que se pide una sola vez.
- [ ] Gate y commit `feat(desktop): your GitHub profile on the PRs screen`.

### Tarea 5: Cierre
- [ ] Prueba manual con el usuario.
- [ ] Documentación:
  - [ ] README y README.es;
  - [ ] STATUS y ESTADO;
  - [ ] §11 de la spec.
- [ ] Antes de abrir el PR, preguntar.
