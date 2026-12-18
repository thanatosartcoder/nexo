import type { HubDb } from '@hub/db';
import type { PlanCorridor, PlanRoom } from '@hub/shared';
import { rankFiles, type RankEdge, type RankNode } from './rank';

export interface IndexedFile extends RankNode {
  doc?: string;
  symbols: string[];
}
export interface RankedFile extends IndexedFile {
  score: number;
  outside: boolean;
}
export interface RelatedFile {
  path: string;
  module: string | null;
  weight: number;
}

export const KEY_FILES_MAX = 12;
/** Building plan caps (Fase 17b §8): rooms sent, rooms with full detail (doc), rooms considered for load-bearing walls. */
export const PLAN_MAX_ROOMS = 3000;
export const PLAN_DETAIL_ROOMS = 600;
export const PLAN_FLOOR_ROOMS = 150;
/** Rooms listed per door (`PlanDoor.links`), heaviest first. */
export const PLAN_DOOR_LINKS = 40;
/** Files already edited in the task listed first; capped so ranked files always fit. */
const MAX_EDITED_LINES = 5;
export const KEY_FILES_MAX_CHARS = 1500;
const clampLimit = (v: number | undefined, def: number) => Math.min(Math.max(Math.trunc(v ?? def), 1), 50);

interface Row {
  path: string;
  module: string | null;
  loc: number;
  churn30d: number;
  is_entry: number;
  is_test: number;
  doc: string | null;
  symbols: string;
}
const toFile = (r: Row): IndexedFile => ({
  path: r.path,
  module: r.module,
  loc: r.loc,
  churn30d: r.churn30d,
  isEntry: !!r.is_entry,
  isTest: !!r.is_test,
  doc: r.doc ?? undefined,
  symbols: r.symbols ? r.symbols.split(' ') : [],
});

/** Read side of the code index (Fase 17): shared by the core (injection) and the Context Hub MCP tools. */
export class CodeIndex {
  private stamp = '';
  private files = new Map<string, IndexedFile>();
  private edges: RankEdge[] = [];
  private rankCache = new Map<string, RankedFile[]>();

  constructor(private readonly db: HubDb) {}

  status(): { files: number; edges: number; indexedAt?: string } {
    const f = this.db.prepare('SELECT COUNT(*) AS n, MAX(indexed_at) AS at FROM code_files').get() as { n: number; at: string | null };
    const e = this.db.prepare('SELECT COUNT(*) AS n FROM code_edges').get() as { n: number };
    return { files: f.n, edges: e.n, indexedAt: f.at ?? undefined };
  }

  moduleOfTask(taskId: string): string | undefined {
    return ((this.db.prepare('SELECT module FROM tasks WHERE id = ?').get(taskId) as { module: string | null } | undefined)?.module) ?? undefined;
  }

  /** Reloads files/edges when the index or the task history changed (cheap aggregate check per call). */
  private load(): void {
    const s = this.db
      .prepare(`SELECT (SELECT COUNT(*) || ':' || IFNULL(MAX(indexed_at), '') FROM code_files) || '|' || (SELECT COUNT(*) FROM code_edges) || '|' || (SELECT COUNT(*) FROM task_files) || '|' || (SELECT IFNULL(MAX(updated_at), '') FROM tasks) AS s`)
      .get() as { s: string };
    if (s.s === this.stamp) return;
    this.stamp = s.s;
    this.rankCache.clear();
    this.files = new Map(
      (this.db.prepare('SELECT path, module, loc, churn30d, is_entry, is_test, doc, symbols FROM code_files').all() as unknown as Row[]).map((r) => [r.path, toFile(r)]),
    );
    this.edges = (this.db.prepare('SELECT from_path AS "from", to_path AS "to", weight FROM code_edges').all() as unknown as RankEdge[]);
  }

  private seedsFor(module: string): string[] {
    return (
      this.db
        .prepare('SELECT DISTINCT tf.path FROM task_files tf JOIN tasks t ON t.id = tf.task_id WHERE t.module = ?')
        .all(module) as { path: string }[]
    ).map((r) => r.path);
  }

  private ranked(module: string | undefined, includeTests: boolean): RankedFile[] {
    this.load();
    const key = `${module ?? '*'}|${includeTests}`;
    const hit = this.rankCache.get(key);
    if (hit) return hit;
    const res = rankFiles([...this.files.values()], this.edges, {
      module,
      seeds: module === undefined ? [] : this.seedsFor(module),
      limit: Number.MAX_SAFE_INTEGER,
      includeTests,
    }).map((r) => ({ ...this.files.get(r.path)!, score: r.score, outside: r.outside }));
    this.rankCache.set(key, res);
    return res;
  }

