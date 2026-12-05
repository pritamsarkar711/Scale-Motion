import { useMemo } from 'react';
import {
  Button,
  Card,
  CardHead,
  Dropzone,
  Field,
  PageHead,
  Progress,
  Range,
  Segmented,
  TextInput,
} from '../../components/ui';
import { ModelPicker, PreviewPane, useHeavyRun } from '../../components/toolkit';
import type { PageChrome } from '../../components/ui';
import { useModelReady } from '../../engine/vault';
import { modelsFor } from '../../data/models';
import { useSession } from '../../state/session';
import { toast } from '../../state/ui';
import { useVideoBgSession, type Backdrop } from '../../state/videoBgSession';

const BACKDROPS: { value: Backdrop; label: string; icon: 'layers' | 'sun' | 'square' | 'palette' }[] = [
  { value: 'green', label: 'Chroma green', icon: 'layers' },
  { value: 'white', label: 'White', icon: 'sun' },
  { value: 'black', label: 'Black', icon: 'square' },
  { value: 'custom', label: 'Custom', icon: 'palette' },
];

const FPS: { value: string; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: '24', label: '24' },
  { value: '30', label: '30' },
  { value: '60', label: '60' },
];

export default function RemoveBgVideoPage({ chrome }: { chrome?: PageChrome } = {}) {
  const plan = useSession((s) => s.plan);
  const probe = useVideoBgSession((s) => s.probe);
  const file = useVideoBgSession((s) => s.file);
  const prefs = useVideoBgSession((s) => s.prefs);
  const task = useVideoBgSession((s) => s.task);
  const resultUrl = useVideoBgSession((s) => s.resultUrl);
  const setPrefs = useVideoBgSession((s) => s.setPrefs);
  const loadFile = useVideoBgSession((s) => s.loadFile);
  const clear = useVideoBgSession((s) => s.clear);
  const run = useVideoBgSession((s) => s.run);
  const cancel = useVideoBgSession((s) => s.cancel);
  const save = useVideoBgSession((s) => s.save);
  const models = useMemo(() => modelsFor('video-bg'), []);
  const model = models.find((entry) => entry.id === prefs.modelId) ?? models[0];
  const modelReady = useModelReady(model);
  const modelLocked = model.tier === 'pro' && plan !== 'pro';
  const busy = task.status === 'running';
  const canRun = Boolean(probe && modelReady && !modelLocked && !busy);
  const runGate = useHeavyRun(model, probe ? Math.max(probe.width, probe.height) : 0);
  const fps = prefs.fpsChoice === 'auto' ? (probe?.fps ?? 30) : prefs.fpsChoice;

  const onFile = async (next: File) => {
    const ok = await loadFile(next);
    if (!ok) toast.error('Choose an MP4 or WebM clip.');
  };

  return (
    <div className="fade-in upscale-page">
      {runGate.dialog}
      <PageHead
        icon={chrome?.icon ?? 'layers'}
        title={chrome?.title ?? 'Video BG Remover'}
        actions={
          <>
            {chrome?.switch}
            {probe ? (
              <Button size="sm" variant="quiet" icon="x" disabled={busy} onClick={clear}>
                Clear
              </Button>
            ) : undefined}
          </>
        }
      />

      <div className="tool-columns swap">
        <div className="stack">
        {!probe ? (
          <Card>
            <Dropzone accept=".mp4,.webm,.mov,.m4v" title="Drop a clip, or click to browse" icon="layers" onFiles={(files) => void onFile(files[0])} />
          </Card>
        ) : (
          <Card flush>
            <CardHead title={file?.name ?? 'Clip'} icon="film" />
            <div className="card-body">
              <PreviewPane busy={busy} scanLabel="Tracking the subject" minHeight={280}>
                <video src={resultUrl ?? probe.url} controls muted className="preview-media" style={{ maxHeight: 420 }} />
              </PreviewPane>
              <div className="row wrap" style={{ gap: 8, marginTop: 12 }}>
                <Button icon="download" variant="primary" disabled={!resultUrl} onClick={() => void save()}>
                  Save MP4
                </Button>
              </div>
            </div>
          </Card>
        )}

        </div>

        <div className="stack">
        <Card flush>
          <CardHead title="Output" icon="frame" />
          <div className="card-body col" style={{ gap: 12 }}>
            <Field label="Backdrop">
              <Segmented
                value={prefs.backdrop}
                onChange={(value) => setPrefs({ backdrop: value as Backdrop })}
                options={BACKDROPS}
                block
              />
            </Field>
            {prefs.backdrop === 'custom' && (
              <Field label="Colour">
                <div className="row" style={{ gap: 6 }}>
                  <input
                    type="color"
                    value={prefs.customColor}
                    onChange={(event) => setPrefs({ customColor: event.target.value })}
                    style={{ width: 40, height: 34, border: '1px solid var(--line-strong)', borderRadius: 3, background: 'var(--surface)', padding: 2 }}
                    aria-label="Backdrop colour"
                  />
                  <TextInput value={prefs.customColor} onChange={(event) => setPrefs({ customColor: event.target.value })} />
                </div>
              </Field>
            )}
            <Field label="Frame rate">
              <Segmented
                value={String(prefs.fpsChoice)}
                onChange={(value) => setPrefs({ fpsChoice: value === 'auto' ? 'auto' : Number(value) })}
                options={FPS}
                block
              />
            </Field>
          </div>
        </Card>

        <Card flush>
          <CardHead title="Edges" icon="sliders" />
          <div className="card-body col" style={{ gap: 14 }}>
            <div className="grid grid-2">
              <Range label="Edge feather" min={0} max={3} step={0.1} value={prefs.feather} format={(value) => `${value.toFixed(1)} px`} onChange={(value) => setPrefs({ feather: value })} />
              <Range label="Temporal smoothing" min={0} max={0.8} step={0.05} value={prefs.temporal} format={(value) => value.toFixed(2)} onChange={(value) => setPrefs({ temporal: value })} />
            </div>
          </div>
        </Card>

        <Card flush>
          <CardHead title="Model" icon="cpu" />
          <div className="card-body">
            <ModelPicker
              category="video-bg"
              value={prefs.modelId}
              onChange={(id) => setPrefs({ modelId: id })}
              variant="dropdown"
            />

          </div>
        </Card>

        <Card flush>
          <CardHead title="Remove" icon="layers" />
          <div className="card-body col" style={{ gap: 10 }}>
            {busy ? (
              <>
                <Progress value={task.progress} label={task.detail ? `${task.stage} · ${task.detail}` : task.stage} />
                <Button variant="default" icon="x" onClick={cancel} block>
                  Cancel
                </Button>
              </>
            ) : (
              <Button
                variant="primary"
                icon="layers"
                block
                size="lg"
                disabled={!canRun}
                onClick={() => runGate.gate(() => void run())}
              >
                {task.status === 'done' ? 'Remove again' : 'Remove background'}
              </Button>
            )}
            {modelLocked && <span className="tiny" style={{ color: 'var(--warn)' }}>This model is included with Pro.</span>}
            {probe && !modelReady && !modelLocked && <span className="tiny muted">Install the selected model to start.</span>}
            {probe && <span className="tiny muted">{fps} fps · up to 120 s</span>}
          </div>
        </Card>
        </div>
      </div>
    </div>
  );
}
