import { useEffect, useState } from 'react';
import { useT } from '../../i18n';
import { browserPatch, hasCredentials, hostsText } from '../../state/browserAddress';
import { useHub } from '../../state/store';
import { cx } from '../../components/primitives';
import { Section } from './shared';

const FIELD = 'w-full border border-line bg-surface px-4 text-[12.5px] text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none';

/** Address, notes and allowed sites for browser steps, per repository (Fase 27). No credentials on purpose. */
export function BrowserTestCard() {
  const t = useT();
  const send = useHub((s) => s.send);
  const saved = useHub((s) => s.settings?.browser);
  const [url, setUrl] = useState(saved?.url ?? '');
  const [hints, setHints] = useState(saved?.hints ?? '');
  const savedHosts = hostsText(saved);
  const [hosts, setHosts] = useState(savedHosts);
  // One effect per field: saving the notes must not wipe a rejected address and its warning.
  useEffect(() => setUrl(saved?.url ?? ''), [saved?.url]);
  useEffect(() => setHints(saved?.hints ?? ''), [saved?.hints]);
  useEffect(() => setHosts(savedHosts), [savedHosts]);
  const rejected = hasCredentials(url);
  const hostsRejected = hosts.split('\n').some(hasCredentials);

  const save = () => {
    const browser = browserPatch({ url, hints, hosts }, saved);
    if (browser) send({ c: 'settings.update', patch: { browser } });
  };

  return (
    <Section title={t('settings.browser.title')} hint={t('settings.browser.hint')}>
      <p className="label-mono mb-2">{t('settings.browser.url')}</p>
      <input
        aria-label={t('settings.browser.url')}
        aria-invalid={rejected || undefined}
        aria-describedby={rejected ? 'browser-url-warning' : undefined}
        type="url"
        value={url}
        // i18n-ignore: example address
        placeholder="https://my-app.test/login"
        onChange={(e) => setUrl(e.target.value)}
        onBlur={save}
        className={cx(FIELD, 'h-10 rounded-full font-mono')}
      />
      {rejected && (
        <p id="browser-url-warning" role="alert" className="mt-1.5 text-xs text-warning">
          {t('settings.browser.credentials')}
        </p>
      )}
      <p className="label-mono mb-2 mt-4">{t('settings.browser.hints')}</p>
      <textarea aria-label={t('settings.browser.hints')} rows={3} value={hints} onChange={(e) => setHints(e.target.value)} onBlur={save} className={cx(FIELD, 'rounded-[14px] py-2')} />
      <p className="mt-1.5 text-xs text-text-muted">{t('settings.browser.hintsNote')}</p>
      <p className="label-mono mb-2 mt-4">{t('settings.browser.hosts')}</p>
      <textarea aria-label={t('settings.browser.hosts')} aria-invalid={hostsRejected || undefined} aria-describedby={hostsRejected ? 'browser-hosts-warning' : undefined} rows={3} spellCheck={false} value={hosts} onChange={(e) => setHosts(e.target.value)} onBlur={save} className={cx(FIELD, 'rounded-[14px] py-2 font-mono')} />
      {hostsRejected && (
        <p id="browser-hosts-warning" role="alert" className="mt-1.5 text-xs text-warning">
          {t('settings.browser.credentials')}
        </p>
      )}
      <p className="mt-1.5 text-xs text-text-muted">{t('settings.browser.hostsNote')}</p>
      <p className="mt-2 text-xs text-warning">{t('settings.browser.warning')}</p>
    </Section>
  );
}
