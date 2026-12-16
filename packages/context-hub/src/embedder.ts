import { EMBED_DIM } from '@hub/db';

export interface Embedder {
  readonly dim: number;
  embed(texts: string[]): Promise<Float32Array[]>;
}

/**
 * Local multilingual embeddings with transformers.js (ADR-0004). The model (~120 MB) is
 * downloaded from the Hugging Face hub on first use and cached in `cacheDir`;
 * after that it runs fully offline.
 */
export class LocalEmbedder implements Embedder {
  readonly dim = EMBED_DIM;
  private pipe?: Promise<(texts: string[], opts: object) => Promise<{ tolist(): number[][] }>>;

  constructor(
    private readonly cacheDir?: string,
    private readonly model = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
  ) {}

  private load() {
    this.pipe ??= (async () => {
      const t = await import('@huggingface/transformers');
      if (this.cacheDir) t.env.cacheDir = this.cacheDir;
      const extractor = await t.pipeline('feature-extraction', this.model, { dtype: 'q8' });
      return extractor as unknown as (texts: string[], opts: object) => Promise<{ tolist(): number[][] }>;
    })();
    return this.pipe;
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const extractor = await this.load();
    const out = await extractor(texts, { pooling: 'mean', normalize: true });
    return out.tolist().map((v) => Float32Array.from(v));
  }
}

/**
 * Deterministic bag-of-words hashing embedder for tests: similar wording gives
 * similar vectors, without downloading a model.
 */
export class HashEmbedder implements Embedder {
  readonly dim = EMBED_DIM;

  async embed(texts: string[]): Promise<Float32Array[]> {
    return texts.map((text) => {
      const v = new Float32Array(this.dim);
      for (const word of text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/\W+/)) {
        if (!word) continue;
        let h = 2166136261;
        for (const ch of word) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
        v[Math.abs(h) % this.dim]! += 1;
      }
      const norm = Math.hypot(...v) || 1;
      return v.map((x) => x / norm);
    });
  }
}
