import { now, type HubDb } from '@hub/db';
import type { Embedder } from './embedder';

export type MemorySource = 'decision' | 'handoff' | 'context' | 'note' | 'doc';

export interface MemoryHit {
  id: number;
  source: MemorySource;
  ref: string | null;
  text: string;
  score: number;
}

/** Reciprocal Rank Fusion constant (the usual default). */
const RRF_K = 60;
/**
 * Max L2 distance between normalized vectors for a semantic hit to count
 * (≈ cosine similarity ≥ 0.28); nearest neighbours beyond it are noise.
 */
const MAX_DISTANCE = 1.2;

/** Spanish and English function words: matching on them only adds noise. */
const STOPWORDS = new Set(
  (
    'a al algo como con cual de del donde el ella ellos en entre es esa ese esta este hay la las le les lo los mas me mi muy ' +
    'no nos o para pero por que se si sin sobre su sus te tu un una uno unos y ya ' +
    'an and are as at be by do for from how in is it of on or that the this to was what when where which who why with'
  ).split(' '),
);

const fold = (w: string) => w.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

/** Content words of a text, lowercased and without accents (for overlap scores). */
export function contentWords(text: string): Set<string> {
  return new Set(
    text
      .split(/[^\p{L}\p{N}_]+/u)
      .map(fold)
      .filter((w) => w.length > 1 && !STOPWORDS.has(w)),
  );
}

/** Turns free text into a safe FTS5 query: quoted content words joined with OR. */
export function ftsQuery(text: string): string | undefined {
  const words = text
    .split(/[^\p{L}\p{N}_]+/u)
    .filter((w) => w.length > 1 && !STOPWORDS.has(fold(w)))
    .slice(0, 24);
  if (words.length === 0) return undefined;
  return words.map((w) => `"${w.replaceAll('"', '')}"`).join(' OR ');
}

/**
 * Project memory with hybrid search (ADR-0004): FTS5 keywords + local
 * embeddings in sqlite-vec, fused with RRF. Works keyword-only when no embedder
 * or no sqlite-vec is available.
 */
export class Memory {
  private backfilling?: Promise<void>;

  constructor(
    private readonly db: HubDb,
    private readonly embedder?: Embedder,
    /** Max wait for an embedding (the model may still be loading or downloading). */
    private readonly embedTimeoutMs = 4_000,
  ) {}

  private get semantic(): boolean {
    return !!this.embedder && this.db.hasVec;
  }

