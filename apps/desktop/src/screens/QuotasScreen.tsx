import { QuotasPanel } from '../components/QuotasPanel';
import { WeeklyReport } from '../components/WeeklyReport';

export function QuotasScreen() {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl space-y-4 pb-8">
        <h1 className="px-1 text-3xl font-light tracking-tight text-text">Cuotas y uso</h1>
        <p className="px-1 text-sm leading-relaxed text-text-2">
          Porcentaje usado de cada ventana, cuándo se reinicia y si llega con el ritmo de la última hora. El esfuerzo cambia cuánto gasta cada
          agente.
        </p>
        <QuotasPanel />
        <WeeklyReport />
      </div>
    </div>
  );
}
