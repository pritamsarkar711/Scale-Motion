import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../components/Icons';
import { Badge, Button, Card, CardHead, Dropzone, Field, PageHead, Range, Segmented, Select, Switch, TextInput } from '../../components/ui';
import { ModelPicker, PreviewPane, RunPanel, useModelSelection, useTask } from '../../components/toolkit';
import { decodeImage, canvasToBlob, slugName, ctx2d, type RasterImage } from '../../engine/image';
import { maskToCanvas, removeBackground } from '../../engine/bg';
import { isImageFile, saveBlob } from '../../lib/platform';
import { useSettings } from '../../state/settings';
import { toast } from '../../state/ui';
import { isModelReady } from '../../engine/vault';

type Background = 'transparent' | 'white' | 'black' | 'custom';

export default function RemoveBgImagePage() {
  const [source, setSource] = useState<RasterImage | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [result, setResult] = useState<HTMLCanvasElement | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [maskUrl, setMaskUrl] = useState<string | null>(null);
  const [view, setView] = useState<'cutout' | 'matte'>('cutout');
  const [background, setBackground] = useState<Background>('transparent');
  const [customColor, setCustomColor] = useState('#f2f1ec');
  const [feather, setFeather] = useState(0.6);
  const [threshold, setThreshold] = useState(0.5);
  const [refine, setRefine] = useState(true);
  const [outLongEdge, setOutLongEdge] = useState(0);
  const [format, setFormat] = useState<'png' | 'jpg'>('png');
  const quality = useSettings((s) => s.jpegQuality);
  const task = useTask();
  const { modelId, setModelId, model } = useModelSelection('image-bg');
  const cleanup = useRef<string[]>([]);

  useEffect(
    () => () => {
      cleanup.current.forEach((url) => URL.revokeObjectURL(url));
      source?.bitmap.close();
    },
    [source],
  );

  const loadFile = async (file: File) => {
    if (!isImageFile(file.name, file.type)) {
      toast.error('Use a JPG, PNG or WebP image.');
      return;
    }
    try {
      const image = await decodeImage(file, file.name);
      setSource(image);
      setResult(null);
      task.reset();
      const url = URL.createObjectURL(file);
      cleanup.current.push(url);
      setPreviewUrl(url);
    } catch {
      toast.error('That image could not be decoded.');
    }
  };

  const run = () => {
    if (!source) return;
    void task.run(async (report, signal) => {
      const outputSize = outLongEdge
        ? (() => {
            const ratio = outLongEdge / Math.max(source.width, source.height);
            return { width: Math.round(source.width * ratio), height: Math.round(source.height * ratio) };
          })()
        : null;
      const { canvas, mask } = await removeBackground(source, model, {
        background,
        customColor,
        feather,
        threshold,
        refine,
        outputSize,
        signal,
        onProgress: (progress) => report(progress.percent, progress.stage, progress.detail),
      });
      const matte = maskToCanvas(mask, source.width, source.height);
      setResult(canvas);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (blob) {
        setResultUrl((old) => {
          if (old) URL.revokeObjectURL(old);
          return URL.createObjectURL(blob);
        });
      }
      const matteBlob = await new Promise<Blob | null>((resolve) => matte.toBlob(resolve, 'image/png'));
      if (matteBlob) {
        setMaskUrl((old) => {
          if (old) URL.revokeObjectURL(old);
          return URL.createObjectURL(matteBlob);
        });
      }
      setView('cutout');
    });
  };

  const download = async () => {
    if (!result || !source) return;
    let canvas = result;
    if (format === 'jpg' && background === 'transparent') {
      const flattened = ctx2d(document.createElement('canvas'));
      const target = flattened.canvas;
      target.width = result.width;
      target.height = result.height;
      flattened.fillStyle = '#ffffff';
      flattened.fillRect(0, 0, target.width, target.height);
      flattened.drawImage(result, 0, 0);
      canvas = target;
    }
    const blob = await canvasToBlob(canvas, format === 'jpg' ? 'image/jpeg' : 'image/png', quality / 100);
    const name = slugName(source.name, 'cutout', format === 'jpg' ? 'jpg' : 'png');
    const saved = await saveBlob(blob, name, [{ name: format.toUpperCase(), extensions: [format] }]);
    if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
  };

  const shown = useMemo(() => {
    if (view === 'matte') return maskUrl ?? previewUrl;
    return resultUrl ?? previewUrl;
  }, [view, maskUrl, resultUrl, previewUrl]);

  const modelReady = isModelReady(model);

  return (
    <div className="fade-in">
      <PageHead
        icon="mask"
        title="Image Background Remover"
        sub="Model mask, guided-filter refinement and colour decontamination on every edge."
        actions={
          source && (
            <Button size="sm" variant="quiet" icon="x" onClick={() => { source.bitmap.close(); setSource(null); setPreviewUrl(null); setResult(null); setResultUrl(null); setMaskUrl(null); task.reset(); }}>
              Clear
            </Button>
          )
        }
      />

      <div className="split">
        <div className="stack">
          {!source ? (
            <Card>
              <Dropzone accept=".jpg,.jpeg,.png,.webp" title="Drop a photo to cut out" hint="People, products, animals and illustrations" icon="mask" onFiles={(files) => void loadFile(files[0])} />
            </Card>
          ) : (
            <Card flush>
              <CardHead
                title={source.name}
                icon="image"
                actions={
                  <Segmented
                    value={view}
                    onChange={(value) => setView(value)}
                    options={[
                      { value: 'cutout', label: 'Cut-out' },
                      { value: 'matte', label: 'Matte', disabled: !maskUrl },
                    ]}
                    size="sm"
                  />
                }
              />
              <div className="card-body">
                <PreviewPane checker minHeight={320} caption={result ? `${result.width}×${result.height}` : `${source.width}×${source.height}`}>
                  {shown ? <img src={shown} alt="Background removal preview" className="preview-media" style={{ maxHeight: 440 }} /> : <span className="small muted">Run to remove the background.</span>}
                </PreviewPane>
                <div className="row-between wrap" style={{ gap: 8, marginTop: 12 }}>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <Button icon="download" variant="primary" disabled={!result} onClick={download}>
                      Save {format.toUpperCase()}
                    </Button>
                    <Select
                      value={format}
                      onChange={(value) => setFormat(value as 'png' | 'jpg')}
                      options={[
                        { value: 'png', label: 'PNG · alpha' },
                        { value: 'jpg', label: 'JPG · flattened' },
                      ]}
                      style={{ width: 150 }}
                    />
                  </div>
                  <span className="tiny muted">{background === 'transparent' ? 'Transparent background' : `Background · ${background}`}</span>
                </div>
              </div>
            </Card>
          )}

          <Card flush>
            <CardHead title="Edge treatment" icon="sliders" />
            <div className="card-body col" style={{ gap: 14 }}>
              <Switch checked={refine} onChange={setRefine} label="Guided-filter refinement" hint="Recovers hair, fur and motion-blurred edges." />
              <div className="grid grid-2">
                <Range label="Feather" min={0} max={3} step={0.1} value={feather} format={(v) => `${v.toFixed(1)} px`} onChange={setFeather} />
                <Range label="Alpha threshold" min={0.2} max={0.8} step={0.02} value={threshold} format={(v) => v.toFixed(2)} onChange={setThreshold} hint="Lower keeps more shadow." />
              </div>
              <div className="grid grid-2">
                <Field label="Background">
                  <Select
                    value={background}
                    onChange={(value) => setBackground(value as Background)}
                    options={[
                      { value: 'transparent', label: 'Transparent' },
                      { value: 'white', label: 'White' },
                      { value: 'black', label: 'Black' },
                      { value: 'custom', label: 'Custom colour' },
                    ]}
                  />
                </Field>
                {background === 'custom' ? (
                  <Field label="Colour">
                    <div className="row" style={{ gap: 6 }}>
                      <input type="color" value={customColor} onChange={(e) => setCustomColor(e.target.value)} style={{ width: 40, height: 34, border: '1px solid var(--line-strong)', borderRadius: 3, background: 'var(--surface)', padding: 2 }} aria-label="Background colour" />
                      <TextInput value={customColor} onChange={(e) => setCustomColor(e.target.value)} />
                    </div>
                  </Field>
                ) : (
                  <Field label="Output size">
                    <Select
                      value={String(outLongEdge)}
                      onChange={(value) => setOutLongEdge(Number(value))}
                      options={[
                        { value: '0', label: 'Source size' },
                        { value: '2048', label: '2K long edge' },
                        { value: '4096', label: '4K long edge' },
                        { value: '8192', label: '8K long edge' },
                      ]}
                    />
                  </Field>
                )}
              </div>
            </div>
          </Card>
        </div>

        <div className="stack">
          <Card flush>
            <CardHead title="Model" icon="cpu" actions={<Badge tone={modelReady ? 'ok' : 'plain'}>{modelReady ? 'Ready' : 'Setup'}</Badge>} />
            <div className="card-body">
              <ModelPicker category="image-bg" value={modelId} onChange={setModelId} showAll />
            </div>
          </Card>
          <Card flush>
            <CardHead title="Run" icon="play" />
            <div className="card-body">
              <RunPanel
                model={model}
                busy={task.state.busy}
                progress={task.state.progress}
                stage={task.state.stage}
                detail={task.state.detail}
                error={task.state.error}
                warnings={task.state.warnings}
                onRun={run}
                onCancel={task.cancel}
                label="Remove background"
                icon="mask"
                disabled={!source || !modelReady}
                hint={!source ? 'Add an image to begin.' : !modelReady ? 'Install the selected model first.' : 'The first run loads the model into memory.'}
              />
            </div>
          </Card>
          <div className="notice">
            <Icon name="info" size={15} />
            <span className="small">
              BiRefNet models give the cleanest commercial mattes. Only commercially licensed weights are listed.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
