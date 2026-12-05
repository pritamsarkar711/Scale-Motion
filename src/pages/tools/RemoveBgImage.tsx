import { useMemo, useRef } from 'react';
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
  Switch,
  TextInput,
} from '../../components/ui';
import { ModelPicker, PreviewPane, QualityControl, useHeavyRun } from '../../components/toolkit';
import type { PageChrome } from '../../components/ui';
import { BatchQueue } from '../../components/BatchQueue';
import { useModelReady } from '../../engine/vault';
import { modelsFor } from '../../data/models';
import { isImageFile } from '../../lib/platform';
import { useSession } from '../../state/session';
import { toast } from '../../state/ui';
import {
  useBgImageSession,
  type BgBackground,
  type BgFormat,
} from '../../state/bgImageSession';

const BACKGROUNDS: { value: BgBackground; label: string; icon: 'aperture' | 'sun' | 'square' | 'palette' }[] = [
  { value: 'transparent', label: 'Transparent', icon: 'aperture' },
  { value: 'white', label: 'White', icon: 'sun' },
  { value: 'black', label: 'Black', icon: 'square' },
  { value: 'custom', label: 'Custom', icon: 'palette' },
];

const FORMATS: { value: BgFormat; label: string }[] = [
  { value: 'png', label: 'PNG' },
  { value: 'jpg', label: 'JPG' },
];

function BatchSection({ modelLocked }: { modelLocked: boolean }) {
  const batch = useBgImageSession((s) => s.batch);
  const running = useBgImageSession((s) => s.batchRunning);
  const progress = useBgImageSession((s) => s.batchProgress);
  const stage = useBgImageSession((s) => s.batchStage);
  const addBatch = useBgImageSession((s) => s.addBatch);
  const removeBatch = useBgImageSession((s) => s.removeBatch);
  const clearBatch = useBgImageSession((s) => s.clearBatch);
  const runBatch = useBgImageSession((s) => s.runBatch);
  const cancelBatch = useBgImageSession((s) => s.cancelBatch);
  const saveBatchItem = useBgImageSession((s) => s.saveBatchItem);
  const saveBatchAll = useBgImageSession((s) => s.saveBatchAll);
  const prefs = useBgImageSession((s) => s.prefs);
  const singleRunning = useBgImageSession((s) => s.task.status === 'running');
  const bgModels = modelsFor('image-bg');
  const model = bgModels.find((entry) => entry.id === prefs.modelId) ?? bgModels[0];
  const ready = useModelReady(model);
  const runGate = useHeavyRun(model, prefs.outLongEdge || 'batch');

  return (
    <>
      {runGate.dialog}
      <BatchQueue
        title="Batch"
        icon="layers"
        accept=".jpg,.jpeg,.png,.webp"
        items={batch}
        busy={running}
        disabled={!ready || modelLocked || singleRunning}
        max={25}
        onFiles={addBatch}
        onRun={() => runGate.gate(() => void runBatch())}
        onClear={clearBatch}
        onRemove={removeBatch}
        onSave={(id) => void saveBatchItem(id)}
        onSaveAll={() => void saveBatchAll()}
        runLabel="Remove backgrounds"
        doneLabel="Save all"
      />
      {running && (
        <div className="batch-overall">
          <div className="row-between">
            <span className="small strong">Batch progress</span>
            <span className="small mono">{Math.round(progress)}%</span>
          </div>
          <Progress value={progress} />
          <div className="row-between">
            <span className="tiny muted">{stage}</span>
            <Button size="sm" variant="quiet" icon="x" onClick={cancelBatch}>Cancel</Button>
          </div>
        </div>
      )}
    </>
  );
}

