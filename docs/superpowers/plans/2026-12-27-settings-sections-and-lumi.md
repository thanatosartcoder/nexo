# Ajustes por secciones y Lumi: plan de implementación

> **Para agentes:** SUB-SKILL OBLIGATORIA: usa superpowers:subagent-driven-development (recomendada) o superpowers:executing-plans para ejecutar este plan tarea a tarea. Los pasos usan casillas (`- [ ]`) para el seguimiento.

**Objetivo:**
- Dividir Ajustes en 7 secciones con un menú vertical.
- Añadir a Lumi, un pulpo SVG en la interfaz y en 3D en la ciudad. Aparece como compañero en la barra superior, como globos para los eventos importantes, en las pantallas vacías y en la ciudad.

**Arquitectura:**
- **Lumi es solo de escritorio.** No hace falta nada nuevo en el core: lo único que cambia fuera del escritorio es un campo opcional `mascot` en `HubSettings`, que ya se guarda con la mezcla genérica de `settings.update`.
- **Partes puras y testeables:** el ánimo (`lumiMood`), la cola de globos (`lumiBubbles`), la posición en la ciudad (`lumiSpot`) y la sección de Ajustes recordada.
- **Componentes:** el SVG `<Lumi>` y `<EmptyState>` van en el chunk principal; `Lumi3D` va en el chunk lazy de la ciudad.

**Stack:** React 19, Zustand 5, Vite 8, Tailwind (solo clases ya existentes), @react-three/fiber + drei + three (ya presentes), Vitest (entorno node, `renderToString` para los tests de render).

**Spec:** `docs/superpowers/specs/2026-12-27-settings-sections-and-lumi-design.md`

## Restricciones globales

- **Idioma:** código, comentarios y commits en inglés; la documentación interna en español. El nombre visible de la app es «Nexo».
- **Commits:** cada commit termina exactamente con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **CSS:**
  - ≤ 90 kB; hoy está en 89.22 kB.
  - No se añaden clases nuevas de Tailwind ni CSS global. Antes de usar un token de clase, búscalo con grep en `apps/desktop/src` o en `packages/ui/src`.
  - Tailwind escanea los strings del JS: no pongas palabras que coincidan con utilidades de Tailwind dentro de strings que no sean `className`.
  - Los anchos y transformaciones dinámicos van con `style={{…}}` en línea.
  - Las animaciones de Lumi viven en el `<style>` de `<LumiStyles />`, con keyframes con el prefijo `lumi-`. No van en el CSS global.
- **JS:**
  - El chunk index debe quedar en ≤ 450 kB; hoy está en 153.64 kB. El SVG de Lumi y la cola de globos pueden sumar como mucho +10 kB al index.
  - `Lumi3D` va solo en el chunk lazy de la ciudad.
  - `grep -c ZodError` sobre el chunk index tiene que dar 0.
- **Rendimiento:**
  - Selectores de Zustand estables: ningún selector devuelve un objeto o un array nuevo; se deriva con `useMemo`.
  - Sin `backdrop-blur` nuevo.
  - Pasar el checklist de `docs/PERFORMANCE.md`.
- **i18n:**
  - Todos los textos visibles van por `t()`, con entradas en `apps/desktop/src/i18n/es.ts` y en `en.ts` con la misma forma.
  - `node apps/desktop/scripts/check-i18n.mjs` tiene que dar 0.
- **No tocar:**
  - el `import` como valor de `ROLES` en `RulesTab.tsx`;
  - `~/.hub-ia`, `.hub/` ni las ramas `hub/*`.
- **Git y procesos:**
  - Nada de `git stash` a secas, y no ejecutar `pnpm app` (lo hace el controlador).
  - Antes de cada commit, `git status -sb` debe mostrar `feat/phase-20-settings-lumi`, no un HEAD suelto.
- **Gate antes de cada commit:**
  - `pnpm turbo run typecheck test --filter=@hub/desktop...`;
  - si la tarea toca `packages/`, también los paquetes afectados.

## Mapa de archivos

| Archivo | Responsabilidad |
|---|---|
| `apps/desktop/src/screens/settings/sections.ts` | ids, iconos, claves i18n y orden de las 7 secciones; leer y escribir la sección recordada |
| `apps/desktop/src/screens/settings/SettingsScreen.tsx` | contenedor: menú vertical o pestañas y la sección activa |
| `apps/desktop/src/screens/settings/{General,Routing,LocalAi,Providers,Code,Workspaces,Integrations}Section.tsx` | los bloques actuales, movidos sin cambios |
| `apps/desktop/src/screens/settings/shared.tsx` | `Section` y los helpers comunes que hoy están dentro de `SettingsScreen.tsx` |
| `apps/desktop/src/components/lumi/Lumi.tsx` | el SVG `<Lumi>` |
| `apps/desktop/src/components/lumi/LumiStyles.tsx` | el `<style>` con los keyframes `lumi-*` y la media query de movimiento reducido |
| `apps/desktop/src/components/lumi/poses.tsx` | los accesorios de las 6 poses |
| `apps/desktop/src/state/lumi.ts` | `lumiMood()`, `allChainsExhausted()` y `tentacleAgents()` |
| `apps/desktop/src/state/lumiBubbles.ts` | la cola de globos (funciones puras) |
| `apps/desktop/src/state/lumiEvents.ts` | de evento del hub a globo (función pura) |
| `apps/desktop/src/components/lumi/LumiCompanion.tsx` | Lumi en la barra superior, el globo y el panel |
| `apps/desktop/src/components/EmptyState.tsx` | la pantalla vacía con Lumi |
| `apps/desktop/src/city/lumiSpot.ts` | dónde va el estanque (función pura) |
| `apps/desktop/src/city/Lumi3D.tsx` | Lumi en 3D, el estanque y las bolas de luz |
| `apps/desktop/src/state/store.ts` | `openSettings`, `settingsSection` y el slice de Lumi (`lumiBubbles`, `lumiFlash`, `lumiHistory`) |
| `packages/shared/src/types.ts` | `HubSettings.mascot?: boolean` |

---

### Tarea 1: Ajustes por secciones

**Archivos:**
- Crear: `apps/desktop/src/screens/settings/sections.ts`, `sections.test.ts`, `SettingsScreen.tsx`, `shared.tsx`, y las siete `*Section.tsx` en `apps/desktop/src/screens/settings/`.
- Borrar: `apps/desktop/src/screens/SettingsScreen.tsx`. Su contenido se mueve.
- Modificar:
  - `apps/desktop/src/App.tsx`, el import de `SettingsScreen` (línea ~222);
  - `apps/desktop/src/state/store.ts`, para añadir `settingsSection` y `openSettings`;
  - las llamadas `setSection('settings')` en `screens/TasksScreen.tsx:254`, `components/TopBar.tsx:377,664,830` y `components/DoctorModal.tsx:358`;
  - `apps/desktop/src/i18n/es.ts` y `en.ts`, en `settings.sections.*`.

**Interfaces:**
- Produce:
  - `type SettingsSection = 'general' | 'routing' | 'local' | 'providers' | 'code' | 'workspaces' | 'integrations'`;
  - `SETTINGS_SECTIONS: readonly { id: SettingsSection; label: MessageKey; icon: LucideIcon }[]`;
  - `readSettingsSection(storage?: Pick<Storage,'getItem'>): SettingsSection`;
  - `writeSettingsSection(s: SettingsSection, storage?: Pick<Storage,'setItem'>): void`;
  - en el store, `settingsSection: SettingsSection` y `openSettings(section?: SettingsSection): void`.
- La Tarea 2 necesita la sección `general` para colocar ahí el interruptor «Lumi».

- [ ] **Paso 1: escribir el test que falla.** Archivo `apps/desktop/src/screens/settings/sections.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { SETTINGS_SECTIONS, SETTINGS_SECTION_KEY, readSettingsSection, writeSettingsSection } from './sections';

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe('settings sections', () => {
  it('lists the seven sections in order', () => {
    expect(SETTINGS_SECTIONS.map((s) => s.id)).toEqual(['general', 'routing', 'local', 'providers', 'code', 'workspaces', 'integrations']);
  });
  it('defaults to general and remembers the last one', () => {
    const s = mem();
    expect(readSettingsSection(s)).toBe('general');
    writeSettingsSection('local', s);
    expect(s.getItem(SETTINGS_SECTION_KEY)).toBe('local');
    expect(readSettingsSection(s)).toBe('local');
  });
  it('ignores unknown stored values and storage errors', () => {
    const s = mem();
    s.setItem(SETTINGS_SECTION_KEY, 'nope');
    expect(readSettingsSection(s)).toBe('general');
    expect(readSettingsSection({ getItem: () => { throw new Error('denied'); } })).toBe('general');
  });
});
```

- [ ] **Paso 2: ejecutarlo y comprobar que falla.**
  - Comando: `pnpm --filter @hub/desktop exec vitest run src/screens/settings/sections.test.ts`.
  - Esperado: FAIL, «Cannot find module './sections'».

- [ ] **Paso 3: escribir `sections.ts`.**

```ts
import { Bot, Code2, Cpu, FolderKanban, Plug, Route, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import type { MessageKey } from '../../i18n';

export type SettingsSection = 'general' | 'routing' | 'local' | 'providers' | 'code' | 'workspaces' | 'integrations';
export const SETTINGS_SECTION_KEY = 'nexo.settings.section';

export const SETTINGS_SECTIONS: readonly { id: SettingsSection; label: MessageKey; icon: LucideIcon }[] = [
  { id: 'general', label: 'settings.sections.general', icon: SlidersHorizontal },
  { id: 'routing', label: 'settings.sections.routing', icon: Route },
  { id: 'local', label: 'settings.sections.local', icon: Cpu },
  { id: 'providers', label: 'settings.sections.providers', icon: Bot },
  { id: 'code', label: 'settings.sections.code', icon: Code2 },
  { id: 'workspaces', label: 'settings.sections.workspaces', icon: FolderKanban },
  { id: 'integrations', label: 'settings.sections.integrations', icon: Plug },
];

const IDS = new Set<string>(SETTINGS_SECTIONS.map((s) => s.id));
const browser = (): Storage | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage);

export function readSettingsSection(storage: Pick<Storage, 'getItem'> | undefined = browser()): SettingsSection {
  try {
    const v = storage?.getItem(SETTINGS_SECTION_KEY);
    return v && IDS.has(v) ? (v as SettingsSection) : 'general';
  } catch {
    return 'general';
  }
}

export function writeSettingsSection(s: SettingsSection, storage: Pick<Storage, 'setItem'> | undefined = browser()): void {
  try {
    storage?.setItem(SETTINGS_SECTION_KEY, s);
  } catch {
    /* private mode: not remembered */
  }
}
```

  Añade a `es.ts`, dentro de `settings`, la clave `sections: { general: 'General', routing: 'Modelos y enrutado', local: 'IA local', providers: 'Proveedores', code: 'Código y git', workspaces: 'Workspaces', integrations: 'Integraciones', navAria: 'Secciones de ajustes' }`. Añade la misma forma a `en.ts`: `General`, `Models & routing`, `Local AI`, `Providers`, `Code & git`, `Workspaces`, `Integrations`, `Settings sections`. Comprueba que los iconos existen en `lucide-react` (`node -e "console.log(Object.keys(require('lucide-react')).filter(k=>['Bot','Code2','Cpu','FolderKanban','Plug','Route','SlidersHorizontal'].includes(k)))"`) y cambia cualquiera que falte por uno que sí exista.

- [ ] **Paso 4: ejecutar el test y comprobar que pasa.** El mismo comando. Esperado: PASS (3 tests).

- [ ] **Paso 5: añadir `openSettings` al store, con su test.** Añade a `apps/desktop/src/state/store.ts`:
  - en `HubState`: `settingsSection: SettingsSection;` y `openSettings: (section?: SettingsSection) => void;`;
  - en el estado inicial: `settingsSection: readSettingsSection(),`;
  - la acción:

```ts
  openSettings: (section) => {
    const next = section ?? get().settingsSection;
    writeSettingsSection(next);
    set({ section: 'settings', settingsSection: next });
  },
```

  Test en `apps/desktop/src/state/openSettings.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { useHub } from './store';

describe('openSettings', () => {
  it('opens settings on the given section and keeps it', () => {
    useHub.getState().openSettings('local');
    expect(useHub.getState().section).toBe('settings');
    expect(useHub.getState().settingsSection).toBe('local');
    useHub.getState().setSection('tasks');
    useHub.getState().openSettings();
    expect(useHub.getState().settingsSection).toBe('local');
  });
});
```

  Ejecuta `pnpm --filter @hub/desktop exec vitest run src/state/openSettings.test.ts`. Esperado: PASS. Si importar el store en node falla por `localStorage`, ya está cubierto, porque `readSettingsSection` aguanta que no haya almacenamiento.

- [ ] **Paso 6: mover los bloques.** Crea `screens/settings/shared.tsx` con `Section` (hoy en `SettingsScreen.tsx:22`) y con cualquier helper o componente que usen varias secciones (`ModelSelect`, `LocalAiSection`, `OpenCodeSection`, `WorkspaceProfilesSection`, etc.). Mueve cada bloque `<Section …>` del `return` actual (líneas ~651-1228) a su archivo, según esta tabla:

