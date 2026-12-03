import { lazy, Suspense, useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Toasts } from './components/ui';
import { Logo } from './components/Logo';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useSession } from './state/session';
import { useSettings } from './state/settings';
import { isDesktop } from './lib/platform';
import LandingPage from './pages/Landing';
import AuthPage from './pages/Auth';
import NotFoundPage from './pages/NotFound';

const AppShell = lazy(() => import('./components/layout/AppShell').then((m) => ({ default: m.AppShell })));
const OnboardingPage = lazy(() => import('./pages/Onboarding'));
const OverviewPage = lazy(() => import('./pages/Overview'));
const ModelsPage = lazy(() => import('./pages/Models'));
const SettingsPage = lazy(() => import('./pages/Settings'));
const SubscriptionPage = lazy(() => import('./pages/Subscription'));
const AdminPage = lazy(() => import('./pages/Admin'));
const WebAccountPage = lazy(() => import('./pages/WebAccount'));
const MediaUpscalerPage = lazy(() => import('./pages/tools/MediaUpscaler'));
const MediaBackgroundRemoverPage = lazy(() => import('./pages/tools/MediaBackgroundRemover'));
const HtmlImagePage = lazy(() => import('./pages/tools/HtmlImage'));
const HtmlMp4Page = lazy(() => import('./pages/tools/HtmlMp4'));
const HtmlEpsPage = lazy(() => import('./pages/tools/HtmlEps'));
const HtmlSvgPage = lazy(() => import('./pages/tools/HtmlSvg'));
const MotionVideoPage = lazy(() => import('./pages/tools/MotionVideo'));
const ImageToVideoPage = lazy(() => import('./pages/tools/ImageToVideo'));
const BackgroundsPage = lazy(() => import('./pages/tools/Backgrounds'));
const MetadataPage = lazy(() => import('./pages/tools/Metadata'));
const VectorGeneratorPage = lazy(() => import('./pages/tools/VectorGenerator'));
const ImageToVectorPage = lazy(() => import('./pages/tools/ImageToVector'));
const AdobeStockPage = lazy(() => import('./pages/tools/AdobeStock'));
const ImageConverterPage = lazy(() => import('./pages/tools/ImageConverter'));
const BatchRenderPage = lazy(() => import('./pages/tools/BatchRender'));
const VectorStudioPage = lazy(() => import('./pages/tools/VectorStudio'));

