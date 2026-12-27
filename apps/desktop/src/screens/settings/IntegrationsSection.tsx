import { useEffect, useState } from 'react';
import { useT } from '../../i18n';
import { useHub } from '../../state/store';
import { Section } from './shared';

export function IntegrationsSection() {
  const t = useT();
  const settings = useHub((s) => s.settings);
  const send = useHub((s) => s.send);
  const [jiraBaseUrl, setJiraBaseUrl] = useState(settings?.integrations?.jira?.baseUrl ?? '');
  const [jiraEmail, setJiraEmail] = useState(settings?.integrations?.jira?.email ?? '');
  const [jiraToken, setJiraToken] = useState(settings?.integrations?.jira?.apiToken ?? '');
  const [linearKey, setLinearKey] = useState(settings?.integrations?.linear?.apiKey ?? '');
  useEffect(() => {
    setJiraBaseUrl(settings?.integrations?.jira?.baseUrl ?? '');
    setJiraEmail(settings?.integrations?.jira?.email ?? '');
    setJiraToken(settings?.integrations?.jira?.apiToken ?? '');
    setLinearKey(settings?.integrations?.linear?.apiKey ?? '');
  }, [settings?.integrations]);

  if (!settings) return null;

  return (
    <>
      <Section
        title={t('settings.tickets.title')}
        hint={t('settings.tickets.hint')}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="label-mono">{t('settings.tickets.jiraDomain')}</span>
            <input
              value={jiraBaseUrl}
              onChange={(e) => setJiraBaseUrl(e.target.value)}
              onBlur={() =>
                send({
                  c: 'settings.update',
                  patch: {
                    integrations: {
                      ...(settings.integrations ?? {}),
                      jira: { baseUrl: jiraBaseUrl.trim() || undefined, email: jiraEmail.trim() || undefined, apiToken: jiraToken.trim() || undefined },
                    },
                  },
                })
              }
              placeholder={t('settings.tickets.jiraDomainPlaceholder')}
              className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="label-mono">{t('settings.tickets.jiraEmail')}</span>
            <input
              value={jiraEmail}
              onChange={(e) => setJiraEmail(e.target.value)}
              onBlur={() =>
                send({
                  c: 'settings.update',
                  patch: {
                    integrations: {
                      ...(settings.integrations ?? {}),
                      jira: { baseUrl: jiraBaseUrl.trim() || undefined, email: jiraEmail.trim() || undefined, apiToken: jiraToken.trim() || undefined },
                    },
                  },
                })
              }
              placeholder={t('settings.tickets.jiraEmailPlaceholder')}
              className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="label-mono">{t('settings.tickets.jiraToken')}</span>
            <input
              type="password"
              value={jiraToken}
              onChange={(e) => setJiraToken(e.target.value)}
              onBlur={() =>
                send({
                  c: 'settings.update',
                  patch: {
                    integrations: {
                      ...(settings.integrations ?? {}),
                      jira: { baseUrl: jiraBaseUrl.trim() || undefined, email: jiraEmail.trim() || undefined, apiToken: jiraToken.trim() || undefined },
                    },
                  },
                })
              }
              // i18n-ignore: credential format
              placeholder="ATATT3x…"
              className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="label-mono">{t('settings.tickets.linearKey')}</span>
            <input
              type="password"
              value={linearKey}
              onChange={(e) => setLinearKey(e.target.value)}
              onBlur={() =>
                send({
                  c: 'settings.update',
                  patch: {
                    integrations: {
                      ...(settings.integrations ?? {}),
                      linear: { apiKey: linearKey.trim() || undefined },
                    },
                  },
                })
              }
              // i18n-ignore: credential format
              placeholder="lin_api_…"
              className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
            />
          </label>
        </div>
        <p className="mt-2 text-xs text-text-muted">{t('settings.tickets.saveHint')}</p>
      </Section>
    </>
  );
}