| Archivo | Bloques (título actual) |
|---|---|
| `GeneralSection.tsx` | «Idioma / Language», «Gradiente de fondo», «Notificaciones y barra de menús» |
| `RoutingSection.tsx` | «Tabla de asignación», «Cambio de suscripción», «Presupuesto para trabajo automático», «Clasificador», «Precios equivalentes» |
| `LocalAiSection.tsx` | «IA local» (el `LocalAiSection` actual) |
| `ProvidersSection.tsx` | «CLIs instalados y sesión», «Modelos de OpenCode» |
| `CodeSection.tsx` | «Código y git», «Comandos permitidos», «Grafo de código» |
| `WorkspacesSection.tsx` | «Perfiles de workspace» |
| `IntegrationsSection.tsx` | «Integraciones · Importar tickets» |

  Reglas para mover:
  - Cada sección recibe por props `settings: HubSettings` y lo que hoy saca del ámbito de `SettingsScreen`, como `models` y `send`. Mejor aún, cada sección lee el store con los mismos selectores estables que tiene hoy.
  - Los JSX, las clases y las claves i18n se copian tal cual.
  - Si un bloque no aparece en la tabla, va a la sección que mejor encaje y lo apuntas en el informe.
  - El estado local que hoy vive en `SettingsScreen` y solo usa un bloque se muda con ese bloque.

- [ ] **Paso 7: escribir el contenedor `screens/settings/SettingsScreen.tsx`.**

```tsx
import { useEffect, useRef } from 'react';
import { useHub } from '../../state/store';
import { useT } from '../../i18n';
import { cx, Glass } from '../../components/primitives';
import { SETTINGS_SECTIONS, type SettingsSection } from './sections';
// …import the seven sections

const BODY: Record<SettingsSection, () => JSX.Element> = { general: GeneralSection, routing: RoutingSection, local: LocalAiSection, providers: ProvidersSection, code: CodeSection, workspaces: WorkspacesSection, integrations: IntegrationsSection };

export function SettingsScreen() {
  const t = useT();
  const active = useHub((s) => s.settingsSection);
  const open = useHub((s) => s.openSettings);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => scroller.current?.scrollTo({ top: 0 }), [active]);
  const onKey = (e: React.KeyboardEvent) => {
    const i = SETTINGS_SECTIONS.findIndex((s) => s.id === active);
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? SETTINGS_SECTIONS.length - 1 : -1;
    if (to < 0 || to >= SETTINGS_SECTIONS.length) return;
    e.preventDefault();
    open(SETTINGS_SECTIONS[to]!.id);
    document.getElementById(`settings-tab-${SETTINGS_SECTIONS[to]!.id}`)?.focus();
  };
  const Body = BODY[active];
  // Layout: keep the existing "settings unavailable" early return from the old file here.
  return (/* nav (role=tablist, aria-orientation=vertical, aria-label=t('settings.sections.navAria'), onKeyDown=onKey)
             + panel (role=tabpanel, aria-labelledby) containing <Body /> */);
}
```

  - **Botones del menú:** cada uno es `role="tab"`, con `id={`settings-tab-${id}`}`, `aria-selected`, `tabIndex={selected ? 0 : -1}`, y llama a `open(id)` al hacer clic. Muestra el icono (tamaño 16) y `t(label)`.
  - **Estilos:** solo clases que ya existen. Para el botón, copia las cadenas de clases del ítem de `IconRail.tsx` y de las píldoras activas de `TopBar.tsx` (`border-cta/60 bg-cta/10 text-text`, `hover:bg-glass-hover`, `text-text-2`).
  - **Ventana estrecha:** el menú es una columna de unos 200 px (la clase `w-48` ya existe). Por debajo de unos 900 px, usa una fila horizontal con scroll, con las variantes responsive `md:`/`lg:` que ya existan en el repo; busca `md:flex-col` y `lg:grid-cols` con grep. Si no existe ninguna variante adecuada, usa un `ResizeObserver` sobre el contenedor y un `style` en línea con `flexDirection`.

- [ ] **Paso 8: cambiar las llamadas a `setSection('settings')`.**

| Llamada | Cambio |
|---|---|
| `TasksScreen.tsx:254` | `openSettings('providers')` si el aviso es de un CLI; si no, `openSettings()` |
| `TopBar.tsx:377` | lee la línea; usa `routing` si viene de la cuota y `providers` si viene de los CLIs |
| `TopBar.tsx:664` | igual que la anterior |
| `TopBar.tsx:830` | igual que la anterior |
| `DoctorModal.tsx:358` | según la comprobación: `local.*` → `'local'`; `cli.*`/`session.*` → `'providers'`; `routing.*` → `'routing'`; el resto → sin argumento |

  Cambia también el import en `App.tsx` a `./screens/settings/SettingsScreen`.

  Paleta de comandos (spec §3.2): busca con grep `'settings'` en `components/CommandPalette.tsx` y en `components/paletteSearch.ts`. Si ya hay entradas que llevan a Ajustes, cámbialas por `openSettings(<sección>)` con la sección de cada entrada. Si no hay ninguna, no añadas nada.

- [ ] **Paso 9: pasar el gate.**
  - `pnpm turbo run typecheck test --filter=@hub/desktop...` → todo en verde;
  - `pnpm --filter @hub/desktop build` → CSS ≤ 90 kB e index sin crecer más de ~2 kB;
  - `grep -c ZodError` sobre `dist/assets/index-*.js` → 0;
  - `node scripts/check-i18n.mjs` → 0.

- [ ] **Paso 10: commit.**

```bash
git add -A apps/desktop/src
git commit -m "feat(desktop): split settings into seven sections with a vertical nav

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 2: el componente `<Lumi>`, `<LumiStyles>` y el interruptor «Lumi»

**Archivos:**
- Crear: `apps/desktop/src/components/lumi/Lumi.tsx`, `LumiStyles.tsx`, `poses.tsx` y `Lumi.test.tsx`.
- Modificar:
  - `packages/shared/src/types.ts`: `HubSettings.mascot?: boolean`;
  - `apps/desktop/src/screens/settings/GeneralSection.tsx`, para añadir el interruptor;
  - `apps/desktop/src/App.tsx`, para montar `<LumiStyles />`;
  - `es.ts`/`en.ts`, con las claves `lumi.*` y `settings.mascot.*`.

**Interfaces:**
- Consume: `SettingsSection 'general'` (Tarea 1).
- Produce:
  - `type LumiMood = 'idle' | 'working' | 'success' | 'error' | 'sleeping'`;
  - `type LumiPose = 'default' | 'notebook' | 'fishing' | 'sandcastle' | 'drawing' | 'reading' | 'trophy'`;
  - `type LumiSize = 'sm' | 'md' | 'lg'`;
  - `<Lumi mood agents? size pose? label />`, con `agents?: Provider[]` (como máximo 8);
  - `<LumiStyles />`;
  - el hook `useMascotEnabled(): boolean`, que devuelve `settings?.mascot !== false`.

- [ ] **Paso 1: escribir el test que falla.** Archivo `apps/desktop/src/components/lumi/Lumi.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Lumi } from './Lumi';
import { providerColor } from '@hub/ui';

const html = (p: Parameters<typeof Lumi>[0]) => renderToString(<Lumi {...p} />);

describe('<Lumi>', () => {
  it('is an accessible image with the given label', () => {
    const out = html({ mood: 'idle', size: 'md', label: 'Lumi: idle' });
    expect(out).toContain('role="img"');
    expect(out).toContain('aria-label="Lumi: idle"');
  });
  it('renders every mood and size', () => {
    for (const mood of ['idle', 'working', 'success', 'error', 'sleeping'] as const)
      for (const size of ['sm', 'md', 'lg'] as const)
        expect(html({ mood, size, label: 'x' })).toContain(`data-mood="${mood}"`);
  });
  it('lights one tentacle per agent in its provider colour, at most eight', () => {
    const out = html({ mood: 'working', size: 'md', label: 'x', agents: ['local', 'opencode'] });
    expect(out).toContain(providerColor.local);
    expect(out).toContain(providerColor.opencode);
    const many = html({ mood: 'working', size: 'md', label: 'x', agents: Array(12).fill('claude') });
    expect((many.match(/data-tentacle="lit"/g) ?? []).length).toBe(8);
  });
  it('draws suckers only above sm and a pose accessory only at lg', () => {
    expect(html({ mood: 'idle', size: 'sm', label: 'x' })).not.toContain('data-sucker');
    expect(html({ mood: 'idle', size: 'md', label: 'x' })).toContain('data-sucker');
    expect(html({ mood: 'idle', size: 'md', label: 'x', pose: 'fishing' })).not.toContain('data-pose="fishing"');
    expect(html({ mood: 'idle', size: 'lg', label: 'x', pose: 'fishing' })).toContain('data-pose="fishing"');
  });
});
```

- [ ] **Paso 2: ejecutarlo y comprobar que falla.**
  - Comando: `pnpm --filter @hub/desktop exec vitest run src/components/lumi/Lumi.test.tsx`.
  - Esperado: FAIL (no encuentra el módulo).

- [ ] **Paso 3: escribir `Lumi.tsx`.** El arte sale del boceto aprobado (`mascots-axo-lumi-v2.html`, «Lumi»).
  - **ViewBox:** `0 0 100 90` en todos los tamaños. Los píxeles son `sm` 28, `md` 64 y `lg` 160 de ancho, con el alto en la misma proporción.
  - **Ids únicos:** los ids de los gradientes llevan el sufijo de `useId()`, porque puede haber varios Lumi en la página.

```tsx
import { useId } from 'react';
import type { Provider } from '@hub/shared';
import { providerColor } from '@hub/ui';
import { PoseAccessory } from './poses';

export type LumiMood = 'idle' | 'working' | 'success' | 'error' | 'sleeping';
export type LumiPose = 'default' | 'notebook' | 'fishing' | 'sandcastle' | 'drawing' | 'reading' | 'trophy';
export type LumiSize = 'sm' | 'md' | 'lg';

const PX: Record<LumiSize, number> = { sm: 28, md: 64, lg: 160 };
// Mantle gradients per mood (light, mid, dark), from the approved sketch.
const MANTLE: Record<LumiMood, [string, string, string]> = {
  idle: ['#b9c8ff', '#6d8cf0', '#34459c'],
  working: ['#b9c8ff', '#6d8cf0', '#34459c'],
  success: ['#c8ffe0', '#5fd394', '#22794a'],
  error: ['#ffb9b0', '#e06a5e', '#8e2f28'],
  sleeping: ['#c3c9d4', '#7f8899', '#444b58'],
};
const REST = '#4a63c4';
// Eight tentacle paths (from the head rim at y≈54-58 down to y≈82), left to right.
const TENTACLES = [
  'M30 50 q-16 8 -18 24', 'M34 54 q-12 12 -10 26', 'M40 57 q-6 14 -4 25', 'M46 58 q-2 14 -1 24',
  'M54 58 q2 14 1 24', 'M60 57 q6 14 4 25', 'M66 54 q12 12 10 26', 'M70 50 q16 8 18 24',
];
// Lit order: centre outwards, so 1-2 agents read clearly.
const LIT_ORDER = [3, 4, 2, 5, 1, 6, 0, 7];

export function Lumi({ mood, agents = [], size, pose = 'default', label }: { mood: LumiMood; agents?: Provider[]; size: LumiSize; pose?: LumiPose; label: string }) {
  const uid = useId().replace(/:/g, '');
  const lit = new Map<number, string>();
  agents.slice(0, 8).forEach((p, i) => lit.set(LIT_ORDER[i]!, providerColor[p] ?? REST));
  const [c0, c1, c2] = MANTLE[mood];
  const w = PX[size];
  const detailed = size !== 'sm';
  return (
    <svg role="img" aria-label={label} data-mood={mood} width={w} height={(w * 90) / 100} viewBox="0 0 100 90" className={`lumi lumi-${mood}`}>
      <defs>
        <radialGradient id={`lm-${uid}`} cx="38%" cy="28%" r="80%">
          <stop offset="0" stopColor={c0} /><stop offset=".5" stopColor={c1} /><stop offset="1" stopColor={c2} />
        </radialGradient>
      </defs>
      <g className="lumi-body" aria-hidden>
        {TENTACLES.map((d, i) => {
          const colour = lit.get(i);
          return (
            <g key={i} className={colour && mood === 'working' ? 'lumi-tentacle-active' : undefined}>
              <path d={d} stroke={colour ?? (mood === 'sleeping' ? '#5a6475' : REST)} strokeWidth={size === 'sm' ? 6 : 5} strokeLinecap="round" fill="none" data-tentacle={colour ? 'lit' : 'rest'} />
            </g>
          );
        })}
        {detailed && <Suckers />}
        <path d="M50 12 C72 12 80 30 77 42 C74 54 64 58 50 58 C36 58 26 54 23 42 C20 30 28 12 50 12Z" fill={`url(#lm-${uid})`} />
        {detailed && <ellipse cx="42" cy="22" rx="9" ry="4.5" fill="#fff" opacity=".3" />}
        {detailed && <g fill={c2} opacity=".35"><circle cx="64" cy="24" r="3" /><circle cx="70" cy="34" r="2" /><circle cx="33" cy="32" r="1.6" /></g>}
        <Face mood={mood} />
        {size === 'lg' && pose !== 'default' && <PoseAccessory pose={pose} />}
        {mood === 'success' && <Sparkles />}
        {mood === 'error' && <Ink />}
        {mood === 'sleeping' && <Zzz />}
      </g>
    </svg>
  );
}
```

  Escribe también estas piezas en el mismo archivo:
  - `Face`: ojos y boca por ánimo, según la tabla de la spec §4.2. Los ojos de `idle` llevan la clase `lumi-blink`.
  - `Suckers`: círculos pequeños `#8ea2ec` con el atributo `data-sucker` en los dos tentáculos exteriores.
  - `Sparkles`: tres círculos `#ffd27a` con la clase `lumi-rise`.
  - `Ink`: dos elipses `#141a24` con opacidad .7, abajo a la derecha.
  - `Zzz`: dos `<text>` «z» con la clase `lumi-rise`.

  Las clases del grupo dan el movimiento: `lumi-idle .lumi-body` → `lumi-bob`, `lumi-error .lumi-body` → `lumi-shake`, y `.lumi-tentacle-active` → `lumi-sway`. No se usan clases de Tailwind dentro del SVG.

