import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import './index.css';
import { App } from './App';
import { initLocale } from './i18n';
import { connectHub } from './state/hub';
import { useHub } from './state/store';

const TrayView = lazy(() => import('./TrayView').then((m) => ({ default: m.TrayView })));
const QuickCaptureView = lazy(() => import('./QuickCaptureView').then((m) => ({ default: m.QuickCaptureView })));

void connectHub();
// Dev only: lets the browser console drive the store (visual checks).
if (import.meta.env.DEV) (window as unknown as { __hub: typeof useHub }).__hub = useHub;

const view = new URLSearchParams(location.search).get('view');

void initLocale().then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      {view === 'cuotas' ? (
        <Suspense fallback={null}>
          <TrayView />
        </Suspense>
      ) : view === 'quick-capture' ? (
        <Suspense fallback={null}>
          <QuickCaptureView />
        </Suspense>
      ) : (
        <App />
      )}
    </StrictMode>,
  );
});
