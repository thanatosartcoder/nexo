import { QuotasPanel } from './components/QuotasPanel';
import { useHub } from './state/store';

/** Menu-bar / tray window (index.html?view=cuotas): the same quota view as the app. */
export function TrayView() {
  const connected = useHub((s) => s.connected);
  const projectName = useHub((s) => s.projectName);
  return (
    <div className="flex h-full flex-col overflow-y-auto p-4">
      <header className="mb-3 flex items-baseline justify-between px-1">
        <h1 className="text-[15px] font-medium text-text">Cuotas y uso</h1>
        <span className="label-mono">{projectName}</span>
      </header>
      {connected === 'connecting' ? <p className="label-mono m-auto">Conectando…</p> : <QuotasPanel />}
    </div>
  );
}