- [ ] **Paso 4: escribir `poses.tsx`.**
  - `PoseAccessory({ pose })` devuelve un `<g data-pose={pose}>` con formas sencillas, dentro del viewBox de 100×90:
    - **notebook:** un rectángulo `#f2e6c8` de 16×20 en un tentáculo, con tres líneas;
    - **fishing:** una línea de caña y un sedal hacia abajo, con un pez de dos formas;
    - **sandcastle:** tres rectángulos `#e3c27a` con almenas;
    - **drawing:** un trazo de tinta en curva, `#141a24` con opacidad .6;
    - **reading:** un libro abierto, dos rombos `#e9eefc`;
    - **trophy:** una copa `#ffd27a` con un pie.
  - Se dibuja delante de los tentáculos.

- [ ] **Paso 5: escribir `LumiStyles.tsx`.**

```tsx
// Mounted once in App when the mascot is enabled. A React <style>, not global CSS, so the CSS budget is untouched.
const CSS = `
@keyframes lumi-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}
@keyframes lumi-blink{0%,92%,100%{transform:scaleY(1)}95%{transform:scaleY(.1)}}
@keyframes lumi-sway{0%,100%{transform:rotate(-6deg)}50%{transform:rotate(6deg)}}
@keyframes lumi-shake{0%,100%{transform:translateX(0)}25%{transform:translateX(-1.5px)}75%{transform:translateX(1.5px)}}
@keyframes lumi-rise{0%{transform:translateY(0);opacity:0}30%{opacity:1}100%{transform:translateY(-18px);opacity:0}}
.lumi .lumi-blink{transform-box:fill-box;transform-origin:center;animation:lumi-blink 4s infinite}
.lumi-idle .lumi-body,.lumi-working .lumi-body,.lumi-success .lumi-body{animation:lumi-bob 3.2s ease-in-out infinite}
.lumi-error .lumi-body{animation:lumi-shake .35s linear infinite}
.lumi .lumi-tentacle-active{transform-box:fill-box;transform-origin:50% 0%;animation:lumi-sway 1.8s ease-in-out infinite}
.lumi .lumi-rise{animation:lumi-rise 2.4s ease-out infinite}
@media (prefers-reduced-motion: reduce){.lumi *,.lumi{animation:none!important}}
`;
export function LumiStyles() {
  return <style>{CSS}</style>;
}
```

  Añade a `check-i18n` una excepción para este archivo si marca el CSS como texto. Hazlo con el mecanismo de ignorar que ya exista; busca `i18n-ignore` con grep.

- [ ] **Paso 6: escribir el interruptor y `useMascotEnabled`.**
  - En `packages/shared/src/types.ts`, dentro de `HubSettings`, añade: `/** Lumi, the mascot (Fase 20). Undefined = on. */ mascot?: boolean;`.
  - En `Lumi.tsx`, exporta `export function useMascotEnabled(): boolean { return useHub((s) => s.settings?.mascot !== false); }`. Si el store llama a los ajustes de otra forma, búscala con grep `settings:` en `store.ts`.
  - En `GeneralSection.tsx`, añade un bloque nuevo `<Section title={t('settings.mascot.title')} hint={t('settings.mascot.hint')}>` con un `<Lumi size="md" mood="idle" label={t('lumi.aria.idle')} />` de muestra y un interruptor. Copia el patrón de los toggles de notificaciones de la sección «Notificaciones y barra de menús», que guardan con `send({ c: 'settings.update', patch: { notifications: … } })`. Este interruptor envía `patch: { mascot: next }`.
  - Textos en es:
    - `settings.mascot.title`: «Lumi, la mascota»;
    - `settings.mascot.hint`: «Lumi te acompaña en la barra superior, anuncia lo importante y vive en la ciudad. Si la apagas, los avisos vuelven a ser notificaciones normales.»;
    - `settings.mascot.toggle`: «Mostrar a Lumi».
  - En en: «Lumi, the mascot», «Lumi keeps you company in the top bar, announces what matters and lives in the city. Turn it off and announcements go back to plain notifications.», «Show Lumi».
  - En `App.tsx`, dentro de `App`: `const mascot = useMascotEnabled();` y `{mascot && <LumiStyles />}`, junto a `<Toasts />`.
  - Añade `lumi.aria`: `{ idle: 'Lumi: sin tareas en marcha', working: 'Lumi: {n} agentes trabajando', success: 'Lumi: ¡hecho!', error: 'Lumi: algo falló', sleeping: 'Lumi: sin cuota, en pausa' }`. En en: `Lumi: nothing running`, `Lumi: {n} agents working`, `Lumi: done!`, `Lumi: something failed`, `Lumi: out of quota, paused`.

- [ ] **Paso 7: ejecutar el test y comprobar que pasa.** Comando: `pnpm --filter @hub/desktop exec vitest run src/components/lumi/Lumi.test.tsx`. Esperado: PASS (4 tests).

- [ ] **Paso 8: pasar el gate.** El mismo que en la Tarea 1, y añade `--filter=@hub/shared...` al comando de turbo.

- [ ] **Paso 9: commit.** Mensaje: `feat(desktop): Lumi mascot SVG with five moods, poses and an on/off setting`, con el trailer.

---

### Tarea 3: el ánimo de Lumi y la cola de globos (lógica pura)

**Archivos:**
- Crear: `apps/desktop/src/state/lumi.ts`, `lumi.test.ts`, `lumiBubbles.ts`, `lumiBubbles.test.ts`, `lumiEvents.ts` y `lumiEvents.test.ts`.

**Interfaces:**
- Consume:
  - `LumiMood` (Tarea 2);
  - `RoutePreview` y `HubEvent` de `@hub/shared`;
  - `Task` y `PrSummary` de `@hub/shared`;
  - `NotificationPrefs`.
- Produce:
  - `LUMI_FLASH_MS = 4000`, `LUMI_BUBBLE_MS = 5000` y `LUMI_QUEUE_MAX = 5`;
  - `allChainsExhausted(preview: RoutePreview[]): boolean`;
  - `tentacleAgents(tasks: Task[]): Provider[]`;
  - `lumiMood(x: { running: number; flash?: { mood: 'success' | 'error'; until: number }; exhausted: boolean; now: number }): LumiMood`;
  - `interface LumiBubble { id: number; mood: LumiMood; text: UiText; target?: LumiTarget; kind: NotificationKind; at: number }`;
  - `type LumiTarget = { type: 'task'; taskId: string } | { type: 'pr'; number: number } | { type: 'quotas' }`;
  - `interface BubbleQueue { current?: LumiBubble; shownAt?: number; pausedAt?: number; queue: LumiBubble[] }`;
  - `enqueue(q, b): BubbleQueue`, `tick(q, now): BubbleQueue`, `pause(q, now)` y `resume(q, now)`;
  - `bubbleFor(e: HubEvent, ctx: { tasks: Task[]; prevPrs: PrSummary[]; prevExhausted: boolean; preview?: RoutePreview[]; prefs?: NotificationPrefs }): Omit<LumiBubble, 'id' | 'at'> | undefined`.

- [ ] **Paso 1: escribir los tests que fallan.** Archivo `apps/desktop/src/state/lumi.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { allChainsExhausted, lumiMood, tentacleAgents } from './lumi';

const step = (model: string, code?: string) => ({ model, ...(code ? { skipped: { code, params: {}, message: code } } : {}) });

describe('lumiMood', () => {
  it('flash wins while it lasts, then falls back', () => {
    expect(lumiMood({ running: 2, flash: { mood: 'error', until: 10 }, exhausted: false, now: 5 })).toBe('error');
    expect(lumiMood({ running: 2, flash: { mood: 'error', until: 10 }, exhausted: false, now: 10 })).toBe('working');
  });
  it('sleeps only when every chain is out of quota and nothing runs', () => {
    expect(lumiMood({ running: 0, exhausted: true, now: 0 })).toBe('sleeping');
    expect(lumiMood({ running: 1, exhausted: true, now: 0 })).toBe('working');
    expect(lumiMood({ running: 0, exhausted: false, now: 0 })).toBe('idle');
  });
});

describe('allChainsExhausted', () => {
  it('is true only when no row is chosen and every step is a quota skip', () => {
    expect(allChainsExhausted([])).toBe(false);
    expect(allChainsExhausted([{ key: 'default', steps: [step('a', 'router.skip.session'), step('b', 'router.skip.weekly')] }])).toBe(true);
    expect(allChainsExhausted([{ key: 'default', steps: [step('a', 'router.skip.session')], chosen: 'b' }])).toBe(false);
    expect(allChainsExhausted([{ key: 'default', steps: [step('a', 'router.skip.offline')] }])).toBe(false);
  });
});

describe('tentacleAgents', () => {
  it('lists running tasks by start time, at most eight', () => {
    const task = (id: string, provider: string, status: string, startedAt: string) => ({ id, status, startedAt, model: { provider, model: 'm', label: 'm' } }) as never;
    const tasks = [task('1', 'claude', 'running', '2'), task('2', 'local', 'running', '1'), task('3', 'gemini', 'review', '0')];
    expect(tentacleAgents(tasks)).toEqual(['local', 'claude']);
    expect(tentacleAgents(Array.from({ length: 10 }, (_, i) => task(String(i), 'opencode', 'running', String(i)))).length).toBe(8);
  });
});
```

  Antes de escribirlo, comprueba el campo de inicio de `Task` en `packages/shared/src/types.ts` (busca `startedAt`, o si no existe `createdAt`/`updatedAt`) y la forma real de `Msg`. Ajusta los datos del test a lo que haya; el comportamiento que se prueba no cambia.

  Archivo `apps/desktop/src/state/lumiBubbles.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { LUMI_BUBBLE_MS, LUMI_QUEUE_MAX, enqueue, pause, resume, tick, type BubbleQueue, type LumiBubble } from './lumiBubbles';

const b = (id: number): LumiBubble => ({ id, mood: 'success', text: `b${id}`, kind: 'workflowFinished', at: 0 });
const empty: BubbleQueue = { queue: [] };

describe('bubble queue', () => {
  it('shows one at a time, in order, for LUMI_BUBBLE_MS', () => {
    let q = enqueue(enqueue(empty, b(1)), b(2));
    q = tick(q, 0);
    expect(q.current?.id).toBe(1);
    q = tick(q, LUMI_BUBBLE_MS - 1);
    expect(q.current?.id).toBe(1);
    q = tick(q, LUMI_BUBBLE_MS);
    expect(q.current?.id).toBe(2);
    q = tick(q, 2 * LUMI_BUBBLE_MS);
    expect(q.current).toBeUndefined();
  });
  it('pauses while hovered', () => {
    let q = tick(enqueue(empty, b(1)), 0);
    q = pause(q, 1000);
    q = tick(q, 9000);
    expect(q.current?.id).toBe(1);
    q = resume(q, 9000);
    q = tick(q, 9000 + LUMI_BUBBLE_MS - 1000 - 1);
    expect(q.current?.id).toBe(1);
    q = tick(q, 9000 + LUMI_BUBBLE_MS - 1000);
    expect(q.current).toBeUndefined();
  });
  it('keeps at most LUMI_QUEUE_MAX waiting, dropping the oldest', () => {
    let q: BubbleQueue = empty;
    for (let i = 1; i <= LUMI_QUEUE_MAX + 2; i++) q = enqueue(q, b(i));
    expect(q.queue.map((x) => x.id)).toEqual([3, 4, 5, 6, 7]);
  });
});
```

  Archivo `apps/desktop/src/state/lumiEvents.test.ts`. Cubre:
  - `workflow.finished` → `success`, apuntando a la tarea, con `kind: 'workflowFinished'`;
  - `notice` con `code: 'tests.failed'` → `error`;
  - `switch.confirmed` → `working`, con el texto que nombra el nuevo modelo cuando hay `proposal` en el contexto;
  - `routing.preview` que pasa de no agotado a agotado → `sleeping`, apuntando a quotas; si ya estaba agotado, `undefined`;
  - `pr.actionResult` con `action: 'merge'`, `ok: true` → `success`, apuntando al PR;
  - `pr.listed` en el que un PR que antes no tenía checks fallidos ahora tiene uno con `conclusion: 'failure'` → `error`;
  - cualquier evento cuya preferencia esté a `false` en `prefs` → `undefined`;
  - eventos no relacionados (`task.updated` y similares) → `undefined`.

  Escribe un `it` por cada caso, con objetos mínimos y `as never` donde haga falta.

