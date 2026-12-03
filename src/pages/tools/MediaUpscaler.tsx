import { lazy, Suspense } from 'react';
import { useNavigate } from 'react-router-dom';
import { Spinner } from '../../components/ui';
import { MediaModeSwitch, type MediaChrome, type MediaMode } from '../../components/MediaModeSwitch';

// Split per mode so choosing Video does not download the image workflow's chunk.
const UpscaleImagePage = lazy(() => import('../tools/UpscaleImage'));
const UpscaleVideoPage = lazy(() => import('../tools/UpscaleVideo'));

const Loading = () => (
  <div style={{ display: 'grid', placeItems: 'center', padding: 48 }}>
    <Spinner size={18} />
  </div>
);

/** One entry point for the image and video upscaling workflows. */
export default function MediaUpscalerPage({ media }: { media: MediaMode }) {
  const navigate = useNavigate();
  const heading: MediaChrome = {
    title: 'Media Upscaler',
    icon: 'scan',
    switch: (
      <MediaModeSwitch
        value={media}
        onChange={(mode) => navigate(mode === 'video' ? '/app/media-upscaler/video' : '/app/media-upscaler')}
      />
    ),
  };

  return (
    <Suspense fallback={<Loading />}>
      {media === 'video' ? <UpscaleVideoPage chrome={heading} /> : <UpscaleImagePage chrome={heading} />}
    </Suspense>
  );
}