export default function RemoveBgImagePage({ chrome }: { chrome?: PageChrome } = {}) {
  const plan = useSession((s) => s.plan);
  const source = useBgImageSession((s) => s.source);
  const sourceUrl = useBgImageSession((s) => s.sourceUrl);
  const result = useBgImageSession((s) => s.result);
  const resultUrl = useBgImageSession((s) => s.resultUrl);
  const maskUrl = useBgImageSession((s) => s.maskUrl);
  const view = useBgImageSession((s) => s.view);
  const prefs = useBgImageSession((s) => s.prefs);
  const task = useBgImageSession((s) => s.task);
  const cutShare = useBgImageSession((s) => s.cutShare);
  const setPrefs = useBgImageSession((s) => s.setPrefs);
  const setView = useBgImageSession((s) => s.setView);
  const loadSource = useBgImageSession((s) => s.loadSource);
  const clear = useBgImageSession((s) => s.clear);
  const run = useBgImageSession((s) => s.run);
  const cancel = useBgImageSession((s) => s.cancel);
  const saveResult = useBgImageSession((s) => s.saveResult);
  const models = useMemo(() => modelsFor('image-bg'), []);
  const model = models.find((entry) => entry.id === prefs.modelId) ?? models[0];
  const modelReady = useModelReady(model);
  const modelLocked = model.tier === 'pro' && plan !== 'pro';
  // "Original" output keeps the file's own size, so the real long edge is the source's.
  const runGate = useHeavyRun(model, prefs.outLongEdge || (source ? Math.max(source.width, source.height) : 0));
  const fileInput = useRef<HTMLInputElement>(null);
  const shown = view === 'matte' ? maskUrl ?? sourceUrl : resultUrl ?? sourceUrl;
  const busy = task.status === 'running';
  const canRun = Boolean(source && modelReady && !modelLocked && !busy);

  const onFile = async (file: File) => {
    if (!isImageFile(file.name, file.type)) {
      toast.error('Use a JPG, PNG or WebP image.');
      return;
    }
    await loadSource(file);
  };

  return (
    <div className="fade-in upscale-page">
      {runGate.dialog}
      <input
        ref={fileInput}
        type="file"
        accept=".jpg,.jpeg,.png,.webp"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void onFile(file);
        }}
      />

      <PageHead
        icon={chrome?.icon ?? 'mask'}
        title={chrome?.title ?? 'BG Remover'}
        actions={
          <>
            {chrome?.switch}
            {source ? (
              <Button size="sm" variant="quiet" icon="x" disabled={busy} onClick={clear}>
                Clear
              </Button>
            ) : undefined}
          </>
        }
      />

      <div className="tool-columns swap">
        <div className="stack">
        {!source ? (
          <Card>
            <Dropzone
              accept=".jpg,.jpeg,.png,.webp"
              title="Drop a photo, or click to browse"
              icon="mask"
              onFiles={(files) => void onFile(files[0])}
            />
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
                    { value: 'cutout', label: 'Subject' },
                    { value: 'matte', label: 'Matte', disabled: !maskUrl },
                  ]}
                  size="sm"
                />
              }
            />
            <div className="card-body">
              <PreviewPane
                checker
                busy={busy}
                scanLabel="Finding the subject"
                minHeight={320}
              >
                {shown ? <img src={shown} alt="Background removal preview" className="preview-media" style={{ maxHeight: 440 }} /> : null}
              </PreviewPane>
              <div className="row wrap" style={{ gap: 8, marginTop: 12 }}>
                <Button icon="download" variant="primary" disabled={!result || !resultUrl || busy} onClick={() => void saveResult()}>
                  Save {prefs.format.toUpperCase()}
                </Button>
                <Button variant="quiet" icon="upload" disabled={busy} onClick={() => fileInput.current?.click()}>
                  Replace
                </Button>
              </div>
            </div>
          </Card>
        )}


        <BatchSection modelLocked={modelLocked} />
        </div>

        <div className="stack">
        <Card flush>
          <CardHead title="Output" icon="frame" />
          <div className="card-body col" style={{ gap: 12 }}>
            <Field label="Background">
              <Segmented
                value={prefs.background}
                onChange={(value) => setPrefs({ background: value as BgBackground })}
                options={BACKGROUNDS}
                block
              />
            </Field>
            {prefs.background === 'custom' && (
              <Field label="Colour">
                <div className="row" style={{ gap: 6 }}>
                  <input
                    type="color"
                    value={prefs.customColor}
                    onChange={(event) => setPrefs({ customColor: event.target.value })}
                    style={{ width: 40, height: 34, border: '1px solid var(--line-strong)', borderRadius: 3, background: 'var(--surface)', padding: 2 }}
                    aria-label="Background colour"
                  />
                  <TextInput value={prefs.customColor} onChange={(event) => setPrefs({ customColor: event.target.value })} />
                </div>
              </Field>
            )}
            <Field label="Resolution">
              <Segmented
                value={String(prefs.outLongEdge)}
                onChange={(value) => setPrefs({ outLongEdge: Number(value) })}
                options={[
                  { value: '0', label: 'Original', icon: 'image' },
                  { value: '2048', label: '2K', icon: 'monitor' },
                  { value: '4096', label: '4K', icon: 'monitor' },
                  { value: '8192', label: '8K', icon: 'monitor' },
                ]}
                block
              />
            </Field>
            <Field label="Format">
              <Segmented
                value={prefs.format}
                onChange={(value) => setPrefs({ format: value as BgFormat })}
                options={FORMATS}
                block
              />
            </Field>
            {prefs.format === 'jpg' && <QualityControl label="JPG quality" />}
          </div>
        </Card>

        <Card flush>
          <CardHead title="Edges" icon="sliders" />
          <div className="card-body col" style={{ gap: 14 }}>
            <Switch checked={prefs.refine} onChange={(value) => setPrefs({ refine: value })} label="Guided-filter refinement" />
            <div className="grid grid-2">
              <Range label="Feather" min={0} max={3} step={0.1} value={prefs.feather} format={(value) => `${value.toFixed(1)} px`} onChange={(value) => setPrefs({ feather: value })} />
              <Range label="Alpha threshold" min={0.2} max={0.8} step={0.02} value={prefs.threshold} format={(value) => value.toFixed(2)} onChange={(value) => setPrefs({ threshold: value })} />
            </div>
            {model.runtime === 'classical' && (
              <Range
                label="Background tolerance"
                min={16}
                max={80}
                step={2}
                value={prefs.tolerance}
                format={(value) => `${value}`}
                onChange={(value) => setPrefs({ tolerance: value })}
              />
            )}
          </div>
        </Card>

        <Card flush>
          <CardHead title="Model" icon="cpu" />
          <div className="card-body">
            <ModelPicker
              category="image-bg"
              value={prefs.modelId}
              onChange={(id) => setPrefs({ modelId: id })}
              variant="dropdown"
            />

          </div>
        </Card>

        <Card flush>
          <CardHead title="Remove" icon="mask" />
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
                icon="mask"
                block
                size="lg"
                disabled={!canRun}
                onClick={() => runGate.gate(() => void run())}
              >
                {task.status === 'done' ? 'Remove again' : 'Remove background'}
              </Button>
            )}
            {modelLocked && <span className="tiny" style={{ color: 'var(--warn)' }}>This model is included with Pro.</span>}
            {task.status === 'done' && cutShare !== null && cutShare < 0.015 && prefs.background === 'transparent' && (
              <span className="tiny" style={{ color: 'var(--warn)' }}>
                No clear backdrop was found, so nothing was removed. Raise the background tolerance or install an AI model.
              </span>
            )}
            {source && !modelReady && !modelLocked && <span className="tiny muted">Install the selected model to start.</span>}
          </div>
        </Card>
        </div>
      </div>
    </div>
  );
}