- [ ] **Paso 2: ejecutarlos y comprobar que fallan.** Comando: `pnpm --filter @hub/desktop exec vitest run src/state/lumi.test.ts src/state/lumiBubbles.test.ts src/state/lumiEvents.test.ts`. Esperado: FAIL (faltan los módulos).

- [ ] **Paso 3: escribir `lumi.ts`.**

```ts
import type { Provider, RoutePreview, Task } from '@hub/shared';
import type { LumiMood } from '../components/lumi/Lumi';

export const LUMI_FLASH_MS = 4000;
const QUOTA_SKIPS = new Set(['router.skip.session', 'router.skip.weekly']);

export function allChainsExhausted(preview: RoutePreview[]): boolean {
  return preview.length > 0 && preview.every((r) => !r.chosen && r.steps.length > 0 && r.steps.every((s) => !!s.skipped && QUOTA_SKIPS.has(s.skipped.code)));
}

export function tentacleAgents(tasks: Task[]): Provider[] {
  return tasks
    .filter((t) => t.status === 'running')
    .sort((a, b) => String(a.startedAt ?? '').localeCompare(String(b.startedAt ?? '')))
    .slice(0, 8)
    .map((t) => t.model.provider);
}

export function lumiMood(x: { running: number; flash?: { mood: 'success' | 'error'; until: number }; exhausted: boolean; now: number }): LumiMood {
  if (x.flash && x.now < x.flash.until) return x.flash.mood;
  if (x.exhausted && x.running === 0) return 'sleeping';
  return x.running > 0 ? 'working' : 'idle';
}
```

  Usa el campo de tiempo que comprobaste en el Paso 1.

- [ ] **Paso 4: escribir `lumiBubbles.ts`.**

```ts
import type { UiText } from './uiText';
import type { NotificationKind } from './notifications';
import type { LumiMood } from '../components/lumi/Lumi';

export const LUMI_BUBBLE_MS = 5000;
export const LUMI_QUEUE_MAX = 5;
export type LumiTarget = { type: 'task'; taskId: string } | { type: 'pr'; number: number } | { type: 'quotas' };
export interface LumiBubble { id: number; mood: LumiMood; text: UiText; target?: LumiTarget; kind: NotificationKind; at: number }
export interface BubbleQueue { current?: LumiBubble; shownAt?: number; pausedAt?: number; queue: LumiBubble[] }

export function enqueue(q: BubbleQueue, b: LumiBubble): BubbleQueue {
  const queue = [...q.queue, b];
  return { ...q, queue: queue.length > LUMI_QUEUE_MAX ? queue.slice(queue.length - LUMI_QUEUE_MAX) : queue };
}

export function tick(q: BubbleQueue, now: number): BubbleQueue {
  if (q.pausedAt !== undefined) return q;
  if (q.current && q.shownAt !== undefined && now - q.shownAt < LUMI_BUBBLE_MS) return q;
  const [next, ...rest] = q.queue;
  return next ? { current: next, shownAt: now, queue: rest } : { queue: [] };
}

export function pause(q: BubbleQueue, now: number): BubbleQueue {
  return q.current && q.pausedAt === undefined ? { ...q, pausedAt: now } : q;
}

export function resume(q: BubbleQueue, now: number): BubbleQueue {
  if (q.pausedAt === undefined || q.shownAt === undefined) return q;
  const { pausedAt: _p, ...rest } = q;
  return { ...rest, shownAt: q.shownAt + (now - q.pausedAt) };
}
```

  Comprueba que `UiText` y `NotificationKind` se exportan desde esas rutas. Si no, importa desde donde estén.

- [ ] **Paso 5: escribir `lumiEvents.ts`.** Es la función pura `bubbleFor(e, ctx)`. Mapeo:

| Evento | Ánimo | Destino | `kind` |
|---|---|---|---|
| `workflow.finished` | `success` | tarea | `workflowFinished` |
| `notice` con `e.msg.code === 'tests.failed'` | `error` | tarea, si el `notice` trae `taskId` | `testsFailed` |
| `switch.confirmed` | `working` | tarea | `quotaExhausted` |
| `routing.preview`, con `!ctx.prevExhausted && allChainsExhausted(e.preview)` | `sleeping` | quotas | `quotaExhausted` |
| `pr.actionResult`, con `e.action === 'merge' && e.ok && e.number !== undefined` | `success` | PR | `prOrCi` |
| `pr.listed`: el primer PR `OPEN` de `e.prs` con algún check fallido (`failure`, `timed_out`, `action_required`) que no lo tenía en `ctx.prevPrs` | `error` | PR | `prOrCi` |

  Textos de cada caso:
  - `workflow.finished`: `{ key: 'lumi.bubble.readyForReview', params: { title } }`, con `title` sacado de `ctx.tasks` por `e.taskId`; si no se encuentra, se usa `e.slug`.
  - `tests.failed`: `{ key: 'lumi.bubble.testsFailed', params: { title } }`.
  - `switch.confirmed`: `{ key: 'lumi.bubble.switched', params: { model: ctx.proposal?.to.label ?? '' } }`. Añade `proposal?: SwitchProposal` a `ctx`.
  - quotas: `{ key: 'lumi.bubble.allExhausted' }`.
  - PR mergeado: `{ key: 'lumi.bubble.prMerged', params: { n } }`.
  - CI fallido: `{ key: 'lumi.bubble.ciFailed', params: { n } }`.

  Al final, si `ctx.prefs?.[kind] === false`, devuelve `undefined`.

  Textos en es:
  - `lumi.bubble.readyForReview`: «"{title}" está lista para revisar»;
  - `testsFailed`: «"{title}" falló en las pruebas»;
  - `switched`: «Cambié a {model}: se acabó la cuota»;
  - `allExhausted`: «Sin cuota en toda la cadena; pauso hasta que vuelva»;
  - `prMerged`: «¡PR #{n} mergeado!»;
  - `ciFailed`: «El CI del PR #{n} falló».

  En en: `"{title}" is ready for review`, `"{title}" failed its tests`, `Switched to {model}: quota ran out`, `Out of quota on every step; pausing until it's back`, `PR #{n} merged!`, `CI failed on PR #{n}`.

  La spec decía «hasta las {time}». No hay una hora de reinicio fiable en `RoutePreview`, así que se usa el texto sin hora. Anótalo en el informe para el §11 de la spec.

- [ ] **Paso 6: ejecutar los tests y comprobar que pasan.** El mismo comando que en el Paso 2. Esperado: todo en PASS.

- [ ] **Paso 7: pasar el gate y hacer commit.** Mensaje: `feat(desktop): Lumi mood, bubble queue and event-to-bubble mapping`, con el trailer.

---

### Tarea 4: conectar a Lumi con el store

**Archivos:**
- Modificar: `apps/desktop/src/state/store.ts`.
- Test: `apps/desktop/src/state/lumiStore.test.ts`.

**Interfaces:**
- Consume:
  - de la Tarea 3: `bubbleFor`, `enqueue`, `tick`, `pause`, `resume`, `LUMI_FLASH_MS` y `allChainsExhausted`;
  - de la Tarea 2: `useMascotEnabled`, o leer `settings?.mascot`.
- Produce, en `HubState`:
  - `lumiBubbles: BubbleQueue`;
  - `lumiFlash?: { mood: 'success' | 'error'; until: number }`;
  - `lumiHistory: LumiBubble[]` (como máximo 5, el más reciente primero);
  - `lumiTick: (now: number) => void`, `lumiHover: (on: boolean, now: number) => void` y `lumiOpenTarget: (b: LumiBubble) => void`.

- [ ] **Paso 1: escribir el test que falla.** Archivo `apps/desktop/src/state/lumiStore.test.ts`:

```ts
import { beforeEach, describe, expect, it } from 'vitest';
import { useHub } from './store';

const finished = { t: 'workflow.finished', taskId: 't1', slug: 'add-login' } as never;

describe('Lumi store wiring', () => {
  beforeEach(() => useHub.setState({ toasts: [], lumiBubbles: { queue: [] }, lumiHistory: [], lumiFlash: undefined, settings: {} as never, tasks: [{ id: 't1', title: 'Add login', status: 'review', model: { provider: 'claude', model: 'm', label: 'm' } }] as never }));

  it('turns an important event into a bubble instead of a toast when the mascot is on', () => {
    useHub.getState().apply(finished);
    expect(useHub.getState().lumiBubbles.queue).toHaveLength(1);
    expect(useHub.getState().toasts.some((t) => JSON.stringify(t.text).includes('workflowFinished'))).toBe(false);
  });
  it('keeps the old toast when the mascot is off', () => {
    useHub.setState({ settings: { mascot: false } as never });
    useHub.getState().apply(finished);
    expect(useHub.getState().lumiBubbles.queue).toHaveLength(0);
    expect(useHub.getState().toasts.length).toBeGreaterThan(0);
  });
  it('showing a success or error bubble sets the flash and records history', () => {
    useHub.getState().apply(finished);
    useHub.getState().lumiTick(1000);
    expect(useHub.getState().lumiBubbles.current?.mood).toBe('success');
    expect(useHub.getState().lumiFlash).toEqual({ mood: 'success', until: 1000 + 4000 });
    expect(useHub.getState().lumiHistory[0]?.mood).toBe('success');
  });
});
```

  Ajusta los campos de `workflow.finished` y de `Task` a sus tipos reales.

- [ ] **Paso 2: ejecutarlo y comprobar que falla.** Comando: `pnpm --filter @hub/desktop exec vitest run src/state/lumiStore.test.ts`. Esperado: FAIL.

- [ ] **Paso 3: implementar la conexión en `store.ts`.**
  - Estado inicial: `lumiBubbles: { queue: [] }`, `lumiHistory: []`.
  - Al principio de `apply(e)`, antes del `switch`, calcula:

```ts
const mascotOn = get().settings?.mascot !== false;
const bubble = mascotOn
  ? bubbleFor(e, { tasks: get().tasks, prevPrs: get().prs, prevExhausted: allChainsExhausted(get().routePreview), proposal: get().proposal, prefs: get().settings?.notifications })
  : undefined;
if (bubble) set({ lumiBubbles: enqueue(get().lumiBubbles, { ...bubble, id: ++lumiSeq, at: Date.now() }) });
```

    Declara `let lumiSeq = 0` a nivel de módulo, junto a `toastSeq`.

  - En los `case` de esos eventos, envuelve **solo** el `pushToast` equivalente en `if (!bubble)`. Los efectos que no son toasts se quedan como están: `notifySystem` (las notificaciones del sistema siguen saliendo), `set(...)` y sonidos. Los casos son:
    - `workflow.finished`;
    - `notice` cuando `code === 'tests.failed'`;
    - `switch.confirmed`, el toast `undo`. Para no perder la acción de deshacer, el globo guarda `target: { type: 'task' }`, y el panel de la Tarea 5 muestra «Deshacer» para el globo de cambio. Mientras tanto, si `bubble` existe, el toast de deshacer **también** se muestra, para no perder la función. Anótalo en el informe.
    - `pr.actionResult` con merge ok;
    - en `pr.listed` y `routing.preview` no había toast.

  - Acciones nuevas:

```ts
lumiTick: (now) => {
  const before = get().lumiBubbles;
  const next = tick(before, now);
  if (next === before) return;
  const shown = next.current && next.current !== before.current ? next.current : undefined;
  set({
    lumiBubbles: next,
    ...(shown ? { lumiHistory: [shown, ...get().lumiHistory].slice(0, 5) } : {}),
    ...(shown && (shown.mood === 'success' || shown.mood === 'error') ? { lumiFlash: { mood: shown.mood, until: now + LUMI_FLASH_MS } } : {}),
  });
},
lumiHover: (on, now) => set({ lumiBubbles: on ? pause(get().lumiBubbles, now) : resume(get().lumiBubbles, now) }),
lumiOpenTarget: (b) => {
  if (b.target?.type === 'task') get().openTask(b.target.taskId);
  else if (b.target?.type === 'pr') { get().setSection('prs'); get().selectPr(b.target.number); }
  else if (b.target?.type === 'quotas') get().setSection('quotas');
},
```

- [ ] **Paso 4: ejecutar el test y comprobar que pasa.** El mismo comando. Esperado: PASS (3 tests). Ejecuta también toda la suite del escritorio para confirmar que los tests de toasts que ya existían siguen pasando.

- [ ] **Paso 5: pasar el gate y hacer commit.** Mensaje: `feat(desktop): route important events to Lumi bubbles when the mascot is on`, con el trailer.

---

### Tarea 5: Lumi en la barra superior, con globo y panel

