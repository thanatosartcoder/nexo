import type { GlobalDb } from '@hub/db';
import type { ModelRef, ProviderAdapter } from '@hub/shared';

/** Which providers are installed and every model they offer. Shared by all open repos: so are the adapters. */
export interface CatalogData {
  installed: ReadonlySet<ProviderAdapter>;
  models: ReadonlyMap<string, ModelRef>;
}

/** Asks every CLI at once: each answer takes 0.2–2 s. The result keeps the order of the adapters. */
export async function readCatalog(adapters: ProviderAdapter[]): Promise<CatalogData> {
  const lists = await Promise.all(adapters.map(async (a) => ((await a.isInstalled()) ? await a.listModels() : undefined)));
  const installed = new Set<ProviderAdapter>();
  const models = new Map<string, ModelRef>();
  lists.forEach((list, i) => {
    if (!list) return;
    installed.add(adapters[i]!);
    for (const m of list) models.set(m.id, { provider: m.provider, model: m.id, label: m.label });
  });
  return { installed, models };
}

const KEY = 'model_catalog';

/** Remembers the last catalog so the next start does not wait for the CLIs. */
export function saveCatalog(db: GlobalDb, data: CatalogData): void {
  const value = JSON.stringify({ installed: [...data.installed].map((a) => a.id), models: [...data.models.values()] });
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE value <> excluded.value').run(KEY, value);
}

/** The catalog of the last session; undefined when there is none, it is unreadable or it has no models. */
export function savedCatalog(db: GlobalDb, adapters: ProviderAdapter[]): CatalogData | undefined {
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY) as { value: string } | undefined;
    if (!row) return undefined;
    const { installed: ids, models: list } = JSON.parse(row.value) as { installed: string[]; models: ModelRef[] };
    const installed = new Set(adapters.filter((a) => ids.includes(a.id)));
    const providers = new Set([...installed].map((a) => a.provider));
    const models = new Map(list.filter((m) => providers.has(m.provider)).map((m) => [m.model, m]));
    return models.size ? { installed, models } : undefined;
  } catch {
    return undefined;
  }
}
