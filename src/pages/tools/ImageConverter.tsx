import { useState } from 'react';
import { Button, Card, CardHead, Notice, PageHead } from '../../components/ui';
import { Icon, type IconName } from '../../components/Icons';
import { decodeImage, makeCanvas, ctx2d, canvasToBlob, slugName } from '../../engine/image';
import { formatBytes } from '../../lib/platform';
import { isImageFile, saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';

type Target = 'png' | 'jpeg' | 'webp';
const TARGETS: { value: Target; label: string; ext: string; mime: string; icon: IconName }[] = [
  { value: 'png', label: 'PNG', ext: 'png', mime: 'image/png', icon: 'image' },
  { value: 'webp', label: 'WebP', ext: 'webp', mime: 'image/webp', icon: 'layers' },
  { value: 'jpeg', label: 'JPG', ext: 'jpg', mime: 'image/jpeg', icon: 'aperture' },
];

interface Converted {
  name: string;
  size: number;
  original: number;
  blob: Blob;
  width: number;
  height: number;
}

export default function ImageConverterPage() {
  const [files, setFiles] = useState<File[]>([]);
  const [target, setTarget] = useState<Target>('webp');
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Converted[]>([]);
  const [error, setError] = useState<string | null>(null);

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const next = Array.from(list).filter((file) => isImageFile(file.name, file.type));
    if (!next.length) {
      setError('Choose PNG, JPG, WebP, GIF, or AVIF images.');
      return;
    }
    setError(null);
    setFiles((current) => [...current, ...next.filter((file) => !current.some((entry) => entry.name === file.name && entry.size === file.size))]);
    setResults([]);
  };

  const convert = async () => {
    if (!files.length) return;
    setBusy(true);
    setError(null);
    setResults([]);
    const entry = TARGETS.find((item) => item.value === target) ?? TARGETS[1];
    try {
      const converted: Converted[] = [];
      for (const file of files) {
        const image = await decodeImage(file, file.name);
        const canvas = makeCanvas(image.width, image.height);
        const context = ctx2d(canvas, target !== 'jpeg');
        if (target === 'jpeg') {
          context.fillStyle = '#ffffff';
          context.fillRect(0, 0, canvas.width, canvas.height);
        }
        context.drawImage(image.bitmap, 0, 0);
        image.bitmap.close();
        const quality = target === 'jpeg' ? 0.95 : 1;
        const blob = await canvasToBlob(canvas, entry.mime as 'image/png' | 'image/jpeg' | 'image/webp', quality);
        converted.push({
          name: slugName(file.name, 'converted', entry.ext),
          size: blob.size,
          original: file.size,
          blob,
          width: image.width,
          height: image.height,
        });
      }
      setResults(converted);
      toast.ok(`${converted.length} image${converted.length === 1 ? '' : 's'} converted`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The images could not be converted.');
    } finally {
      setBusy(false);
    }
  };

  const download = async (item: Converted) => {
    try {
      const saved = await saveBlob(item.blob, item.name, [{ name: item.name.split('.').pop()?.toUpperCase() ?? 'Image', extensions: [item.name.split('.').pop() ?? 'png'] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? item.name}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The file could not be saved.');
    }
  };

  const totalBefore = results.reduce((sum, item) => sum + item.original, 0);
  const totalAfter = results.reduce((sum, item) => sum + item.size, 0);

  return (
    <div className="fade-in">
      <PageHead icon="refresh" title="Image Converter" />
      <div className="split">
        <div className="stack">
          <Card flush>
            <CardHead title="Images" icon="image" actions={<span className="small muted">{files.length} selected</span>} />
            <div className="card-body col" style={{ gap: 10 }}>
              <label
                className="drop-zone"
                style={{ cursor: 'pointer' }}
                onDragOver={(event) => { event.preventDefault(); }}
                onDrop={(event) => { event.preventDefault(); addFiles(event.dataTransfer.files); }}
              >
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" multiple hidden onChange={(event) => addFiles(event.target.files)} />
                <span className="drop-zone-icon"><Icon name="image" size={22} /></span>
                <span className="strong">Choose images</span>
                <span className="small muted">or drop them here</span>
              </label>
              {files.length > 0 && (
                <div className="rows">
                  {files.map((file) => (
                    <div className="row-item" key={`${file.name}-${file.size}`}>
                      <span className="row-icon"><span className="small strong">{file.name.split('.').pop()?.toUpperCase()}</span></span>
                      <div className="row-main">
                        <span className="row-title truncate">{file.name}</span>
                        <span className="row-sub">{formatBytes(file.size)}</span>
                      </div>
                      <Button size="sm" variant="quiet" icon="x" onClick={() => setFiles((current) => current.filter((entry) => entry !== file))}>
                        Remove
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              {error && <Notice tone="danger" icon="circle-x">{error}</Notice>}
            </div>
          </Card>
        </div>

        <div className="stack">
          <Card flush>
            <CardHead title="Output" icon="sliders" />
            <div className="card-body col" style={{ gap: 12 }}>
              <div className="format-picker" role="group" aria-label="Output format">
                {TARGETS.map((entry) => (
                  <button
                    key={entry.value}
                    type="button"
                    className={`format-option${target === entry.value ? ' is-active' : ''}`}
                    aria-pressed={target === entry.value}
                    onClick={() => setTarget(entry.value)}
                  >
                    <Icon name={entry.icon} size={17} />
                    <span>{entry.label}</span>
                  </button>
                ))}
              </div>
              <Button variant="primary" icon="refresh" block loading={busy} disabled={!files.length} onClick={() => void convert()}>
                Convert {files.length > 1 ? `${files.length} images` : 'image'}
              </Button>
            </div>
          </Card>

          {results.length > 0 && (
            <Card flush>
              <CardHead title="Ready" icon="download" actions={<span className="small muted">{formatBytes(totalBefore)} → {formatBytes(totalAfter)}</span>} />
              <div className="rows">
                {results.map((item) => (
                  <div className="row-item" key={item.name}>
                    <div className="row-main">
                      <span className="row-title truncate">{item.name}</span>
                      <span className="row-sub">{item.width}×{item.height} · {formatBytes(item.size)}</span>
                    </div>
                    <Button size="sm" icon="download" onClick={() => void download(item)}>
                      Save
                    </Button>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