**Archivos:**
- Crear: `apps/desktop/src/components/lumi/LumiCompanion.tsx`, `LumiPanel.tsx` y `LumiCompanion.test.tsx`.
- Modificar:
  - `apps/desktop/src/components/TopBar.tsx`, al principio del `<header>` (línea ~967);
  - `apps/desktop/src/i18n/es.ts` y `en.ts`, con las claves `lumi.panel.*` y `lumi.tooltip.*`.

**Interfaces:**
- Consume:
  - de la Tarea 2: `Lumi` y `useMascotEnabled`;
  - de la Tarea 3: `lumiMood` y `tentacleAgents`;
  - de la Tarea 4: `lumiTick`, `lumiHover` y `lumiOpenTarget`, más el estado `lumiBubbles`, `lumiFlash` y `lumiHistory`.
- Produce:
  - `<LumiCompanion />`;
  - `<LumiPanel onClose />`, que también usa la ciudad en la Tarea 7;
  - el hook `useLumiState(): { mood: LumiMood; agents: Provider[]; label: string }`.

- [ ] **Paso 1: escribir el test que falla.** Archivo `apps/desktop/src/components/lumi/LumiCompanion.test.tsx`. Usa `renderToString` con un estado del store preparado.
  - Con `settings: { mascot: false }` renderiza una cadena vacía.
  - Con dos tareas `running` renderiza un `<svg data-mood="working">`, el aria-label «Lumi: 2 agentes trabajando» y dos tentáculos encendidos.
  - Con `lumiBubbles.current` presente, renderiza el texto del globo con `role="status"`.

- [ ] **Paso 2: ejecutarlo y comprobar que falla.** Comando: `pnpm --filter @hub/desktop exec vitest run src/components/lumi/LumiCompanion.test.tsx`. Esperado: FAIL.

- [ ] **Paso 3: escribir `useLumiState` y `LumiCompanion.tsx`.**
  - **`useLumiState`:**
    - Usa selectores estables: `tasks`, `routePreview`, `lumiFlash`, más un estado `now` que se actualiza cada segundo solo mientras `lumiFlash` está vigente.
    - Calcula `agents = useMemo(() => tentacleAgents(tasks), [tasks])` y `exhausted = useMemo(() => allChainsExhausted(routePreview), [routePreview])`.
    - Pasa ambos a `lumiMood`.
    - La etiqueta sale de `t('lumi.aria.<mood>', { n: agents.length })`.
  - **`LumiCompanion`:**
    - Si `!useMascotEnabled()`, devuelve `null`.
    - Botón con `aria-haspopup="dialog"` y `aria-expanded`, que contiene `<Lumi size="sm" … />`.
    - Al pasar el ratón escala con `style={{ transform: hover ? 'scale(1.15)' : undefined, transition: 'transform .15s' }}`.
    - El `title` es el tooltip, con `t('lumi.tooltip.summary', { n, quota })`. `quota` es el texto de la cuota más usada de las ventanas `model === '*'`, o vacío si no hay.
    - Bajo el botón, si hay `lumiBubbles.current`, muestra el globo: un `<div role="status" aria-live="polite">` en posición absoluta debajo y a la derecha. Reutiliza las clases del popover de `TopBar.tsx:110`: `rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-1.5 shadow-2xl animate-[menu-in_.11s_ease-out]`. Dentro van un `<Lumi size="md">` con el ánimo del globo y `uiText(bubble.text)`.
    - Eventos del globo: `onMouseEnter`/`onMouseLeave` llaman a `lumiHover(true/false, Date.now())`, y `onClick` llama a `lumiOpenTarget(bubble)`.
    - Un `useEffect` llama a `lumiTick(Date.now())` cada 500 ms, pero solo mientras hay `current` o cola. Si no hay nada, no hay intervalo.
    - El clic en Lumi abre y cierra `<LumiPanel>`.
  - **Textos:**
    - es: `lumi.tooltip.summary` «{n} agentes trabajando · {quota}», `lumi.tooltip.idle` «Sin tareas en marcha».
    - en: «{n} agents working · {quota}», «Nothing running».

- [ ] **Paso 4: escribir `LumiPanel.tsx`.**
  - Popover con la misma cadena de clases que el menú de `TopBar.tsx:110`. Se cierra con Escape y con un clic fuera; copia el `useEffect` de `TopBar.tsx:~75-87`.
  - Secciones:
    1. `<Lumi size="md">` y la frase `t('lumi.aria.<mood>')`.
    2. Las tareas en marcha (`tasks.filter(running)`), cada una como botón con un punto de 8 px de color `providerColor[provider]` en `style`, el título y la etiqueta del modelo. Al hacer clic llama a `openTask`.
    3. Una barra pequeña por proveedor con la ventana `'*'` más alta. Reutiliza el componente de barra de `QuotasPanel.tsx` si se puede exportar sin tocar su aspecto; si no, un `div` con el ancho en `style`.
    4. `lumiHistory`: la hora (`toLocaleTimeString` con el locale de i18n) y el texto. Al hacer clic llama a `lumiOpenTarget`. Para el globo de cambio, añade un botón «Deshacer» que envía el mismo comando que hoy envía el toast `undo` (está en `Toasts.tsx:31-40`).
  - Textos en es: `lumi.panel.title` «Lumi», `lumi.panel.running` «En marcha», `lumi.panel.quotas` «Cuotas», `lumi.panel.history` «Lo último», `lumi.panel.none` «Nada por ahora». En en: «Lumi», «Running», «Quotas», «Latest», «Nothing yet».

- [ ] **Paso 5: colocar `<LumiCompanion />`** como primer hijo de `<header>` en `TopBar.tsx`, antes de `<RepoSwitcher />`.

- [ ] **Paso 6: ejecutar los tests y comprobar que pasan.** Primero el test de este archivo; después, la suite completa del escritorio.

- [ ] **Paso 7: pasar el gate y hacer commit.** Mensaje: `feat(desktop): Lumi companion in the top bar with bubbles and a status panel`, con el trailer.

---

### Tarea 6: pantallas vacías con Lumi

**Archivos:**
- Crear: `apps/desktop/src/components/EmptyState.tsx` y `EmptyState.test.tsx`.
- Modificar:
  - `components/TaskList.tsx:43`;
  - `screens/PrsScreen.tsx:1307-1317`, salvo la búsqueda;
  - `screens/WorktreesScreen.tsx:220`;
  - `screens/CanvasScreen.tsx:751`;
  - `screens/ContextScreen.tsx:38`;
  - `components/PromptsTab.tsx:147` (solo `noneYet`);
  - `components/RulesTab.tsx:165` (solo `noneYet`; mantén el import como valor de `ROLES`);
  - `screens/AchievementsScreen.tsx:276`;
  - `es.ts`/`en.ts`, con las claves `empty.*`.

**Interfaces:**
- Consume: `Lumi`, `LumiPose` y `useMascotEnabled` (Tarea 2).
- Produce: `<EmptyState pose title hint? action? />`, con `action?: { label: string; onClick: () => void }`.

- [ ] **Paso 1: escribir el test que falla.** Archivo `EmptyState.test.tsx`, con `renderToString`. Comprueba:
  - con la mascota activada: el título, `data-pose="fishing"` y el botón de acción cuando se pasa `action`;
  - sin `action`, que no hay `<button>`;
  - con `settings.mascot = false`, que no hay `<svg` pero sí el título y el botón.

- [ ] **Paso 2: ejecutarlo y comprobar que falla.**

- [ ] **Paso 3: escribir `EmptyState.tsx`.**
  - Bloque centrado con `<Lumi size="lg" mood="idle" pose={pose} label={title} />` (solo con la mascota activada), el título, el `hint` opcional y un `Pill` con la acción.
  - Clases: copia las de los estados vacíos que ya existen, como `px-1 py-6 text-sm text-text-muted` y `mt-2 text-xs text-text-muted`, más `flex flex-col items-center gap-2`. Busca cada token con grep.

- [ ] **Paso 4: sustituir los estados vacíos** por los de esta tabla (la spec §9). Usa las acciones que ya existen en cada pantalla: por ejemplo, la acción de nueva tarea que hoy usa el botón «Nueva tarea» de `TasksScreen`, o `openPrCreate`. Búscalas con grep; si una pantalla no tiene acción, no lleva botón.

| Pantalla | Pose | Título |
|---|---|---|
| Tareas | `notebook` | `empty.tasks` |
| PRs | `fishing` | `empty.prs` |
| Worktrees | `sandcastle` | `empty.worktrees` |
| Lienzo | `drawing` | `empty.canvas` |
| Contexto | `reading` | `empty.context` |
| Logros | `trophy` | `empty.achievements` |

  Textos:
  - es: «Nada en marcha. ¿Qué construimos?», «Ningún PR por aquí», «Sin worktrees activos», «Lienzo en blanco», «Aún no hay nada guardado», «Tu primer logro está a una tarea».
  - en: «Nothing running. What shall we build?», «No PRs here», «No active worktrees», «Blank canvas», «Nothing saved yet», «Your first achievement is one task away».

  Reglas para sustituir:
  - Las claves antiguas que se quedan sin uso se borran de `es.ts` y de `en.ts`.
  - Los estados de búsqueda sin resultados (`*.noneMatch`, `prs.empty.search`) no se tocan.
  - Si una clave antigua tenía matices, como `prs.empty.mine`, `review` o `drafts`, mantén el texto específico como `hint` bajo el título nuevo.

- [ ] **Paso 5: ejecutar los tests y comprobar que pasan.** Este archivo y la suite completa del escritorio.

- [ ] **Paso 6: pasar el gate y hacer commit.** Mensaje: `feat(desktop): empty states with Lumi poses`, con el trailer.

---

### Tarea 7: Lumi en la ciudad (3D)

**Archivos:**
- Crear: `apps/desktop/src/city/lumiSpot.ts`, `lumiSpot.test.ts` y `Lumi3D.tsx`.
- Modificar: `apps/desktop/src/city/City.tsx`, dentro del grupo del mundo, junto a `<CityExtras …>` (línea ~398).

**Interfaces:**
- Consume:
  - de la Tarea 5: `useLumiState()` y `LumiPanel`;
  - de la Tarea 2: `useMascotEnabled()`;
  - la `buildings`, `roads` y `lowGpu` que ya tiene `City`.
- Produce:
  - `lumiSpot(buildings: { x: number; z: number; w: number; d: number }[], roads: { x1: number; z1: number; x2: number; z2: number }[]): { x: number; z: number }`;
  - `<Lumi3D buildings roads lowGpu />`.

- [ ] **Paso 1: escribir el test que falla.** Archivo `lumiSpot.test.ts`.
  - Antes de escribirlo, comprueba los campos reales de `Building` y de las carreteras en `city/constants.ts` y `Roads.tsx`, y escribe la firma con ellos.
  - Casos:
    - sin edificios → `{ x: 0, z: 0 }` o el centro de la cuadrícula;
    - con edificios → un punto que queda fuera de todas las huellas, con un margen de 1.2 (el radio del estanque) y a más de 0.6 de cualquier segmento de carretera;
    - el punto elegido es el candidato válido más cercano al centro de la ciudad;
    - es determinista: las mismas entradas dan la misma salida.

- [ ] **Paso 2: ejecutarlo y comprobar que falla.**

- [ ] **Paso 3: escribir `lumiSpot.ts`.**
  - Genera candidatos en un anillo de cuadrícula alrededor del rectángulo que envuelve la ciudad: paso de 1.7 (la celda de la ciudad), hasta 4 celdas hacia fuera.
  - Descarta los candidatos que chocan con una huella (con el margen 1.2) o con una carretera (con la distancia de un punto a un segmento menor que 0.6).
  - Ordena por distancia al centro y desempata por (x, z).
  - Devuelve el primero. Si no queda ninguno, el borde del rectángulo envolvente más 3.

- [ ] **Paso 4: ejecutar el test y comprobar que pasa.**