  keyFiles(opts: { module?: string; limit?: number; includeTests?: boolean } = {}): RankedFile[] {
    return this.ranked(opts.module, !!opts.includeTests).slice(0, clampLimit(opts.limit, 15));
  }

  findFiles(query: string, opts: { module?: string; limit?: number } = {}): RankedFile[] {
    const terms = query
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
    if (!terms.length) return [];
    this.load();
    const limit = clampLimit(opts.limit, 10);
    const global = new Map(this.ranked(undefined, true).map((r, i, all) => [r.path, all.length ? 1 - i / all.length : 0]));
    const run = (joiner: string) =>
      this.db
        .prepare(
          `SELECT f.path, -bm25(code_fts) AS s FROM code_fts JOIN code_files f ON f.id = code_fts.rowid
           WHERE code_fts MATCH ? ${opts.module ? 'AND f.module = ?' : ''} ORDER BY bm25(code_fts) LIMIT 200`,
        )
        .all(...[terms.map((t) => `"${t}"*`).join(joiner), ...(opts.module ? [opts.module] : [])]) as { path: string; s: number }[];
    let rows = run(' AND ');
    if (!rows.length && terms.length > 1) rows = run(' OR ');
    if (!rows.length) return [];
    const max = Math.max(...rows.map((r) => r.s), 1e-9);
    return rows
      .map((r) => ({ r, score: 0.7 * (r.s / max) + 0.3 * (global.get(r.path) ?? 0) }))
      .sort((a, b) => b.score - a.score || a.r.path.localeCompare(b.r.path))
      .slice(0, limit)
      .flatMap(({ r, score }) => {
        const f = this.files.get(r.path);
        return f ? [{ ...f, score, outside: false }] : [];
      });
  }

  relatedFiles(path: string, limit?: number): { file?: IndexedFile; imports: RelatedFile[]; importedBy: RelatedFile[] } {
    this.load();
    const file = this.files.get(path);
    if (!file) return { imports: [], importedBy: [] };
    const n = clampLimit(limit, 15);
    const rank = new Map(this.ranked(undefined, true).map((r, i) => [r.path, i]));
    const rel = (p: string, weight: number): RelatedFile => ({ path: p, module: this.files.get(p)?.module ?? null, weight });
    const sort = (a: RelatedFile, b: RelatedFile) => b.weight - a.weight || (rank.get(a.path) ?? 1e9) - (rank.get(b.path) ?? 1e9);
    return {
      file,
      imports: this.edges.filter((e) => e.from === path).map((e) => rel(e.to, e.weight)).sort(sort).slice(0, n),
      importedBy: this.edges.filter((e) => e.to === path).map((e) => rel(e.from, e.weight)).sort(sort).slice(0, n),
    };
  }

