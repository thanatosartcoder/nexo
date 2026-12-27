type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Reads a key; `null` when missing or when storage is unusable. The `localStorage` access is inside the try because it can throw when blocked. */
export function readKey(key: string, storage?: Pick<Storage, 'getItem'>): string | null {
  try {
    return (storage ?? (typeof localStorage === 'undefined' ? undefined : localStorage))?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** Writes a key; a private-mode failure just means it is not remembered. */
export function writeKey(key: string, value: string, storage?: Pick<Store, 'setItem'>): void {
  try {
    (storage ?? (typeof localStorage === 'undefined' ? undefined : localStorage))?.setItem(key, value);
  } catch {
    /* not remembered */
  }
}