  /** Embeds within the timeout; undefined means "go keyword-only this time". */
  private async embedOne(text: string): Promise<Float32Array | undefined> {
    if (!this.semantic) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<undefined>((r) => (timer = setTimeout(() => r(undefined), this.embedTimeoutMs)));
    try {
      return await Promise.race([this.embedder!.embed([text]).then((v) => v[0]), timeout]);
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Adds vectors to chunks indexed while the model wasn't ready. Runs once at a time. */
  backfill(): Promise<void> {
    if (!this.semantic) return Promise.resolve();
    this.backfilling ??= (async () => {
      try {
        const rows = this.db
          .prepare('SELECT id, text FROM memory_chunks WHERE id NOT IN (SELECT rowid FROM memory_vec)')
          .all() as { id: number; text: string }[];
        for (const r of rows) {
          const [v] = await this.embedder!.embed([r.text]);
          // The chunk may have been replaced meanwhile.
          if (v && this.db.prepare('SELECT 1 FROM memory_chunks WHERE id = ?').get(r.id)) {
            this.db.prepare('INSERT INTO memory_vec (rowid, embedding) VALUES (?, ?)').run(BigInt(r.id), v);
          }
        }
      } catch {
        // Retried on the next index().
      } finally {
        this.backfilling = undefined;
      }
    })();
    return this.backfilling;
  }

  /** Indexes text, replacing whatever was stored before for the same (source, ref). */
  async index(source: MemorySource, ref: string | null, text: string): Promise<number> {
    const vector = await this.embedOne(text);
    if (ref !== null) this.remove(source, ref);
    const { lastInsertRowid } = this.db
      .prepare('INSERT INTO memory_chunks (source, ref, text, at) VALUES (?, ?, ?, ?)')
      .run(source, ref, text, now());
    const id = Number(lastInsertRowid);
    if (vector) this.db.prepare('INSERT INTO memory_vec (rowid, embedding) VALUES (?, ?)').run(BigInt(id), vector);
    else if (this.semantic) void this.backfill();
    return id;
  }

  remove(source: MemorySource, ref: string): void {
    const rows = this.db.prepare('SELECT id FROM memory_chunks WHERE source = ? AND ref = ?').all(source, ref) as { id: number }[];
    for (const { id } of rows) {
      this.db.prepare('DELETE FROM memory_chunks WHERE id = ?').run(id);
      if (this.db.hasVec) this.db.prepare('DELETE FROM memory_vec WHERE rowid = ?').run(BigInt(id));
    }
  }

  /** Removes every chunk whose ref starts with `prefix` (e.g. re-importing a doc file). */
  removeByPrefix(source: MemorySource, prefix: string): void {
    const rows = this.db
      .prepare('SELECT id, ref FROM memory_chunks WHERE source = ?')
      .all(source) as { id: number; ref: string | null }[];
    for (const r of rows) {
      if (!r.ref || !(r.ref === prefix || r.ref.startsWith(`${prefix}#`))) continue;
      this.db.prepare('DELETE FROM memory_chunks WHERE id = ?').run(r.id);
      if (this.db.hasVec) this.db.prepare('DELETE FROM memory_vec WHERE rowid = ?').run(BigInt(r.id));
    }
  }

  /** Semantic neighbours with their distance (empty without embeddings). */
  async nearest(query: string, k = 8, source?: MemorySource): Promise<(Omit<MemoryHit, 'score'> & { distance: number })[]> {
    const vector = await this.embedOne(query);
    if (!vector) return [];
    const rows = this.db
      .prepare('SELECT rowid AS id, distance FROM memory_vec WHERE embedding MATCH ? AND k = ? ORDER BY distance')
      .all(vector, k * 4) as { id: number; distance: number }[];
    const get = this.db.prepare('SELECT id, source, ref, text FROM memory_chunks WHERE id = ?');
    return rows
      .flatMap((r) => {
        const row = get.get(Number(r.id)) as Omit<MemoryHit, 'score'> | undefined;
        return row && (!source || row.source === source) ? [{ ...row, distance: r.distance }] : [];
      })
      .slice(0, k);
  }

  async search(query: string, k = 5): Promise<MemoryHit[]> {
    const pool = Math.max(k * 4, 20);
    const scores = new Map<number, number>();
    const add = (ids: number[]) =>
      ids.forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + 1 / (RRF_K + rank + 1)));

    const q = ftsQuery(query);
    if (q) {
      const rows = this.db
        .prepare('SELECT rowid AS id FROM memory_fts WHERE memory_fts MATCH ? ORDER BY bm25(memory_fts) LIMIT ?')
        .all(q, pool) as { id: number }[];
      add(rows.map((r) => r.id));
    }

    const vector = await this.embedOne(query);
    if (vector) {
      const rows = this.db
        .prepare('SELECT rowid AS id, distance FROM memory_vec WHERE embedding MATCH ? AND k = ? ORDER BY distance')
        .all(vector, pool) as { id: number; distance: number }[];
      add(rows.filter((r) => r.distance <= MAX_DISTANCE).map((r) => Number(r.id)));
    }

    const top = [...scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, k);
    const get = this.db.prepare('SELECT id, source, ref, text FROM memory_chunks WHERE id = ?');
    return top.flatMap(([id, score]) => {
      const row = get.get(id) as Omit<MemoryHit, 'score'> | undefined;
      return row ? [{ ...row, score }] : [];
    });
  }
}