- [ ] **Paso 5: escribir `Lumi3D.tsx`.** Va dentro del chunk lazy de la ciudad porque solo lo importa `City.tsx`.
  - **Estanque:**
    - Un disco (`CircleGeometry`, radio 1.2, 48 segmentos; 24 con `lowGpu`).
    - Material: sin `lowGpu`, `meshPhysicalMaterial` con color `#1c3a5a`, roughness .08, metalness .1, clearcoat 1, transmission .2 y opacity .9 transparente; con `lowGpu`, `meshStandardMaterial` con color `#1c3a5a`, roughness .4.
    - Un anillo de 10 piedras (`DodecahedronGeometry` de radio .14, color `#5b6170`).
  - **Manto:**
    - Una esfera de radio .5 escalada a (1, 1.1, 1).
    - Color: el `MANTLE[mood][1]` de la Tarea 2. Exporta `MANTLE` desde `Lumi.tsx` y no copies los valores.
    - Material: `meshPhysicalMaterial` con clearcoat .8 y roughness .25.
    - Ojos: dos esferas blancas de radio .1 con pupilas negras de radio .055.
  - **Ocho tentáculos:**
    - Cada uno es una `CatmullRomCurve3` de 4 puntos, desde el borde del manto hacia el agua en forma radial, y un `TubeGeometry` con (24 segmentos, radio .06, 6 radiales); con `lowGpu`, 12 segmentos y 4 radiales.
    - En `useFrame`: si la ciudad está animando (prop `animate`) y no hay movimiento reducido, desplaza los puntos intermedios con `sin(t*1.6 + i)*.05` y reconstruye la geometría cada 2 frames. Si no, no hace nada.
    - Los tentáculos de `agents` llevan un `meshStandardMaterial` con `emissive` del color del proveedor (`tint[provider]` de `city/constants`) e `emissiveIntensity` .6. El resto usa el color `#4a63c4`.
  - **Según el ánimo:**
    - `sleeping`: el grupo baja a `y = -0.25`.
    - `error`: 6 sprites oscuros (`#141a24`, opacity .5) que se expanden y se desvanecen en 1.5 s alrededor de la base.
    - `success`: en la transición, 20 puntos dorados que suben 1 m en 1.2 s.
  - **Bolas de luz:**
    - Detecta qué tareas pasan a `running` comparando con la lista anterior de ids en un `useRef`.
    - Por cada una, una esfera de radio .08 con el color emisivo de su proveedor vuela en arco (Bézier cuadrática con una altura de 2 en el centro) desde Lumi hasta el edificio de su módulo, en 1.2 s. El edificio se busca con la misma relación de módulo a edificio que usa `BuildingMesh`/`Robot`; búscala con grep `module` en `City.tsx`.
  - **Rendimiento y limpieza:**
    - Con `lowGpu`, no hay tinta, chispas ni bolas de luz.
    - Durante las animaciones puntuales llama a `invalidate()` de `useThree` en cada frame, solo mientras duran. Así funciona con `frameloop="demand"` (`City.tsx:323`).
    - Libera las geometrías que se reconstruyen.
  - **Al hacer clic** en el manto, `onClick` abre `<LumiPanel>` dentro de un `<Html>` de drei (como hace `Robot.tsx`), cerca de Lumi.
  - **Montaje:** solo si `useMascotEnabled()`. En `City.tsx`:
    - `const spot = useMemo(() => lumiSpot(buildings, roads), [buildings, roads]);`
    - `<Lumi3D position={[spot.x, 0, spot.z]} lowGpu={lowGpu} animate={frameloop === 'always'} buildings={buildings} />`.

- [ ] **Paso 6: comprobar los tamaños.**
  - `pnpm --filter @hub/desktop build`.
  - El chunk index no debe crecer más de ~1 kB respecto al final de la Tarea 6, porque Lumi3D va en el chunk lazy de la ciudad.
  - Apunta el tamaño del chunk de la ciudad antes y después.

- [ ] **Paso 7: pasar el gate y hacer commit.** Mensaje: `feat(desktop): Lumi lives in a pond in the city and hands work to buildings`, con el trailer.

---

### Tarea 9: Lumi flotante en una esquina (spec §12.1)

**Archivos:**
- Crear:
  - `apps/desktop/src/components/lumi/lumiDock.ts`
  - `apps/desktop/src/components/lumi/lumiDock.test.ts`
  - `apps/desktop/src/components/lumi/LumiFloating.tsx`
  - `apps/desktop/src/components/lumi/LumiFloating.test.tsx`
- Modificar:
  - `components/TopBar.tsx`: quitar `<LumiCompanion />`.
  - `App.tsx`: montar `<LumiFloating />` junto a `<Toasts />`.
  - `components/Toasts.tsx`: añadir el desplazamiento cuando Lumi ocupa esa esquina.
  - `components/lumi/LumiPanel.tsx`: añadir la acción «Mover a otra esquina» y la dirección de apertura.
  - `i18n/es.ts` y `i18n/en.ts`: claves `lumi.dock.*`.
- Borrar: `LumiCompanion.tsx` y su test. Antes, mover su lógica de globo, pausa y descarte a `LumiFloating`. Los tests se reaprovechan.

**Interfaces que produce:**

- Tipos:

```ts
type LumiCorner = 'br' | 'bl' | 'tr' | 'tl';
interface LumiDock { corner: LumiCorner; min: boolean }
```

- Funciones:
  - `readLumiDock(storage?)`. Devuelve `LumiDock`; ante un valor desconocido o un error devuelve `{ corner: 'br', min: false }`.
  - `writeLumiDock(d, storage?)`.
  - `nearestCorner(x, y, w, h)`. Devuelve `LumiCorner` según el cuadrante en el que cae el punto.
  - `isDrag(dx, dy)`. Devuelve true si `Math.hypot(dx, dy) >= 4`.
- Store:
  - Campo `lumiDock: LumiDock`, que se inicializa con `readLumiDock()`.
  - Acción `setLumiDock(d)`, que escribe y hace `set`.

- [ ] **Paso 1: test de `lumiDock.ts`.** Probar los cuatro cuadrantes de `nearestCorner` con `w=1000`, `h=800`:
  - `(900, 700)` da `'br'`.
  - `(100, 700)` da `'bl'`.
  - `(900, 100)` da `'tr'`.
  - `(100, 100)` da `'tl'`.
  - Un punto justo en el centro da `'br'`, porque se usa `>=`.

  Probar `isDrag(3, 0) === false` e `isDrag(3, 3) === true`. Probar la lectura de un valor inválido o de un almacenamiento que lanza error, y el ciclo de ida y vuelta (escribir y volver a leer). Usar el mismo patrón que `sections.test.ts`, con el acceso a `localStorage` dentro del `try`.
- [ ] **Paso 2: comprobar que falla, implementar y comprobar que pasa.**
- [ ] **Paso 3: `<LumiFloating>`.**
  - **Contenedor:**
    - `position: fixed`, en `z-40` (clase existente) o con `zIndex` en estilo.
    - La esquina va con `style` según `corner`, con 20 px de margen.
    - Si `taskDrawerOpen` (comprobar el nombre real en el store) y la esquina es derecha, añadir `right: 20 + 480 + 12`.
  - **Contenido:**
    - `<Lumi size={min ? 'sm' : 'md'}>`, con `useLumiState()`.
    - El globo con `zIndex: 55`, `role="status"` y `aria-live="polite"`.
    - El globo va a la izquierda de Lumi si la esquina es derecha y a la derecha si es izquierda; encima si la esquina es inferior y debajo si es superior.
    - Se conservan la pausa por hover/panel, el clic que va al destino y el descarte de `LumiCompanion`.
  - **Arrastre con pointer events:**
    - `pointerdown` guarda el origen y hace `setPointerCapture`.
    - `pointermove`, si `isDrag`, mueve el elemento con `transform` en estilo, sin pasar por el estado de React en cada movimiento: usa una ref y `style.transform`.
    - `pointerup`: si fue arrastre, `setLumiDock({ ...dock, corner: nearestCorner(...) })` y se resetea el transform; si no, cuenta como clic y abre o cierra el panel.
  - **Botón de minimizar:** un pequeño botón en hover, con `aria-label` `lumi.dock.minimize`, que hace `setLumiDock({ ...dock, min: !min })`.
  - **Cuándo no se renderiza:** devuelve `null` si `!useMascotEnabled()`, si la ciudad está visible (comprobar cómo sabe la app que el mapa muestra la ciudad: `section === 'map'` y el modo ciudad del store) o si la bienvenida está abierta (`welcomeOpen`, que crea la Tarea 10; de momento usar `false` hasta que exista). Si la ciudad está visible y hay un globo actual, se renderiza solo el globo, anclado a la esquina.
  - **Accesibilidad:** el botón de Lumi lleva `aria-haspopup="dialog"` y `aria-expanded`. El panel recibe `placement` ('up' o 'down') y `anchor`.
- [ ] **Paso 4: `LumiPanel`.**
  - Añadir la prop `placement`. Las clases del popover se mantienen; la posición `top` o `bottom` va en `style`.
  - Añadir el botón «Mover a otra esquina» (`lumi.dock.move`), que rota `br → bl → tl → tr → br`.
- [ ] **Paso 5: Toasts.** Si la mascota está activa, no minimizada y en `'br'`, el contenedor de toasts recibe `style={{ bottom: 20 + 64 + 16 }}`. Si Lumi está minimizada, `bottom: 20 + 28 + 12`. Las clases no cambian.
- [ ] **Paso 6: tests de render de `LumiFloating`.** Con el patrón de `getInitialState()`:
  - Con la mascota apagada, renderiza vacío.
  - En `corner: 'tl'`, el estilo contiene `top:20px` y `left:20px`.
  - Con `min`, renderiza el SVG pequeño (`width="28"`).
  - Con un globo, el globo tiene `z-index:55`.
  - Pasar a este archivo los tests útiles de `LumiCompanion.test.tsx`.
- [ ] **Paso 7: textos.**
  - es:
    - `lumi.dock.minimize`: «Minimizar a Lumi»
    - `lumi.dock.restore`: «Mostrar a Lumi»
    - `lumi.dock.move`: «Mover a otra esquina»
  - en: «Minimize Lumi», «Show Lumi», «Move to another corner».
- [ ] **Paso 8: gate y commit.**
  - El index más el chunk `Lumi-*.js` debe quedar en ≤ 164,2 kB.
  - Mensaje del commit: `feat(desktop): Lumi floats in a corner, draggable and collapsible`, con el trailer.

---

### Tarea 10: bienvenida de primera instalación (spec §12.2)

**Archivos:**
- Crear:
  - `apps/desktop/src/components/welcome/Welcome.tsx` (cargado en diferido)
  - `apps/desktop/src/components/welcome/welcome.ts` (funciones puras)
  - `apps/desktop/src/components/welcome/welcome.test.ts`
  - `apps/desktop/src/components/welcome/Welcome.test.tsx`
  - Si hace falta, `apps/desktop/src/state/setupChecks.ts`: los chequeos extraídos del Doctor.
- Modificar:
  - `App.tsx`: el efecto de primer uso abre `welcomeOpen` en vez de `openDoctor('onboarding')`, con `lazy(() => import('./components/welcome/Welcome'))`.
  - `state/store.ts`: añadir `welcomeOpen: boolean` y `setWelcomeOpen(b)`.
  - `components/DoctorModal.tsx`: si se extraen los chequeos, que los consuma desde el hook. Su comportamiento no cambia.
  - `components/lumi/LumiFloating.tsx`: ocultarlo mientras `welcomeOpen`.
  - i18n: claves `welcome.*`.

**Interfaces que produce:**
- `shouldOpenWelcome({ mode, connected, seen, taskCount })`. Devuelve true solo si `mode === 'live'`, `connected === 'ws'`, `!seen` y `taskCount === 0`.
- `readyProviders(cliTools, localConfigured)`. Devuelve `Provider[]`: los CLIs instalados y con sesión, más `'local'` si la IA local está configurada. Revisar la forma real de `CliToolStatus` en `packages/shared/src/types.ts`.

- [ ] **Paso 1: tests de `welcome.ts`.**
  - `shouldOpenWelcome`: cubrir las 5 combinaciones, la que devuelve true y una por cada condición que la hace false.
  - `readyProviders`: un CLI sin sesión no cuenta; IA local configurada sí suma `'local'`.
- [ ] **Paso 2: comprobar que falla, implementar y comprobar que pasa.**
- [ ] **Paso 3: extraer los chequeos.** Leer `DoctorModal.tsx`, en especial los pasos de `OnboardingStep`: `aiReady`, `statusLineCheck`, el atajo y la primera tarea. Extraer lo que necesita la bienvenida a un hook `useSetupChecks()`, sin cambiar lo que hace el Doctor. Si la extracción es grande, la bienvenida usa las mismas lecturas del store y comandos que el Doctor, sin duplicar lógica compleja; anótalo en el informe.
- [ ] **Paso 4: `<Welcome>`.**
  - **Contenedor:** ocupa toda la ventana (`fixed inset-0`, con `z-50`, clase existente), con fondo sólido (`bg-panel-solid` o el que use el Doctor) y sin backdrop-blur.
  - **Cuatro pasos,** con estado local `step`:
    1. `<Lumi size="lg" mood="idle">`, título `welcome.hello.title` y texto `welcome.hello.body`. Botón «Empezar».
    2. Chips por cada CLI conocido, más la IA local, con un punto verde o gris. `<Lumi size="lg" mood="working" agents={readyProviders(...)}>`. Si no hay ninguno, `welcome.ais.none` y un botón que hace `openSettings('providers')`.
    3. Si `repos.length > 0`, `welcome.repo.have` con el nombre del repositorio. Si no, el botón «Elegir carpeta…» reutiliza el diálogo y el comando de `TopBar.tsx:578`. Extraer una pequeña función compartida `pickAndAddRepo()` si el código de la barra superior está en línea.
    4. Los dos extras con su estado y sus acciones, tomados del hook o del Doctor. Botón «Listo».
  - **En todos los pasos:** los puntos de progreso (`aria-current` en el actual), «Saltar» (`welcome.skip`) y «Atrás» desde el paso 2.
  - **Al terminar o saltar:**
    - `localStorage.setItem('nexo:onboarding-seen', '1')`, dentro de `try`.
    - Animación de vuelo: la Lumi grande se traslada con `transform` hacia la esquina guardada en `lumiDock`, en 600 ms. Con movimiento reducido, sin animación.
    - Después, `setWelcomeOpen(false)`.
  - **Accesibilidad:** `role="dialog"`, `aria-modal="true"`, `aria-labelledby` apuntando al título del paso, foco en el botón principal de cada paso y Escape equivale a «Saltar».
