import { lazy, Suspense } from 'react';
import { useNavigate } from 'react-router-dom';
import { Segmented, Spinner, type PageChrome } from '../../components/ui';
import type { IconName } from '../../components/Icons';

// One chunk per output so picking SVG never downloads the MP4 encoder path.
const HtmlImagePage = lazy(() => import('../tools/HtmlImage'));
const HtmlMp4Page = lazy(() => import('../tools/HtmlMp4'));
const HtmlVectorPage = lazy(() => import('../tools/HtmlEps').then((m) => ({ default: m.HtmlVectorPage })));
const BatchRenderPage = lazy(() => import('../tools/BatchRender'));

export type RenderKind = 'png' | 'jpg' | 'mp4' | 'eps' | 'svg' | 'batch';

const KINDS: { value: RenderKind; label: string; icon: IconName; title: string }[] = [
  { value: 'png', label: 'PNG', icon: 'code', title: 'Still image with alpha' },
  { value: 'jpg', label: 'JPG', icon: 'image', title: 'Still image, flattened' },
  { value: 'mp4', label: 'MP4', icon: 'film_frame', title: 'Motion clip' },
  { value: 'eps', label: 'EPS', icon: 'vector-file', title: 'Print-ready vector' },
  { value: 'svg', label: 'SVG', icon: 'html-vector', title: 'Editable paths' },
  { value: 'batch', label: 'Batch', icon: 'layers', title: 'Queue up to 500 files' },
];

const Loading = () => (
  <div style={{ display: 'grid', placeItems: 'center', padding: 48 }}>
    <Spinner size={18} />
  </div>
);

/**
 * One entry point over the five HTML outputs and the batch queue. The formats
 * already share a source document, so switching keeps the paste while each keeps
 * its own settings, artifact and running task.
 */
export default function HtmlRendererPage({ format = 'png' }: { format?: RenderKind }) {
  const navigate = useNavigate();
  const chrome: PageChrome = {
    title: 'HTML Renderer',
    icon: 'code',
    switch: (
      <Segmented
        size="sm"
        value={format}
        onChange={(kind) => navigate(kind === 'png' ? '/app/html-renderer' : `/app/html-renderer/${kind}`)}
        options={KINDS}
      />
    ),
  };

  return (
    <Suspense fallback={<Loading />}>
      {format === 'png' || format === 'jpg' ? (
        <HtmlImagePage chrome={chrome} format={format} />
      ) : format === 'mp4' ? (
        <HtmlMp4Page chrome={chrome} />
      ) : format === 'batch' ? (
        <BatchRenderPage chrome={chrome} />
      ) : (
        <HtmlVectorPage chrome={chrome} format={format} />
      )}
    </Suspense>
  );
}