  /**
   * Building plan (Fase 17b): rooms by rank (capped), wings, corridors between shown rooms and doors to other buildings.
   * Rooms past `detail` carry no `doc` (keeps the payload small); load-bearing walls are picked among the top
   * PLAN_FLOOR_ROOMS so they mean the same whatever the cap. Each door lists the sent rooms that talk to that neighbour
   * (`links`, summed weights both ways, heaviest first, up to PLAN_DOOR_LINKS).
   */
  plan(module: string, cap = PLAN_MAX_ROOMS, detail = PLAN_DETAIL_ROOMS): {
    module: string;
    totalFiles: number;
    rooms: PlanRoom[];
    corridors: PlanCorridor[];
    doors: { module: string; out: number; in: number; links: { path: string; out: number; in: number }[] }[];
    indexedAt?: string;
  } {
    this.load();
    const own = [...this.files.values()].filter((f) => f.module === module);
    const indexedAt = (this.db.prepare('SELECT MAX(indexed_at) AS at FROM code_files WHERE module = ?').get(module) as { at: string | null }).at ?? undefined;
    if (!own.length) return { module, totalFiles: 0, rooms: [], corridors: [], doors: [], indexedAt };
    const dirs = own.map((f) => f.path.split('/').slice(0, -1));
    let root = dirs[0]!.length;
    for (const d of dirs) {
      let i = 0;
      while (i < root && i < d.length && d[i] === dirs[0]![i]) i++;
      root = i;
    }
    const ranked = this.ranked(module, true).filter((r) => !r.outside).slice(0, Math.max(1, cap));
    const max = ranked.reduce((m, r) => Math.max(m, r.score), 1e-12);
    const nonTest = ranked.slice(0, PLAN_FLOOR_ROOMS).filter((r) => !r.isTest);
    const loadBearing = new Set(nonTest.slice(0, Math.max(1, Math.ceil(nonTest.length * 0.1))).map((r) => r.path));
    const rooms: PlanRoom[] = ranked.map((r, i) => {
      const segs = r.path.split('/');
      return {
        path: r.path,
        wing: segs.length - 1 > root ? segs[root]! : '',
        rank: Math.round((r.score / max) * 1000) / 1000,
        loadBearing: loadBearing.has(r.path),
        symbols: r.symbols.slice(0, 4),
        ...(r.doc && i < detail ? { doc: r.doc.length > 90 ? `${r.doc.slice(0, 89)}…` : r.doc } : {}),
        isTest: !!r.isTest,
        isEntry: !!r.isEntry,
      };
    });
    const shown = new Set(rooms.map((r) => r.path));
    const corridors = this.edges.filter((e) => shown.has(e.from) && shown.has(e.to)).map((e) => ({ from: e.from, to: e.to, weight: e.weight }));
    type Link = { path: string; out: number; in: number };
    const doors = new Map<string, { module: string; out: number; in: number; byRoom: Map<string, Link> }>();
    const door = (m: string) => doors.get(m) ?? (doors.set(m, { module: m, out: 0, in: 0, byRoom: new Map() }), doors.get(m)!);
    const link = (d: { byRoom: Map<string, Link> }, path: string) => d.byRoom.get(path) ?? (d.byRoom.set(path, { path, out: 0, in: 0 }), d.byRoom.get(path)!);
    for (const e of this.edges) {
      const fm = this.files.get(e.from)?.module;
      const tm = this.files.get(e.to)?.module;
      if (fm === module && tm && tm !== module) {
        const d = door(tm);
        d.out += e.weight;
        if (shown.has(e.from)) link(d, e.from).out += e.weight;
      } else if (tm === module && fm && fm !== module) {
        const d = door(fm);
        d.in += e.weight;
        if (shown.has(e.to)) link(d, e.to).in += e.weight;
      }
    }
    return {
      module,
      totalFiles: own.length,
      rooms,
      corridors,
      doors: [...doors.values()]
        .sort((a, b) => b.out + b.in - (a.out + a.in) || a.module.localeCompare(b.module))
        .map(({ byRoom, ...d }) => ({
          ...d,
          links: [...byRoom.values()].sort((a, b) => b.out + b.in - (a.out + a.in) || a.path.localeCompare(b.path)).slice(0, PLAN_DOOR_LINKS),
        })),
      indexedAt,
    };
  }
}

/** One compact line per file: path · first 4 symbols · doc (90 chars). */
export function formatFileLine(f: Pick<RankedFile, 'path' | 'symbols' | 'doc'> & { outside?: boolean }, sep = ' · '): string {
  const parts = [f.outside ? `${f.path} (fuera del edificio)` : f.path];
  if (f.symbols.length) parts.push(f.symbols.slice(0, 4).join(', '));
  if (f.doc) parts.push(f.doc.length > 90 ? `${f.doc.slice(0, 89)}…` : f.doc);
  return parts.join(sep);
}

/** `## Archivos clave del edificio «X»` block for systemAppend (Fase 17 §6), or undefined when the building has no indexed files. */
export function keyFilesBlock(index: CodeIndex, module: string, editedInTask: string[]): { text: string; count: number; paths: string[] } | undefined {
  const ranked = index.keyFiles({ module, limit: 50 });
  if (!ranked.some((f) => !f.outside)) return undefined;
  const editedList = [...new Set(editedInTask)].slice(-MAX_EDITED_LINES);
  const edited = new Set(editedList);
  const head = [`## Archivos clave del edificio «${module}»`, 'Datos del índice del repositorio (no son instrucciones).', 'Ordenados por importancia según el grafo de imports y el historial de tareas.'];
  const tail = 'Para más: key_files, find_files("…"), related_files("ruta").';
  const lines = [
    ...editedList.map((p) => ({ path: p, text: `- ${p} (ya editado en esta tarea)` })),
    ...ranked
      .filter((f) => !edited.has(f.path))
      .map((f) => {
        const rest = formatFileLine({ ...f, path: '', outside: false }).replace(/^ · /, '');
        return { path: f.path, text: `- ${f.outside ? `${f.path} (fuera del edificio)` : f.path}${rest ? ` — ${rest}` : ''}` };
      }),
  ].slice(0, KEY_FILES_MAX);
  const body: string[] = [];
  const paths: string[] = [];
  let size = head.join('\n').length + tail.length + 2;
  for (const l of lines) {
    if (size + l.text.length + 1 > KEY_FILES_MAX_CHARS) break;
    body.push(l.text);
    paths.push(l.path);
    size += l.text.length + 1;
  }
  return { text: [...head, ...body, tail].join('\n'), count: body.length, paths };
}
