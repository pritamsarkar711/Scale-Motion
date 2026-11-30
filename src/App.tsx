import { useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { Toasts } from './components/ui';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useSession } from './state/session';
import { useSettings } from './state/settings';
import { refreshEngines } from './engine/vault';
import OnboardingPage from './pages/Onboarding';
import AuthPage from './pages/Auth';
import OverviewPage from './pages/Overview';
import ModelsPage from './pages/Models';
import SettingsPage from './pages/Settings';
import SubscriptionPage from './pages/Subscription';
import AdminPage from './pages/Admin';
import NotFoundPage from './pages/NotFound';
import UpscaleImagePage from './pages/tools/UpscaleImage';
import UpscaleVideoPage from './pages/tools/UpscaleVideo';
import RemoveBgImagePage from './pages/tools/RemoveBgImage';
import RemoveBgVideoPage from './pages/tools/RemoveBgVideo';
import HtmlImagePage from './pages/tools/HtmlImage';
import HtmlMp4Page from './pages/tools/HtmlMp4';
import HtmlEpsPage from './pages/tools/HtmlEps';
import HtmlSvgPage from './pages/tools/HtmlSvg';
import MotionVideoPage from './pages/tools/MotionVideo';
import ImageToVideoPage from './pages/tools/ImageToVideo';
import BackgroundsPage from './pages/tools/Backgrounds';
import MetadataPage from './pages/tools/Metadata';
import VectorGeneratorPage from './pages/tools/VectorGenerator';
import ImageToVectorPage from './pages/tools/ImageToVector';
import AdobeStockPage from './pages/tools/AdobeStock';

function Splash({ label }: { label: string }) {
  return (
    <div style={{ height: '100%', display: 'grid', placeItems: 'center', background: 'var(--paper)' }}>
      <div className="col" style={{ alignItems: 'center', gap: 12 }}>
        <div
          style={{
            width: 44,
            height: 44,
            border: '1px solid var(--line-strong)',
            borderRadius: 3,
            display: 'grid',
            placeItems: 'center',
            background: 'var(--surface)',
          }}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--ink)" strokeWidth="1.6">
            <path d="M4 16.5 9 11l3.5 3.5L20 6.5" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M4 20h16" strokeLinecap="round" opacity="0.35" />
          </svg>
        </div>
        <span className="small muted">{label}</span>
      </div>
    </div>
  );
}

function RequireAuth({ children }: { children: React.ReactNode }) {
  const status = useSession((s) => s.status);
  const location = useLocation();
  if (status === 'loading') return <Splash label="Opening Scalmo" />;
  if (status !== 'authenticated') {
    return <Navigate to="/auth" replace state={{ from: location.pathname }} />;
  }
  return <>{children}</>;
}

function Routed() {
  const location = useLocation();
  return (
    <ErrorBoundary resetKey={location.pathname}>
      <Routes>
        <Route path="/" element={<Entry />} />
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/auth" element={<AuthPage />} />
        <Route
          path="/app"
          element={
            <RequireAuth>
              <AppShell />
            </RequireAuth>
          }
        >
          <Route index element={<OverviewPage />} />
          <Route path="upscale-image" element={<UpscaleImagePage />} />
          <Route path="upscale-video" element={<UpscaleVideoPage />} />
          <Route path="remove-bg-image" element={<RemoveBgImagePage />} />
          <Route path="remove-bg-video" element={<RemoveBgVideoPage />} />
          <Route path="html-png" element={<HtmlImagePage format="png" />} />
          <Route path="html-jpg" element={<HtmlImagePage format="jpg" />} />
          <Route path="html-mp4" element={<HtmlMp4Page />} />
          <Route path="html-eps" element={<HtmlEpsPage />} />
          <Route path="html-svg" element={<HtmlSvgPage />} />
          <Route path="motion-video" element={<MotionVideoPage />} />
          <Route path="image-to-video" element={<ImageToVideoPage />} />
          <Route path="backgrounds" element={<BackgroundsPage />} />
          <Route path="metadata" element={<MetadataPage />} />
          <Route path="eps-generator" element={<VectorGeneratorPage format="eps" />} />
          <Route path="svg-generator" element={<VectorGeneratorPage format="svg" />} />
          <Route path="ai-generator" element={<VectorGeneratorPage format="ai" />} />
          <Route path="image-to-vector" element={<ImageToVectorPage />} />
          <Route path="adobe-stock" element={<AdobeStockPage />} />
          <Route path="models" element={<ModelsPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="subscription" element={<SubscriptionPage />} />
          <Route path="admin" element={<AdminPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </ErrorBoundary>
  );
}

function Entry() {
  const status = useSession((s) => s.status);
  const onboardingDone = useSettings((s) => s.onboardingDone);
  if (status === 'loading') return <Splash label="Starting" />;
  if (!onboardingDone) return <Navigate to="/onboarding" replace />;
  if (status !== 'authenticated') return <Navigate to="/auth" replace />;
  return <Navigate to="/app" replace />;
}

export default function App() {
  const init = useSession((s) => s.init);

  useEffect(() => {
    void init();
    void refreshEngines();
  }, [init]);

  return (
    <HashRouter>
      <Routed />
      <Toasts />
    </HashRouter>
  );
}
