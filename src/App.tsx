import { lazy, Suspense, useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Toasts } from './components/ui';
import { Logo } from './components/Logo';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useSession } from './state/session';
import { useSettings } from './state/settings';
import { startPowerWatch } from './state/power';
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
const HtmlRendererPage = lazy(() => import('./pages/tools/HtmlRenderer'));
const MotionVideoPage = lazy(() => import('./pages/tools/MotionVideo'));
const ImageToVideoPage = lazy(() => import('./pages/tools/ImageToVideo'));
const BackgroundsPage = lazy(() => import('./pages/tools/Backgrounds'));
const MetadataPage = lazy(() => import('./pages/tools/Metadata'));
const VectorGeneratorPage = lazy(() => import('./pages/tools/VectorGenerator'));
const ImageToVectorPage = lazy(() => import('./pages/tools/ImageToVector'));
const AdobeStockPage = lazy(() => import('./pages/tools/AdobeStock'));
const ImageConverterPage = lazy(() => import('./pages/tools/ImageConverter'));
const PngToPsdPage = lazy(() => import('./pages/tools/PngToPsd'));
const TechnicalCheckerPage = lazy(() => import('./pages/tools/TechnicalChecker'));
const SeamlessPatternsPage = lazy(() => import('./pages/tools/SeamlessPatterns'));
const MockupGeneratorPage = lazy(() => import('./pages/tools/MockupGenerator'));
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

function studioRoutes(admin: boolean) {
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
    <Route key="html-renderer" path="html-renderer" element={<HtmlRendererPage format="png" />} />,
    <Route key="html-renderer-png" path="html-renderer/png" element={<HtmlRendererPage format="png" />} />,
    <Route key="html-renderer-jpg" path="html-renderer/jpg" element={<HtmlRendererPage format="jpg" />} />,
    <Route key="html-renderer-mp4" path="html-renderer/mp4" element={<HtmlRendererPage format="mp4" />} />,
    <Route key="html-renderer-eps" path="html-renderer/eps" element={<HtmlRendererPage format="eps" />} />,
    <Route key="html-renderer-svg" path="html-renderer/svg" element={<HtmlRendererPage format="svg" />} />,
    <Route key="html-renderer-batch" path="html-renderer/batch" element={<HtmlRendererPage format="batch" />} />,
    <Route key="html-png" path="html-png" element={<Navigate to="/app/html-renderer" replace />} />,
    <Route key="html-jpg" path="html-jpg" element={<Navigate to="/app/html-renderer/jpg" replace />} />,
    <Route key="html-mp4" path="html-mp4" element={<Navigate to="/app/html-renderer/mp4" replace />} />,
    <Route key="html-eps" path="html-eps" element={<Navigate to="/app/html-renderer/eps" replace />} />,
    <Route key="html-svg" path="html-svg" element={<Navigate to="/app/html-renderer/svg" replace />} />,
    <Route key="batch-render" path="batch-render" element={<Navigate to="/app/html-renderer/batch" replace />} />,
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
    <Route key="technical-checker" path="technical-checker" element={<TechnicalCheckerPage />} />,
    <Route key="seamless-patterns" path="seamless-patterns" element={<SeamlessPatternsPage />} />,
    <Route key="mockup-generator" path="mockup-generator" element={<MockupGeneratorPage />} />,
    <Route key="image-converter" path="image-converter" element={<ImageConverterPage />} />,
    <Route key="png-to-psd" path="png-to-psd" element={<PngToPsdPage />} />,
    <Route key="models" path="models" element={<ModelsPage />} />,
    <Route key="settings" path="settings" element={<SettingsPage />} />,
    <Route key="subscription" path="subscription" element={<SubscriptionPage />} />,
    // The owner desk is not mounted at all for a normal account: the route does
    // not exist, so typing /app/admin lands on the same 404 as any other typo and
    // nothing in the user's panel ever names the section.
    ...(admin ? [<Route key="admin" path="admin" element={<AdminPage />} />] : []),
    <Route key="*" path="*" element={<NotFoundPage />} />,
  ];
}

function Routed() {
  const location = useLocation();
  const admin = useSession((s) => s.admin);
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
                  {studioRoutes(admin)}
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
                {studioRoutes(admin)}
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
    const stopPower = startPowerWatch();
    if (isDesktop) void import('./engine/vault').then(async (m) => {
      await m.refreshEngines();
      await m.reconcileInstalled();
    });
    return stopPower;
  }, [init]);

  return (
    <HashRouter>
      <Routed />
      <Toasts />
    </HashRouter>
  );
}
