const CLOUD = /[-:]cloud$/;
/** Ollama cloud models: a `-cloud`/`:cloud` id, or a stub of a few bytes instead of weights. */
export const isCloudModel = (id: string, sizeBytes?: number): boolean => CLOUD.test(id) || (sizeBytes !== undefined && sizeBytes < 1_000_000);