- [ ] **Paso 5: textos, en es y en.**

  | Clave | es |
  |---|---|
  | `welcome.hello.title` | «¡Hola! Soy Lumi» |
  | `welcome.hello.body` | «Coordino a tus IAs: reparto el trabajo y te aviso de lo importante.» |
  | `welcome.start` | «Empezar» |
  | `welcome.ais.title` | «Tus IAs» |
  | `welcome.ais.body` | «Encontré estas en tu equipo. Cada una enciende un tentáculo.» |
  | `welcome.ais.none` | «Aún no encuentro ninguna. Conecta al menos una para empezar.» |
  | `welcome.repo.title` | «Tu primer proyecto» |
  | `welcome.repo.body` | «Elige la carpeta de un repositorio git y construyo tu ciudad.» |
  | `welcome.repo.pick` | «Elegir carpeta…» |
  | `welcome.repo.have` | «Ya tengo {name}. Seguimos.» |
  | `welcome.extras.title` | «Dos extras» |
  | `welcome.done` | «Listo» |
  | `welcome.skip` | «Saltar» |
  | `welcome.back` | «Atrás» |
  | `welcome.next` | «Siguiente» |

  Las traducciones en inglés deben ser naturales. Reutilizar los textos de los pasos 2 y 3 del Doctor para los extras.
- [ ] **Paso 6: tests de render.** Con `renderToString` y el patrón de `getInitialState()`, el paso 1 muestra el título, `role="dialog"` y un SVG. Para probar los demás pasos, exportar un `WelcomeStep({ step })` puro y renderizar cada uno. El paso 2 sin CLIs muestra `welcome.ais.none`.
- [ ] **Paso 7: gate y commit.**
  - El chunk de la bienvenida debe ser aparte y el index no debe crecer más de unos 0,3 kB.
  - Mensaje: `feat(desktop): first-install welcome guided by Lumi`, con el trailer.

---

### Tarea 11: primera vez en un repositorio, con exploración y sugerencias (spec §12.3)

**Archivos:**
- Crear:
  - `apps/desktop/src/state/lumiExplore.ts`
  - `apps/desktop/src/state/lumiExplore.test.ts`
  - `apps/desktop/src/components/lumi/StarterCard.tsx` (cargado en diferido)
  - `apps/desktop/src/components/lumi/StarterCard.test.tsx`
- Modificar:
  - `state/store.ts`: añadir el disparo de la exploración, `exploring?: { repo: string; startedAt: number }`, `starterFor?: string` y la acción `dismissStarter()`.
  - `state/lumiBubbles.ts`: `NotificationKind` debe aceptar `'explore'`, o se crea un tipo propio. Comprobar dónde se aplica `prefs[kind]` y hacer que `'explore'` no dependa de las preferencias.
  - `city/BuildingMesh.tsx` o el componente de edificio que corresponda: la animación de aparición.
  - `city/City.tsx`: pasar `exploring` a los edificios.
  - `App.tsx`: montar la `StarterCard` en diferido.
  - i18n: claves `lumi.explore.*` y `starter.*`.

**Interfaces que produce:**
- `SEEN_REPOS_KEY = 'nexo.lumi.seenRepos'` y `SEEN_REPOS_MAX = 50`.
- `readSeenRepos(storage?)`: devuelve `string[] | null`. `null` significa que la clave no existe, que es el caso del seeding.
- `markRepoSeen(path, storage?)`: deja la ruta al final, sin duplicados y recortando a 50.
- `seedSeenRepos(paths, storage?)`: solo escribe si la clave no existe.
- `exploreBubbles(s: { projectName, buildings, repoLanguages?, detectedTestCommand? }): UiText[]`. Devuelve de 2 a 4 textos:
  - `lumi.explore.modules {n, name}`
  - `lumi.explore.biggest {module}`: solo si hay más de un edificio. El mayor se decide por el campo real de tamaño del edificio; comprobar `Building` en types.ts.
  - `lumi.explore.language {lang}`: solo si hay `repoLanguages`.
  - `lumi.explore.tests` o `lumi.explore.noTests`.
- `buildingRevealDelay(index, count, totalMs = 3500)`: devuelve los ms de retraso de cada edificio, ordenados por tamaño ascendente.

- [ ] **Paso 1: tests de `lumiExplore.ts`.**
  - `seenRepos`: lectura con la clave ausente (`null`), seeding que solo ocurre una vez, `mark` que deduplica y recorta a 50, y almacenamiento que lanza error.
  - `exploreBubbles`: un snapshot completo da 4 textos; sin lenguajes ni tests da 2 o 3; con un solo edificio no se genera `biggest`.
  - `buildingRevealDelay`: el primero es 0, el último es menor que `totalMs`, y la serie es monótona.
- [ ] **Paso 2: comprobar que falla, implementar y comprobar que pasa.**
- [ ] **Paso 3: disparo en el store.**
  - En el `snapshot` o en el cambio de repositorio activo, con `repoPath`, en modo `live` y con la mascota activada:
    - Si `readSeenRepos()` devuelve `null`, sembrar con todas las rutas de `snapshot.repos` y no explorar. Excepción: si `welcomeOpen` es true o la bienvenida acaba de añadir este repositorio, sí explorar. Para eso, la bienvenida marca `pendingExplore = path` antes de llamar a `workspace.addRepo`.
    - Si la ruta no está en la lista y hay edificios: `set({ exploring: { repo, startedAt: Date.now() } })` y encolar `exploreBubbles(...)` como globos con `kind: 'explore'` y `mood: 'working'`. El último lleva `mood: 'success'`.
    - Llamar a `markRepoSeen(repo)` y `set({ starterFor: repo })` si el repositorio no tiene tareas.
  - `exploring` se limpia a los 3,5 s más un margen (un `setTimeout` único) o al cambiar de sección. `starterFor` se limpia con `dismissStarter()` o cuando llega la primera tarea de ese repositorio (`task.created`).
  - Con la mascota apagada: no hay `exploring` ni globos, pero sí `starterFor`.
- [ ] **Paso 4: aparición de los edificios en la ciudad.**
  - Si `exploring` está activo y no hay `lowGpu` ni movimiento reducido, cada edificio anima su `scale.y` de 0.01 a 1 con su `buildingRevealDelay`.
  - Durante la animación se llama a `invalidate()` cada frame y se para al terminar, con el mismo patrón que `Lumi3D`.
  - Sin `exploring`, el edificio se muestra a escala 1 sin trabajo extra.
- [ ] **Paso 5: `<StarterCard>`.** Se carga en diferido, se monta en App y se ve solo si `starterFor === repo activo`.
  - **Posición:** fija, junto a la esquina de Lumi según `lumiDock`, o abajo a la derecha si la mascota está apagada. Clases del popover existentes.
  - **Acciones:**
    - «Primera tarea»: la acción existente que abre el compositor; buscarla en `TasksScreen.tsx` y en la paleta.
    - «Flujo a medida»: `send({ c: 'flow.generateFromRepo' })`, con navegación a la pantalla que muestra el flujo si existe.
    - «Importar un ticket»: la acción existente de importar.
  - Cada acción cierra la tarjeta. Tiene un botón ✕ con `aria-label`.
