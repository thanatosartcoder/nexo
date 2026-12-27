import { QuotasPanel } from '../components/QuotasPanel';
import { WeeklyReport } from '../components/WeeklyReport';
import { useT } from '../i18n';

export function QuotasScreen() {
  const t = useT();
  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl space-y-4 pb-8">
        <h1 className="px-1 text-3xl font-light tracking-tight text-text">{t('quotas.title')}</h1>
        <p className="px-1 text-sm leading-relaxed text-text-2">{t('quotas.intro')}</p>
        <QuotasPanel />
        <WeeklyReport />
      </div>
    </div>
  );
}
