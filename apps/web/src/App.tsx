import { Component, lazy, Suspense, type ErrorInfo, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';

// Strict code-splitting: `/remote` must never pull `audio/*` or WebGPU code.
const StudioPage = lazy(() => import('./pages/StudioPage'));
const TvPage = lazy(() => import('./pages/TvPage'));
const RemotePage = lazy(() => import('./pages/RemotePage'));

function PageFallback() {
  return <div className="boot">กำลังโหลด…</div>;
}

interface ErrorBoundaryState {
  error: Error | null;
}

class RouteErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Keep failure visible in fallback UI rather than unmounting into a blank #root.
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="boot" role="alert">
        <section className="error-card">
          <h1 className="error-card__title">หน้านี้แสดงผลขัดข้องชั่วคราว</h1>
          <p className="error-card__desc">
            อาจเกิดจากแคชเวอร์ชันเก่าหรือไฟล์กำลังอัปเดต ลองรีเฟรชหน้านี้เพื่อโหลดใหม่อีกครั้ง
          </p>
          <p className="error-card__detail">{this.state.error.message || 'Unknown render error'}</p>
          <div className="error-card__actions">
            <button type="button" className="btn btn--accent" onClick={() => window.location.reload()}>
              โหลดหน้านี้ใหม่
            </button>
            <a className="btn btn--outline" href="/studio">
              กลับหน้าสตูดิโอ
            </a>
          </div>
        </section>
      </main>
    );
  }
}

export default function App() {
  return (
    <RouteErrorBoundary>
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/" element={<Navigate to="/studio" replace />} />
          <Route path="/studio" element={<StudioPage />} />
          <Route path="/tv" element={<TvPage />} />
          <Route path="/remote" element={<RemotePage />} />
          <Route path="*" element={<Navigate to="/studio" replace />} />
        </Routes>
      </Suspense>
    </RouteErrorBoundary>
  );
}
