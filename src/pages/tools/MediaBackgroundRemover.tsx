import { lazy, Suspense } from 'react';
import { useNavigate } from 'react-router-dom';
import { Spinner } from '../../components/ui';
import { MediaModeSwitch, type MediaChrome, type MediaMode } from '../../components/MediaModeSwitch';

// Split per mode so choosing Video does not download the image workflow's chunk.
const RemoveBgImagePage = lazy(() => import('../tools/RemoveBgImage'));
const RemoveBgVideoPage = lazy(() => import('../tools/RemoveBgVideo'));

const Loading = () => (
  <div style={{ display: 'grid', placeItems: 'center', padding: 48 }}>
    <Spinner size={18} />
  </div>
);

/** One entry point for the image and video cut-out workflows. */
export default function MediaBackgroundRemoverPage({ media }: { media: MediaMode }) {
  const navigate = useNavigate();
  const heading: MediaChrome = {
    title: 'Media Background Remover',
    icon: 'mask',
    switch: (
      <MediaModeSwitch
        value={media}
        onChange={(mode) => navigate(mode === 'video' ? '/app/media-bg-remover/video' : '/app/media-bg-remover')}
      />
    ),
  };

  return (
    <Suspense fallback={<Loading />}>
      {media === 'video' ? <RemoveBgVideoPage chrome={heading} /> : <RemoveBgImagePage chrome={heading} />}
    </Suspense>
  );
}
