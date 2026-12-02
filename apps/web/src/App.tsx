import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';

// Strict code-splitting: `/remote` must never pull `audio/*` or WebGPU code.
const StudioPage = lazy(() => import('./pages/StudioPage'));
const TvPage = lazy(() => import('./pages/TvPage'));
const RemotePage = lazy(() => import('./pages/RemotePage'));

function PageFallback() {
  return <div className="boot">กำลังโหลด…</div>;
}

export default function App() {
  return (
    <Suspense fallback={<PageFallback />}>
      <Routes>
        <Route path="/" element={<Navigate to="/studio" replace />} />
        <Route path="/studio" element={<StudioPage />} />
        <Route path="/tv" element={<TvPage />} />
        <Route path="/remote" element={<RemotePage />} />
        <Route path="*" element={<Navigate to="/studio" replace />} />
      </Routes>
    </Suspense>
  );
}
