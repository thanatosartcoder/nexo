import http from 'node:http';
import https from 'node:https';
import { isIPv6 } from 'node:net';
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

function bareHost(raw: string): string {
  const text = raw.trim();
  if (isIPv6(text)) return bareHost(`[${text}]`);
  const address = text.startsWith('[') ? `http://${text}` : text;
  if (!address.includes('://')) return text.replace(/:\d+$/, '');
  // `*.` is not part of a valid address: the rest is checked without it.
  const plain = address.replace(/^(https?:\/\/)\*\.(?=\w)/i, '$1');
  const host = parseTestUrl(plain)?.hostname ?? '';
  // The rule matches IPv6 addresses without their brackets; a wildcard on one fails HOST.
  return (plain === address ? '' : '*.') + host.replace(/^\[|\]$/g, '');
}

/** Bare hosts for the browser's resolver rule. The rule is comma separated, so anything odd is dropped. */
export function cleanHosts(raw: readonly string[]): string[] {
  return [...new Set(raw.map(bareHost).filter((h) => HOST.test(h) || isIPv6(h)))];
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
