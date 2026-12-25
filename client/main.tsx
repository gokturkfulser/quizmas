import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { studio } from './lib/theme';
import { FxCanvas } from './components/FxCanvas';
import { Spinner } from './components/Status';
import { StudioBackdrop, StudioDecor } from './components/studio/Studio';
import './styles.css';

// Host ve oyuncu ekranları ayrı chunk'lar: telefona host kodu inmez.
const Host = lazy(() => import('./pages/Host'));
const Play = lazy(() => import('./pages/Play'));

const isHost = location.pathname.replace(/\/+$/, '') === '/host';
document.documentElement.classList.toggle('tv', isHost);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {studio ? (
      <>
        <StudioBackdrop />
        <StudioDecor />
        <FxCanvas snow={0} />
      </>
    ) : (
      <>
        <div className="backdrop" aria-hidden />
        <FxCanvas snow={isHost ? 1 : 0.8} />
      </>
    )}
    <Suspense fallback={<Spinner />}>{isHost ? <Host /> : <Play />}</Suspense>
  </StrictMode>,
);
