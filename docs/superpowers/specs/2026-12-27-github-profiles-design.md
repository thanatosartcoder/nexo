# Fase 23: Fotos y perfiles de GitHub en PRs y CI

**Estado:** diseño aprobado por el usuario el 2026-12-27 («sí me gusta, hazlo con subagentes»).

**Decisiones del usuario:**
- El perfil tiene cuatro partes: la tarjeta al pasar el ratón, el gráfico de contribuciones, la actividad en este repo y el perfil propio.
- Las fotos van en la lista y en el detalle del PR.

**Rama:** `feat/phase-23-github-profiles`, que parte de main.

## 1. Objetivo
En la pantalla de PRs y CI, cada persona se reconoce por su foto. Al pasar el ratón por una foto se ve su perfil, igual que en GitHub. Arriba de la pantalla aparece tu propio perfil.

## 2. Datos (shared + core)

### 2.1 Bots
`PrSummary` gana `authorIsBot?: boolean`, que viene de `author.is_bot` de `gh`. El resto de campos de autor siguen siendo el login.

### 2.2 Tipo `GhProfile` en shared
`GhProfile` incluye:
- `login`
- `name?`
- `bio?`
- `company?`
- `location?`
- `avatarUrl`
- `followers: number`
- `publicRepos: number`
- `isBot: boolean`
- `url`
- `contributions?: { total: number; weeks: { days: { date: string; count: number; level: 0 | 1 | 2 | 3 | 4 }[] }[] }`
- `activity?: { opened: number; merged: number; reviewed: number; medianMergeHours?: number; ciGreenRate?: number; sample: number }`

### 2.3 Comando y evento
- **Comando:** `gh.profile { login: string }`.
- **Evento de respuesta:** `gh.profile { login, profile?: GhProfile, error?: string }`.

### 2.4 Cómo se obtienen los datos
- **Una consulta por login.** Es una sola consulta `gh api graphql` con alias:
  - `user(login:$login)` trae los datos básicos y `contributionsCollection.contributionCalendar` (semanas, días, `contributionCount` y `contributionLevel`). Los niveles NONE…FOURTH_QUARTILE se convierten en 0…4.
  - Tres `search(type: ISSUE)` con `issueCount` sobre el repo actual: `is:pr author:X`, `is:pr is:merged author:X` y `is:pr reviewed-by:X`.
  - Un `search` con `first: 30` sobre los PRs mergeados de X en el repo, ordenados por `updated-desc`. De cada uno trae `createdAt`, `mergedAt` y `commits(last:1){ statusCheckRollup { state } }`.
- **Cálculo de la actividad:**
  - `medianMergeHours` es la mediana de `mergedAt - createdAt` sobre esa muestra.
  - `ciGreenRate` es el porcentaje de la muestra con estado `SUCCESS`, contado sobre los que tienen rollup.
  - `sample` es el tamaño de la muestra.
- **Owner y repo:** salen del remoto del repo, igual que lo hace ya el panel de PRs (`gh repo view --json nameWithOwner`, o lo que ya use el código).
- **Bots:** cuando el login termina en `[bot]` o `authorIsBot` es verdadero, no se consulta `user`. Se devuelve un perfil mínimo con `isBot: true`, `avatarUrl` construida y sin contribuciones.
- **Errores:** si `user` es null (un usuario borrado o una app), se responde con `error`.

### 2.5 Caché en el core
- Está en memoria, una por servicio y repo.
- **Datos básicos y contribuciones:** 1 h.
- **Actividad:** 10 min.
- **Peticiones simultáneas:** dos peticiones del mismo login a la vez comparten la misma promesa.
- **Errores:** no se cachean, salvo «usuario no encontrado», que se guarda 1 h.

### 2.6 URL de la foto
- Se usa `https://avatars.githubusercontent.com/<login>?s=<px>`.
- La lista y el detalle no necesitan la consulta de perfil.
- La URL se construye con un helper puro en shared, `avatarUrl(login, px)`, que codifica el login.
- Para los bots `[bot]` se usa la forma sin sufijo que acepte GitHub. Si no carga, se ve el icono de bot.

## 3. Política de seguridad (Tauri)
- `img-src` añade **solo** `https://avatars.githubusercontent.com`.
- No se toca nada más de la CSP.

## 4. Escritorio

### 4.1 `Avatar`
- Es un componente ligero que vive en el chunk de PRs: `<img>` redondo con `loading="lazy"`, `referrerPolicy="no-referrer"`, `alt` igual al login y un tamaño en píxeles.
- **Si la imagen falla:** se muestra un círculo con las iniciales sobre el color de acento del tema. Los bots muestran el icono `Bot` de lucide.
- **Dónde aparece:**
  - en la fila de la lista, a 16–20 px;
  - en la cabecera del detalle, a 28–32 px y con el nombre si se conoce;
  - en los chips de revisores, en las reseñas, en los comentarios y en los commits, a 16 px.

