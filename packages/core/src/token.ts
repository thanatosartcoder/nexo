import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** Where the core keeps the secret the UI needs to connect (ADR-0012). Only the user can read it. */
export const TOKEN_FILE = process.env.HUB_TOKEN_FILE ?? join(homedir(), '.hub-ia', 'core-token');

/** HUB_TOKEN if given; otherwise the token file, created on first use. */
export function coreToken(file = TOKEN_FILE): string {
  if (process.env.HUB_TOKEN) return process.env.HUB_TOKEN;
  if (existsSync(file)) {
    const saved = readFileSync(file, 'utf8').trim();
    if (saved.length >= 32) return saved;
  }
  const token = randomBytes(32).toString('base64url');
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, token + '\n', { mode: 0o600 });
  chmodSync(file, 0o600);
  return token;
}

export function sameToken(given: string | null | undefined, expected: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Browsers send Origin on WebSocket handshakes and do not stop cross-site ones:
 * only the app's own pages may connect. Clients without Origin are local programs.
 */
const APP_ORIGINS = new Set(['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost', 'http://localhost:1420', 'http://127.0.0.1:1420']);

export function allowedOrigin(origin: string | undefined): boolean {
  return !origin || APP_ORIGINS.has(origin);
}