function Splash({ label }: { label: string }) {
  return (
    <div style={{ height: '100%', display: 'grid', placeItems: 'center', background: 'var(--paper)' }}>
      <div className="col" style={{ alignItems: 'center', gap: 12 }}>
        <Logo size={44} tone="dark" />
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

function studioRoutes() {
  return [
    <Route key="index" index element={<OverviewPage />} />,
    <Route key="media-upscaler" path="media-upscaler" element={<MediaUpscalerPage media="image" />} />,
    <Route key="media-upscaler-video" path="media-upscaler/video" element={<MediaUpscalerPage media="video" />} />,
    <Route key="media-bg-remover" path="media-bg-remover" element={<MediaBackgroundRemoverPage media="image" />} />,
    <Route key="media-bg-remover-video" path="media-bg-remover/video" element={<MediaBackgroundRemoverPage media="video" />} />,
    <Route key="upscale-image" path="upscale-image" element={<Navigate to="/app/media-upscaler" replace />} />,
    <Route key="upscale-video" path="upscale-video" element={<Navigate to="/app/media-upscaler/video" replace />} />,
    <Route key="remove-bg-image" path="remove-bg-image" element={<Navigate to="/app/media-bg-remover" replace />} />,
    <Route key="remove-bg-video" path="remove-bg-video" element={<Navigate to="/app/media-bg-remover/video" replace />} />,
    <Route key="html-png" path="html-png" element={<HtmlImagePage format="png" />} />,
    <Route key="html-jpg" path="html-jpg" element={<HtmlImagePage format="jpg" />} />,
    <Route key="html-mp4" path="html-mp4" element={<HtmlMp4Page />} />,
    <Route key="html-eps" path="html-eps" element={<HtmlEpsPage />} />,
    <Route key="html-svg" path="html-svg" element={<HtmlSvgPage />} />,
    <Route key="batch-render" path="batch-render" element={<BatchRenderPage />} />,
    <Route key="motion-video" path="motion-video" element={<MotionVideoPage />} />,
    <Route key="image-to-video" path="image-to-video" element={<ImageToVideoPage />} />,
    <Route key="backgrounds" path="backgrounds" element={<BackgroundsPage />} />,
    <Route key="metadata" path="metadata" element={<MetadataPage />} />,
    <Route key="vector-generator" path="vector-generator" element={<VectorGeneratorPage />} />,
    <Route key="eps-generator" path="eps-generator" element={<Navigate to="/app/vector-generator" replace />} />,
    <Route key="svg-generator" path="svg-generator" element={<Navigate to="/app/vector-generator" replace />} />,
    <Route key="ai-generator" path="ai-generator" element={<Navigate to="/app/vector-generator" replace />} />,
    <Route key="image-to-vector" path="image-to-vector" element={<ImageToVectorPage />} />,
    <Route key="vector-studio" path="vector-studio" element={<VectorStudioPage />} />,
    <Route key="adobe-stock" path="adobe-stock" element={<AdobeStockPage />} />,
    <Route key="image-converter" path="image-converter" element={<ImageConverterPage />} />,
    <Route key="models" path="models" element={<ModelsPage />} />,
    <Route key="settings" path="settings" element={<SettingsPage />} />,
    <Route key="subscription" path="subscription" element={<SubscriptionPage />} />,
    <Route key="admin" path="admin" element={<AdminPage />} />,
    <Route key="*" path="*" element={<NotFoundPage />} />,
  ];
}

function Routed() {
  const location = useLocation();
  const web = !isDesktop;
  // The dev server opens the desktop shell so the live preview is the app,
  // never a second copy of the marketing site. Production keeps the wall
  // between the storefront and the studio.
  const studioPreview = web && Boolean(import.meta.env?.DEV);
  return (
    <ErrorBoundary resetKey={location.pathname}>
      <Suspense fallback={<Splash label="Opening Scalmo" />}>
        <Routes>
          <Route path="/" element={web ? (studioPreview ? <Navigate to="/app" replace /> : <LandingPage />) : <Entry />} />
          {web ? (
            studioPreview ? (
              <>
                <Route path="/site" element={<LandingPage />} />
                <Route path="/onboarding" element={<Navigate to="/app" replace />} />
                <Route path="/auth" element={<AuthPage />} />
                <Route
                  path="/account"
                  element={
                    <RequireAuth>
                      <WebAccountPage />
                    </RequireAuth>
                  }
                />
                {/* Dev-only window into the studio. Production never mounts this on the web. */}
                <Route path="/app" element={<AppShell />}>
                  {studioRoutes()}
                </Route>
                <Route path="/download" element={<Navigate to="/app" replace />} />
              </>
            ) : (
              <>
                <Route path="/onboarding" element={<Navigate to="/" replace />} />
                <Route path="/auth" element={<AuthPage />} />
                <Route
                  path="/account"
                  element={
                    <RequireAuth>
                      <WebAccountPage />
                    </RequireAuth>
                  }
                />
                {/* The browser is the storefront and account desk. The studio is desktop-only. */}
                <Route path="/app/*" element={<Navigate to="/account" replace />} />
                <Route path="/download" element={<Navigate to="/account" replace />} />
              </>
            )
          ) : (
            <>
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
                {studioRoutes()}
              </Route>
            </>
          )}
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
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
    if (isDesktop) void import('./engine/vault').then(async (m) => {
      await m.refreshEngines();
      await m.reconcileInstalled();
    });
  }, [init]);

  return (
    <HashRouter>
      <Routed />
      <Toasts />
    </HashRouter>
  );
}