### 4.2 `ProfileCard`
Es una tarjeta flotante en el mismo chunk.
- **Cuándo aparece:** al pasar el ratón por un avatar o por el `@login`, con un retardo de 350 ms y cierre de 150 ms al salir. También aparece con el foco del teclado y se cierra con Esc.
- **Colocación:** se mide el ancla y la tarjeta siempre cabe en la ventana, con la lógica de `panelPlacement` y `panelShift` de LumiPanel. Esa lógica se puede extraer a un helper compartido puro.
- **Contenido:**
  - cabecera con foto grande, nombre, @login con enlace a GitHub, bio, empresa, ubicación, seguidores y repos;
  - gráfico de contribuciones del último año en SVG: 53 columnas por 7 filas, celdas de unos 9 px, color de acento del tema con opacidad según el nivel 0–4 y `<title>` por celda con la fecha y el número; debajo, el total del año;
  - «En este repo»: abiertos, mergeados y revisados (cifras exactas), y tiempo medio al merge y % de CI en verde con la nota «en sus últimos N PRs»;
  - mientras carga, un esqueleto; si hay error, un texto breve.
- **Cuándo pide datos:** solo la primera vez que se abre la tarjeta de un login. La store del escritorio guarda `ghProfiles: Record<login, { profile?: GhProfile; error?: string; loading: boolean }>`; el núcleo del store se mantiene mínimo porque el chunk de store es eager.

### 4.3 Tu perfil
- Arriba de la pantalla de PRs, junto al título: tu avatar, tu nombre y «N contribuciones este año».
- Al pasar el ratón se abre tu `ProfileCard`.
- Se pide al montar la pantalla, una sola vez, con `prViewerLogin`.

### 4.4 Textos
Todo pasa por i18n, en es y en. `check-i18n` debe dar 0.

## 5. Restricciones
- **CSS:** se queda en 90 000 B o menos; hoy son 89 788 B y solo hay 212 B de margen. **No se añaden clases nuevas de Tailwind**, tampoco en comentarios ni en tests. Se reutilizan clases existentes, estilos en línea y atributos SVG.
- **JS de arranque (index + `Lumi-*.js`):** 168 500 B o menos. Lo nuevo va en el chunk perezoso de PRs. La parte del store debe ser mínima; se informa del tamaño de `store-*.js`.
- **Animaciones y temporizadores:** solo se anima `transform` y `opacity`, y se respeta reduced motion. No hay temporizadores en reposo; los retardos del hover se cancelan al salir o desmontar.
- **Privacidad:** la consulta usa la sesión de `gh` del usuario y no se envía nada a otros servicios.
- **GitHub Enterprise:** fuera de alcance.

## 6. Pruebas
- **Core:**
  - el mapeo de la respuesta GraphQL a `GhProfile`, con los niveles y la mediana;
  - la caché y sus TTL, con un reloj inyectable;
  - peticiones simultáneas compartidas;
  - bots;
  - usuario no encontrado;
  - error de `gh`;
  - el comando y el evento en el orquestador, con un gh falso.
- **Escritorio:**
  - `avatarUrl`;
  - el fallback de iniciales;
  - la geometría del gráfico (53×7, niveles y celdas vacías al principio del año);
  - la tarjeta en carga, con datos y con error;
  - la colocación pura;
  - que el hover pide el perfil una sola vez;
  - la cabecera de tu perfil.

## 11. Notas de implementación
- Cambios por feedback del usuario durante la fase: el gráfico de otros usuarios suele venir a 0 porque GitHub solo cuenta sus contribuciones públicas; se añadió un calendario de «actividad visible para ti» (PRs creados, commits propios en esos PRs y revisiones enviadas, búsquedas GraphQL de hasta 3 páginas, caché 1 h, conserva el valor anterior si falla) y, si tampoco hay actividad visible, una nota explicativa en vez de una cuadrícula vacía.
- Tarjeta de 400 px con celdas de 6 px sin escalar; apertura a los 250 ms (en vez de 350) con respuesta inmediata al pasar el ratón (subrayado, anillo de acento en la foto, cursor de mano).
- Los commits solo llevan foto cuando GitHub da el login (`authors[].login`); los nombres de git sueltos se muestran como texto. Los equipos en revisores salen como texto con icono, sin tarjeta.
- Datos parciales: si `gh` sale con error pero devuelve `data`, se usan (organizaciones con SAML).
- La foto de la lista mide 16 px para no cambiar la altura de la fila.
