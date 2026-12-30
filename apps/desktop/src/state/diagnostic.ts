import type { CliToolStatus, DoctorReport } from '@hub/shared';

export interface DiagnosticInput {
  version: string;
  report: DoctorReport;
  cliTools: CliToolStatus[];
  log: string[];
  repos: { path: string; name: string }[];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Removes what identifies the person or their projects. The text is shown before it is copied. */
export function redact(text: string, repos: { path: string; name: string }[]): string {
  let out = text;
  const users = new Set<string>();
  // The longest path first, so a repo inside another is not cut in half.
  const byLength = repos.map((r, i) => ({ ...r, tag: `<repo ${i + 1}>` })).sort((a, b) => b.path.length - a.path.length);
  for (const r of byLength) if (r.path) out = out.replace(new RegExp(escape(r.path).replace(/\\\\|\//g, '[\\\\/]+'), 'gi'), r.tag);
  out = out.replace(/((?:\/Users|\/home|[a-z]:[\\/]+Users)[\\/]+)([^\\/\n"':]+)/gi, (_, base: string, user: string) => {
    users.add(user);
    return `${base}<user>`;
  });
  out = out
    .replace(/\b(https?:\/\/[^/\s"'<>]+)\/[^\s"'<>]+/gi, '$1/…')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>')
    .replace(/\b(Bearer|Basic)\s+\S+/gi, '$1 <secret>')
    .replace(/\b(gh[pousr]_|github_pat_|sk-|xox[a-z]-|AIza)[\w-]{8,}/g, '<secret>')
    .replace(/\b[A-Za-z0-9+/_-]{32,}={0,2}/g, (m) => (/\d/.test(m) && !m.includes('/') ? '<secret>' : m));
  for (const name of [...users, ...repos.map((r) => r.name)]) {
    if (name.length < 3) continue;
    const i = repos.findIndex((r) => r.name === name);
    out = out.replace(new RegExp(`(?<![\\p{L}\\d])${escape(name)}(?![\\p{L}\\d])`, 'giu'), i >= 0 ? `<repo ${i + 1}>` : '<user>');
  }
  return out;
}

/** Plain text, in English so whoever helps can read it. */
export function buildDiagnostic({ version, report, cliTools, log, repos }: DiagnosticInput): string {
  const s = report.system;
  const text = [
    `Nexo ${version}`,
    s ? `${s.os} ${s.release} ${s.arch} · Node ${s.node}` : 'unknown system',
    '',
    ...cliTools.map((c) => (c.installed ? `${c.label} ${c.version ?? '?'} · ${c.path ?? '?'}` : `${c.label}: not found`)),
    '',
    ...report.checks.map((c) => `[${c.status}] ${c.code}: ${c.detailMsg.message}`),
    '',
    ...log.slice(-50),
  ].join('\n');
  return redact(text, repos);
}