- [ ] **Paso 6: textos, en es y en.**

  | Clave | es |
  |---|---|
  | `lumi.explore.modules` | «Estoy recorriendo {name}… encontré {n, plural, one {1 módulo} other {# módulos}}.» |
  | `lumi.explore.biggest` | «El más grande es {module}: es el edificio más alto.» |
  | `lumi.explore.language` | «Está escrito sobre todo en {lang}.» |
  | `lumi.explore.tests` | «Y tiene tests. ¡Bien!» |
  | `lumi.explore.noTests` | «No encontré tests; te los puedo ayudar a crear.» |
  | `starter.title` | «¡Tu ciudad está lista! ¿Por dónde empezamos?» |
  | `starter.task` | «Primera tarea» |
  | `starter.taskHint` | «Escribe qué quieres y yo elijo el modelo.» |
  | `starter.flow` | «Flujo a medida» |
  | `starter.flowHint` | «Lo genero a partir de tu repositorio.» |
  | `starter.ticket` | «Importar un ticket» |
  | `starter.ticketHint` | «Pega un enlace de Jira o GitHub Issues.» |
  | `starter.close` | «Cerrar sugerencias» |

  En inglés, con un plural ICU como en los textos que ya existen.
- [ ] **Paso 7: tests.**
  - Store: un snapshot de un repositorio nuevo encola los globos `'explore'` y fija `starterFor`. La segunda vez no lo hace. En el primer arranque se hace el seeding y no se explora. Con la mascota apagada no hay globos y sí hay `starterFor`. `task.created` limpia `starterFor`.
  - Render de `StarterCard`: las tres acciones y el botón ✕.
- [ ] **Paso 8: gate y commit.**
  - El index más el chunk de Lumi deben quedar en ≤ 164,2 kB, y la tarjeta en su propio chunk.
  - Mensaje: `feat(desktop): Lumi explores a new repo and suggests where to start`, con el trailer.

---

### Tarea 13: espacios de nombres i18n diferidos y estructura de la bienvenida 2.0 (spec §13.1, §13.4 y los pasos 1 y 5 de §13.2)

**Archivos:**
- Crear:
  - `apps/desktop/src/i18n/ns/welcome.es.ts`
  - `apps/desktop/src/i18n/ns/welcome.en.ts`
  - `apps/desktop/src/i18n/namespaces.test.ts`
  - `apps/desktop/src/components/welcome/WelcomeShell.tsx` (o reescribir `Welcome.tsx`)
  - `apps/desktop/src/components/welcome/welcomeStyles.ts`: el `<style>` local del chunk, con keyframes y clases propias del componente con prefijo `nx-wl-`, siempre leyendo variables del tema.
- Modificar:
  - `i18n/locale.ts` y `i18n/index.ts`: `loadNamespace(name)`.
  - `i18n/es.ts` y `i18n/en.ts`: quitar las claves `welcome.*`, que pasan a `ns/welcome.*`.
  - `components/welcome/Welcome.tsx`, `welcomeLogic.ts` y sus tests.
  - `App.tsx`, si cambia el punto de carga diferida.

**Interfaces que produce:**
- `loadNamespace(name: 'welcome'): Promise<void>`
  - Importa de forma dinámica `./ns/${name}.es` y, si el idioma actual es `en`, también `./ns/${name}.en`.
  - Los aplana con `flatten` y los fusiona en el mapa activo: en `ES`, y en `EN` cuando esté cargado.
  - Recuerda los espacios de nombres cargados para volver a fusionarlos dentro de `setLocale`.
  - Es idempotente.
- Tipos: `WelcomeKey` es la unión de las claves aplanadas de `welcome.es.ts`. `t()` acepta `MessageKey | WelcomeKey`, o el implementador expone un `tw(key, params)` tipado; debe elegir lo más simple que mantenga el tipado y anotarlo.
- `welcome.en.ts` se declara con el mismo tipo que `welcome.es.ts`, con `satisfies`, para que no falten claves.
- Paso de la bienvenida: `step: 0..5`, más `WELCOME_STEPS = 6`.

- [ ] **Paso 1: test de `namespaces.test.ts`.**
  - Antes de `loadNamespace`, `hasKey('welcome.hello.title')` es false; después, es true.
  - Con el idioma en `en`, `t()` devuelve el texto inglés.
  - Al cambiar con `setLocale('es')`, vuelve al español.
  - Paridad: las claves aplanadas de `es` y `en` del espacio de nombres son iguales.
- [ ] **Paso 2: comprobar que falla, implementar y comprobar que pasa.**
- [ ] **Paso 3: estructura de la bienvenida.**
  - **Carga:** el chunk diferido espera `loadNamespace('welcome')` antes de pintar. Mientras tanto, se ve el fondo del tema sin texto.
  - **Contenedor:** `fixed inset-0` en `z-50`. El fondo es el gradiente de `themeGradientCss(tema activo)` en estilo inline, más un brillo radial cuya posición `left` cambia en cada paso con una transición de 1,1 s.
  - **Pie:**
    - botón redondo «Atrás» desde el paso 2;
    - «Saltar»;
    - una barra de 6 segmentos con `aria-current`;
    - un contador en mono «n/6»;
    - un botón redondo de cristal para avanzar, con `aria-label` «Siguiente», o «Listo» en el paso 6.
  - **Transiciones:** fundido entre escenas, y el contenido entra en cascada con `opacity` y `transform`. Con movimiento reducido no hay animación.
  - **Se mantiene de §12:** `createFinisher`, el vuelo y su ausencia en la ciudad, Escape, el foco, `role="dialog"`, `exploreAfterWelcome` y `pickAndAddRepo`.
  - **Paso 1 (Hola):** Lumi `lg` entra desde abajo, flota y saluda (pose de saludo o rotación de un tentáculo con CSS local), sobre un halo dorado que respira. Debajo van la etiqueta en mono, el título y la frase.
  - **Paso 5 (Ajustes rápidos):**
    - **Tema:** las 6 muestras de `THEME_LIST`. Al tocar una, se aplica el tema con la misma acción del store que usa Ajustes → General; búscala en `GeneralSection.tsx`. La bienvenida cambia en vivo porque lee el tema del store.
    - **Idioma:** pastillas Español y English. Usa `setLocale` y vuelve a pintar.
    - **Avisos de Lumi:** pastillas de selección múltiple sobre las preferencias de notificación existentes, con el mismo comando que Ajustes.
    - **Extras:** atajo de captura y monitor de cuota, con `useSetupChecks`.
  - **Pasos 2, 3, 4 y 6:** de momento conservan su contenido actual de §12, adaptado al nuevo estilo. La Tarea 14 les pone las escenas.
- [ ] **Paso 4: textos.** Todos los de la bienvenida van en `ns/welcome.*`, con las claves nuevas de los pasos 1 y 5 y los textos del pie. El inglés debe ser natural.
- [ ] **Paso 5: tests de render.** Con `renderToString`, hay que precargar el espacio de nombres en el test.
  - El paso 1 tiene `role="dialog"` y el título.
  - El paso 5 muestra 6 muestras de tema y las dos de idioma.
  - El pie tiene 6 segmentos y `aria-current` en el actual.
  - Se adaptan los tests de §12 que sigan valiendo.
- [ ] **Paso 6: gate y commit.**
  - CSS sin cambios, en 89301 B, sin clases nuevas de Tailwind.
  - El index más el chunk Lumi baja o se queda igual, por haber movido las claves.
  - Mensaje: `feat(desktop): lazy i18n namespaces and the welcome 2.0 shell`, con el trailer.

---

### Tarea 14: las escenas de la bienvenida 2.0 (pasos 2, 3, 4 y 6 de spec §13.2)

**Archivos:**
- Crear:
  - `components/welcome/FeatureStories.tsx` y `stories.ts`, con la lógica pura del avance.
  - `components/welcome/AiOrbit.tsx`
  - `components/welcome/MiniCity.tsx`
  - `components/welcome/starterIdeas.ts`
  - `components/welcome/priorityPreset.ts`
  - Sus tests.
- Modificar:
  - `components/welcome/Welcome.tsx`, o su estructura.
  - `i18n/ns/welcome.{es,en}.ts`.

**Interfaces que produce:**
- `nextStory(i, dir: 1 | -1, n = 6): number`, cíclico.
- `STORY_MS = 4200`.
- `starterIdeas(s: { buildings, repoLanguages?, detectedTestCommand?, projectName }): Array<{ key: WelcomeKey; params?: Record<string, string | number>; prompt: string }>`
  - Devuelve siempre exactamente 3 ideas.
  - La primera es «Explícame la arquitectura de {name}».
  - Si hay un módulo grande sin tests, propone «Añade tests a {module}». Usa el campo real de cobertura o tests de `Building`; si no existe, se basa en la ausencia de `detectedTestCommand` y en el módulo más grande.
  - Si no, una tarea corta: «Revisa y corrige los avisos del linter» o «Mejora el README».
  - `prompt` es el texto que se escribe en `#new-task`, en el idioma activo.
- `priorityPreset(kind: 'saving' | 'balanced' | 'quality', available: Provider[], current)`: devuelve la tabla o el comando de prioridad de la fase 19.
  - Revisa `state/priorityChain.ts` y `RoutingSection.tsx`.
  - Si no se puede expresar de forma fiel, devuelve `null`: la bienvenida oculta el selector y lo anotas en el informe.

- [ ] **Paso 1: tests de las funciones puras.**
  - `nextStory`: avanza, retrocede y da la vuelta.
  - `starterIdeas`: un snapshot completo da 3 ideas; con un solo edificio, 3; sin tests propone tests.
  - `priorityPreset`: comprobar las tres variantes, o el `null` documentado.
- [ ] **Paso 2: comprobar que falla, implementar y comprobar que pasa.**
- [ ] **Paso 3: paso 2, `<FeatureStories>`.**
  - **Progreso:** 6 segmentos arriba. El actual se llena con una animación CSS de `STORY_MS`.
  - **Avance:** con `setTimeout`, solo en el paso 2 y sin movimiento reducido. Se limpia al desmontar o al cambiar de historia.
  - **Escenas:** una a la izquierda, de unos 300×270, por función. Con CSS o SVG y `transform`/`opacity`, como en la maqueta `welcome-v3.html`:
    - edificios que crecen con `scaleY` y un agente que camina;
    - tres carriles de worktree que se llenan;
    - tres nodos de proveedor con la posta;
    - una órbita y un núcleo;
    - cuatro cajas de flujo que se iluminan en orden;
    - un ticket que se convierte en tarea más una pastilla de CI.
  - **Texto a la derecha:** «0n / 06» en mono, el título, la descripción y las pastillas de subfunciones. Cambia con un fundido corto.
  - **Navegación:** un clic en la mitad derecha o izquierda de la escena avanza o retrocede, igual que las flechas ← y →. Hay `aria-live="polite"` en el título.
- [ ] **Paso 4: paso 3, `<AiOrbit>`.**
  - Lumi en el centro, con un halo.
  - Las pastillas de cada proveedor aparecen escalonadas, unos 700 ms entre una y otra, y al aparecer encienden su tentáculo con `agents` en `<Lumi>`.
  - Los que faltan llevan una pastilla punteada con su acción, la misma que en §12.2.
  - Debajo, el selector de prioridad de `priorityPreset`.
  - Con movimiento reducido, todo aparece a la vez.
- [ ] **Paso 5: paso 4, `<MiniCity>`.**
  - Muestra hasta 10 edificios, los más grandes de `snapshot.buildings`, con una altura proporcional que sube con `scaleY` escalonado.
  - Los contadores de módulos y del % del lenguaje principal animan con `requestAnimationFrame` durante unos 900 ms y paran.
  - Debajo, la pastilla del comando de tests y «Cambiar carpeta…».
  - Si no hay repositorio, se queda «Elegir carpeta…» como en §12.2.
- [ ] **Paso 6: paso 6.**
  - Tres tarjetas de cristal con `starterIdeas`. Al tocar una: se termina la bienvenida sin vuelo, se escribe `prompt` en `#new-task` y se le da el foco. No se envía.
  - Pastillas «Generar un flujo a medida», reutilizando `starterActions.flow`, e «Ir a la ciudad».
- [ ] **Paso 7: textos** en `ns/welcome.{es,en}`, con los títulos, descripciones y subfunciones de las 6 historias, las ideas y los presets.
- [ ] **Paso 8: tests de render.**
  - El paso 2 muestra la historia 1 con 6 segmentos.
  - El paso 3 sin CLIs muestra las acciones.
  - El paso 4 muestra N edificios.
  - El paso 6 muestra 3 ideas.
- [ ] **Paso 9: gate y commit.**
  - CSS en 89301 B.
  - El index más Lumi no crece, porque todo va en el chunk de la bienvenida.
  - Mensaje: `feat(desktop): animated welcome scenes — feature stories, AI orbit, mini city, starter ideas`, con el trailer.

---

### Tarea 15: «Primeros pasos» en el panel de Lumi (spec §13.3)

**Archivos:**
- Crear:
  - `state/checklist.ts` con su test.
  - `components/lumi/ChecklistSection.tsx` con su test.
  - `components/lumi/Confetti.tsx`, en CSS local y cargado en diferido con el panel.
- Modificar:
  - `state/store.ts`: el campo `checklist` y la detección dentro de `apply()`.
  - `components/lumi/LumiPanel.tsx`: la sección.
  - `components/lumi/LumiFloating.tsx`: el indicador discreto.
  - i18n: claves `checklist.*`. Van en el diccionario principal si caben en el tope; si no, en un espacio de nombres `checklist` cargado con el panel.

**Interfaces que produce:**
- `type ChecklistItem = 'ai' | 'repo' | 'task' | 'merge' | 'flow' | 'rule'`
- `CHECKLIST: ChecklistItem[]`, en ese orden.
- `CHECKLIST_KEY = 'nexo.lumi.checklist'`
- `readChecklist(storage?)`: devuelve `{ done: ChecklistItem[]; dismissed: boolean }`, con la lectura dentro de `try`.
- `writeChecklist(s, storage?)`.
- `checklistFrom(evt, snapshotLike, prev): ChecklistItem[]`: función pura que devuelve los puntos nuevos que completa este evento. Revisa los nombres reales de los eventos en `packages/shared/src/types.ts`.
  - `ai`: hay algún proveedor listo en el snapshot.
  - `repo`: el snapshot tiene `repoPath`.
  - `task`: `task.created`.
  - `merge`: el evento de fusión de un worktree.
  - `flow`: arranca o termina un flujo.
  - `rule`: se crea una regla en el Context Hub.
- Un punto marcado nunca se desmarca: unión monótona.

- [ ] **Paso 1: tests de `checklist.ts`.**
  - Cada punto se detecta con su evento.
  - El orden no cambia.
  - Es monótona: un evento posterior no quita puntos.
  - Lectura y escritura, incluido un almacenamiento que lanza error.
  - Con el estado guardado completo, no se recalcula.
- [ ] **Paso 2: comprobar que falla, implementar y comprobar que pasa.**
- [ ] **Paso 3: store.**
  - **Detección:** en `apply()`, llamar a `checklistFrom`. Si hay puntos nuevos: guardarlos, hacer `set({ checklist })` y, si la mascota está activa, encolar un globo de celebración `kind: 'explore'` con `mood: 'success'` y el texto `checklist.cheer {n}`, o `checklist.allDone` al completar los 6. Ese tipo de globo no depende de las preferencias.
  - **Snapshot:** marcar `ai` y `repo` sin globo la primera vez, para no felicitar al abrir la app.
  - **Selectores:** estables. `checklistDone` es un número.
- [ ] **Paso 4: `<ChecklistSection>` en el panel.**
  - **Cabecera:** un anillo SVG de n/6 que transiciona `stroke-dashoffset`, la etiqueta en mono «Panel de Lumi» y el título.
  - **Lista:** los 6 puntos. Los hechos aparecen tachados y con ✓. Cada pendiente tiene un enlace a su acción, usando lo que ya existe:
    - `task`: el foco en `#new-task`;
    - `flow`: `setSection('workflows')`;
    - `rule`: ir a Context Hub → Reglas (busca cómo abre la paleta esa pestaña);
    - `merge`: ir a Tareas o Worktrees;
    - `ai`: `openSettings('providers')`;
    - `repo`: `pickAndAddRepo`.
  - **Al completar los 6:** se muestra «¡Ya dominas Nexo!» con un botón «Ocultar», que guarda `dismissed`.
  - **Mascota apagada:** no se renderiza.
- [ ] **Paso 5: indicador y confeti.**
  - **Indicador en `LumiFloating`:** mientras queden puntos y no esté oculto, un pequeño arco o punto de progreso sobre Lumi, en estilo inline y sin animación en reposo.
  - **Confeti:** al llegar un globo de celebración, un `<Confetti>` CSS junto a Lumi durante unos 1,1 s y luego se desmonta. Con movimiento reducido no aparece.
- [ ] **Paso 6: tests de render** de la sección con 0, 3 y 6 puntos, con la mascota apagada y con «Ocultar».
- [ ] **Paso 7: gate y commit.**
  - Index más Lumi ≤ 168 kB.
  - CSS en 89301 B.
  - Mensaje: `feat(desktop): Lumi's getting-started checklist`, con el trailer.

---

### Tarea 16 (controlador y usuario): gate final, prueba real y documentación

- [ ] **Paso 1: gate completo.**
  - `pnpm turbo run typecheck test --force` → todo en verde;
  - build del escritorio → CSS ≤ 90 kB e index ≤ 153.64 + 10 kB;
  - `grep -c ZodError` sobre el index → 0;
  - `check-i18n` → 0.
- [ ] **Paso 2: prueba con la app real.**
  - Antes de arrancar: `node scripts/package-core.mjs`, y comprobar que los puertos 1420/4317 están libres.
  - Después, `pnpm app`.
  - Con el usuario:
    - recorrer las 7 secciones (teclado, ventana estrecha, enlace desde Doctor y desde la cuota);
    - Lumi en la barra superior: idle, una tarea real en marcha (working), terminada (globo de éxito, flash), fallida (globo de error);
    - abrir el panel;
    - Lumi en la ciudad: bola de luz hacia el edificio;
    - las pantallas vacías;
    - apagar el interruptor: vuelven los toasts y desaparece Lumi.
- [ ] **Paso 3: documentación.**
  - README.md / README.es.md: Ajustes por secciones y Lumi.
  - docs/STATUS.md / docs/ESTADO.md: Fase 20.
  - El §11 de la spec: notas de implementación y decisiones (la cola de globos sin hora de reinicio, el toast de deshacer que se mantiene, etc.).
  - Commit `docs: document settings sections and Lumi (phase 20)`.
- [ ] **Paso 4: antes de hacer push.** Comprobar que `git status -sb` muestra `feat/phase-20-settings-lumi` y que la punta de la rama es el último commit. Después, la revisión final de toda la rama, y preguntar al usuario antes de hacer push o abrir el PR.
