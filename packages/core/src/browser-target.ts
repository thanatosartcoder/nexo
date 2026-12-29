import http from 'node:http';
import https from 'node:https';
import { msg, type Msg } from '@hub/shared';

const TIMEOUT_MS = 10_000;
const HOST = /^(\*\.)?[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i;
/** A plain host name or an IPv6 literal (`URL` writes IPv4 as digits): nothing the resolver rule could read as syntax. */
const URL_HOST = /^(\[[\da-f:.]+\]|[\w.-]+)$/i;

/** The address to test: http(s), without credentials, which would end up in messages and on the command line. */
export function parseTestUrl(raw: string): URL | undefined {
  try {
    const url = new URL(raw.trim());
    const web = url.protocol === 'http:' || url.protocol === 'https:';
    return web && !url.username && !url.password && URL_HOST.test(url.hostname) ? url : undefined;
  } catch {
    return undefined;
  }
}

/** Bare hosts for the browser's resolver rule. The rule is comma separated, so anything odd is dropped. */
export function cleanHosts(raw: readonly string[]): string[] {
  const out = raw.map((h) => {
    const host = h.trim();
    return host.includes('://') ? (parseTestUrl(host)?.hostname ?? '') : host.replace(/:\d+$/, '');
  });
  return [...new Set(out.filter((h) => HOST.test(h)))];
}

/**
 * Whether the app answers. Certificates are not verified here: Node doesn't know local authorities such as Valet's,
 * nothing is sent and only the status is read. The browser does verify them.
 */
export function checkAddress(url: URL): Promise<Msg | undefined> {
  return new Promise((resolve) => {
    const done = (m?: Msg) => {
      clearTimeout(timer);
      req.destroy();
      resolve(m);
    };
    const failed = (detail: string) => done(msg('browser.unreachable', { url: url.href, detail }));
    const req = (url.protocol === 'https:' ? https : http).get(url, { rejectUnauthorized: false } as https.RequestOptions, (res) => {
      const status = res.statusCode ?? 0;
      done(status >= 500 ? msg('browser.httpError', { url: url.href, status }) : undefined);
    });
    const timer = setTimeout(() => failed('timeout'), TIMEOUT_MS);
    req.on('error', (err: NodeJS.ErrnoException) => failed(err.code ?? err.message));
  });
}
