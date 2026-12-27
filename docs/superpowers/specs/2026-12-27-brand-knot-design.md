# Fase 21 — Una sola marca: el nudo, y el logo en la bienvenida

**Estado:** aprobado por el usuario con el mockup `welcome-logo.html` («la del nudo sobre bronce, me gusta todo»), 2026-12-27.
**Rama:** `feat/phase-21-brand-knot`, que parte de `feat/phase-20-settings-lumi` (PR #6 sin fusionar).

## 1. Problema
Nexo tiene hoy dos marcas. El icono de la app (Dock e instalador, `apps/desktop/src-tauri/app-icon.svg`) es un cubo isométrico. El logo de la barra lateral (`IconRail.tsx` `Logo`) es un nudo: dos triángulos entrelazados, uno marfil y otro dorado, con una chispa de 4 puntas. La bienvenida no usa ninguno de los dos.

## 2. Decisión
La única marca es **el nudo**. El icono de la app pasa a ser la variante **A: nudo sobre bronce**.

## 3. Icono de la app (variante A)
- `app-icon.svg` se rehace así:
  - Se mantiene el fondo actual: el rectángulo redondeado (x/y 64, 896×896, rx 200) con el degradado radial `#C9A47E` → `#3A2B20` → `#140F0C`.
  - Encima va el nudo, centrado en una caja de unos 720 px. Es la geometría del viewBox 36 de `Logo` con escala 20 y `translate(152 152)`:
    - triángulo izquierdo con trazo marfil `#F4EDE4`;
    - triángulo derecho y cinta del cruce con trazo dorado `#D9B06A`;
    - trazos de 2,6 unidades, con uniones y extremos redondeados;
    - chispa en `#EBC77A`.
- Todos los tamaños de `src-tauri/icons/` se regeneran desde ese SVG con `pnpm tauri icon src-tauri/app-icon.svg`, desde `apps/desktop`. Se conservan los nombres de archivo que usa `tauri.conf.json`.
- El icono de la app **no** sigue el tema, porque macOS no lo permite. Queda fijo en Espresso.

## 4. Icono de bandeja
- `icons/tray.png` y `icons/tray-alert.png` son plantillas monocromas de 44×44 (template de macOS).
- Deben mostrar el mismo nudo en un solo color: los tres trazos más la chispa. La versión de aviso añade un punto arriba a la derecha.
- Si ya son el nudo, no se tocan. Si no lo son, se regeneran con `sharp`, que ya está en node_modules, mediante un script en `scripts/` que se deja versionado.

## 5. El logo dentro de la app sigue el tema
- En `tokens.css`:
  - `:root` define `--logo-a: #EBC77A; --logo-b: #C29B5E`, los valores actuales.
  - Hay una regla `[data-theme=…]` por tema, porque `applyTheme` ya pone `data-theme` en `<html>`:

    | Tema | `--logo-a` | `--logo-b` |
    |---|---|---|
    | ocean | `#9CC6EE` | `#6E9EC9` |
    | forest | `#A8D8B6` | `#6FA88A` |
    | amethyst | `#D2B6EE` | `#A984C9` |
    | sunset | `#F0B09E` | `#CC7E6E` |
    | obsidian | `#D7DCE3` | `#9AA1AB` |
- El degradado y la chispa de `Logo` usan `var(--logo-a)` y `var(--logo-b)`.
- El triángulo marfil sigue en `color.text`.

## 6. Coreografía de la bienvenida
Todo vive en el chunk perezoso de la bienvenida.

### 6.1 Apertura (paso 1, solo la primera vez que se muestra el paso 1)
Duración total de unos 2,4 s, en este orden:
1. El nudo grande, de unos 200 px, se dibuja trazo a trazo con `stroke-dashoffset` y `pathLength=100`:
   - el triángulo marfil, de 0,1 a 0,8 s;
   - el triángulo dorado, de 0,45 a 1,15 s;
   - la cinta, de 0,95 a 1,3 s.
2. La chispa se enciende con escala de 0 a 1 a 1,2 s.
3. La chispa salta a 1,9 s, con un destello radial en el color del brillo del tema.
4. El nudo se encoge, sube y se desvanece a 2,3 s.
5. Lumi entra desde la chispa con escala de 0,2 a 1 a 2,4 s y saluda.

Después siguen el título y el texto actuales del paso 1. Un clic o una tecla durante la apertura la salta y muestra el estado final. Con movimiento reducido no hay apertura: Lumi aparece directamente.

### 6.2 La chispa como hilo conductor
- En la barra de progreso de pasos, una chispa pequeña de unos 14 px, con resplandor `var(--logo-a)`, se desliza hasta el paso actual. Usa `transform: translateX` y una transición de 0,8 s.
- Al llegar a los pasos 3 (orbe de IAs) y 4 (mini ciudad), la escena arranca cuando llega la chispa, unos 0,6 s después de cambiar de paso, en lugar de al instante.

### 6.3 Cierre
- Al terminar, en el mismo caso en que hoy vuela Lumi (`shouldFly`), Lumi vuela a su esquina y una chispa vuela al logo de la barra lateral.
- El logo late dos veces: escala 1 → 1,15 → 1 y un anillo con el color del brillo del tema. Se hace con `element.animate()` sobre el logo, identificado con `id="nexo-logo"`, así que no hace falta CSS global.
- Si no hay vuelo, el logo late igual al cerrar.
- Con movimiento reducido no late.

## 7. Restricciones
- El CSS global debe quedar ≤ 90 kB. No se añaden clases de Tailwind; lo nuevo va en `welcomeStyles.ts` (prefijo `nx-wl-`) o en estilos en línea.
- Límite de JS de arranque (index + chunk `Lumi-*.js`): 168 500 B. Lo fija esta fase, partiendo de 167 976 B. El límite duro sigue en 450 kB.
- Solo se animan `transform`, `opacity` y `stroke-dashoffset` (en un SVG pequeño y solo durante 1,3 s). No hay timers en reposo.
- Los textos visibles nuevos van por i18n, en el namespace `welcome` (es/en con paridad). `check-i18n` debe dar 0.
- Sin logos de terceros.

## 8. Pruebas
- Tests puros de la lógica de la apertura (saltar, movimiento reducido, solo la primera vez).
- Test de render: el paso 1 contiene el nudo con `pathLength`.
- El logo usa `var(--logo-a)`.
- Test del cálculo de la posición de la chispa por paso.
- Gate completo y prueba manual con el usuario.

## 11. Notas de implementación
### Decisiones (Ruling)
- Tope de la fase fijado en 168500 B de JS eager: la fase anterior dejó 24 B de margen y la marca necesita unos cientos de bytes eager (coste: +0,5 kB eager).
- Con la mascota apagada la bienvenida sigue reproduciendo la apertura del nudo: la marca es el sentido del §6.1 (coste: unos pocos bytes diferidos).

### Menores diferidos
- El test del Logo no comprueba las variables CSS por tema.
- El helper `make` de `welcomeLogic.test.ts` sigue con `as never`.
- La ref `started` de MiniCity se fija con datos vacíos o bajo StrictMode.
- El pase de etiquetas de la ciudad asigna una clausura, un sort y un Set por fotograma (unas 50 etiquetas, solo en fotogramas renderizados).

### Extras pedidos por el usuario durante las pruebas
- **Colores de texto por tema** (d67bb85): el usuario vio que los textos no se ajustaban al tema. Se añadieron `text`, `text-2` y `text-muted` por tema (espresso sin cambios) y todos pasan contraste >= 4,5; los colores en línea pasaron a `var(--color-text*)`. CSS 89969 B (31 B de margen), eager 168109 B.
- **Terminales, canvas de agentes y ciudad siguen el tema** (4ccb881): el usuario pidió que las terminales xterm, el canvas de agentes y los edificios (con un color distinto por tema) lo siguieran, y que los botones no se juntaran. Se tiñeron terminales, canvas y edificios, y se corrigió el solape de la barra de herramientas. CSS 89811 B, eager 168493 B (7 B de margen).
- **Revisión del barrido y primera ronda de arreglos** (28ad91d): quedaba un Important (los grupos de la barra aún podían solaparse en anchos estrechos) y menores (rgba de xterm, tonos de edificio perezosos, vidrio de TaskCard, tests). El usuario pidió además arreglar las etiquetas de la ciudad (colisión). Los grupos de la barra ahora se parten y se añadió el colisionador de etiquetas.
- **La Ciudad pasa a carga diferida**: antes era eager a través de MapScreen; ahora es lazy, y el eager bajó a 138276 B (CSS 89788 B). El tope de 168500 B quedó por tanto muy holgado.
- **Segunda ronda** (5e04b5f): el colisionador no leía las etiquetas porque `Html` se renderiza de forma asíncrona y la ref era null al registrarse; ahora lee las etiquetas cuando se montan. Re-revisión: APPROVE.
- **Tercera ronda** (555f948): el usuario vio que aún había cosas marrones (calles y lo que está sobre el edificio). Techos, calles y miniaturas de tareas siguen el tema; eager 138912 B. Las calles de espresso quedan algo más claras.
- **Cuarta ronda** (b2d042a): minimapa neutro, instancias de tareas, visor, brillos y `roadDim` temáticos, verificado por grep.
- **Panel de Lumi** (30a8f5a): el usuario vio el modal quedar por detrás y a Lumi demasiado estática; el panel ahora mide su ancla, elige el lado con más espacio y limita `maxHeight` para caber siempre en la ventana.
- Fuera de esta fase (Fase 22): que Lumi comente lo que pasa en cada pantalla con reglas, que los errores (CI, tareas, tests, conflictos) se puedan mandar a un agente y un modo automático configurable que se para en «esperando tu aprobación».

