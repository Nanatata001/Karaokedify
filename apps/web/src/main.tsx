import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './styles.css';

const container = document.getElementById('root');
if (!container) throw new Error('root element is missing from index.html');

createRoot(container).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);

// Auto-recover once if a stale cached shell requests an outdated hashed chunk after deploy.
window.addEventListener('vite:preloadError', (event) => {
  const key = 'karaokedify.preloadReloaded';
  try {
    if (!sessionStorage.getItem(key)) {
      event.preventDefault();
      sessionStorage.setItem(key, '1');
      window.location.reload();
    }
  } catch {
    /* ignore restricted storage */
  }
});

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* ignore SW registration failures in private windows or unsupported origins */
    });
  });
}
