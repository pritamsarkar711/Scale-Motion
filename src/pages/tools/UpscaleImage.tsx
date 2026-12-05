import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Card,
  CardHead,
  Dropzone,
  Field,
  IconButton,
  PageHead,
  Progress,
  Range,
  Segmented,
} from '../../components/ui';
import { Icon } from '../../components/Icons';
import { ModelPicker, PreviewPane, QualityControl, useHeavyRun } from '../../components/toolkit';
import type { PageChrome } from '../../components/ui';
import { BatchQueue } from '../../components/BatchQueue';
import { UpscaleHistory } from '../../components/UpscaleHistory';
import { useModelReady } from '../../engine/vault';
import { modelsFor } from '../../data/models';
import { formatBytes, isImageFile } from '../../lib/platform';
import { useSettings } from '../../state/settings';
import { useSession } from '../../state/session';
import { planLimits } from '../../lib/limits';
import { useOutputFolder } from '../../state/outputFolder';
import { toast } from '../../state/ui';
import {
  useUpscaleSession,
  type UpscaleFormat,
  type ScaleMode,
  type SingleStatus,
} from '../../state/upscaleSession';

const RESOLUTIONS = [
  { value: 2048, label: '2K' },
  { value: 3840, label: '4K' },
  { value: 7680, label: '8K' },
  { value: 15360, label: '16K' },
];

const FORMATS: { value: UpscaleFormat; label: string }[] = [
  { value: 'png', label: 'PNG' },
  { value: 'jpg', label: 'JPG' },
  { value: 'webp', label: 'WebP' },
];

function BatchSection({
  model,
  modelReady,
  modelLocked,
  singleStatus,
  prefs,
  limits,
  acceleration,
  memoryMode,
  batchConcurrency,
  quality,
}: {
  model: ReturnType<typeof modelsFor>[number];
  modelReady: boolean;
  modelLocked: boolean;
  singleStatus: SingleStatus;
  prefs: ReturnType<typeof useUpscaleSession.getState>['prefs'];
  limits: ReturnType<typeof planLimits>;
  acceleration: ReturnType<typeof useSettings.getState>['acceleration'];
  memoryMode: ReturnType<typeof useSettings.getState>['memoryMode'];
  batchConcurrency: number;
  quality: number;
}) {
  const batch = useUpscaleSession((s) => s.batch);
  // A batch of heavy-model runs is a long job whatever the individual file sizes,
  // so the queue answers to the same one-question gate as a single sheet. By-factor
  // output depends on each file, so the queue names the model instead of a number.
  const runGate = useHeavyRun(
    model,
    batch.length ? (prefs.mode === 'factor' ? 'batch' : Math.min(prefs.preset, limits.image)) : 0,
  );
  const batchRunning = useUpscaleSession((s) => s.batchRunning);
  const batchProgress = useUpscaleSession((s) => s.batchProgress);
  const batchStage = useUpscaleSession((s) => s.batchStage);
  const addBatch = useUpscaleSession((s) => s.addBatch);
  const removeBatch = useUpscaleSession((s) => s.removeBatch);
  const clearBatch = useUpscaleSession((s) => s.clearBatch);
  const startBatch = useUpscaleSession((s) => s.startBatch);
  const cancelBatch = useUpscaleSession((s) => s.cancelBatch);
  const saveBatchItem = useUpscaleSession((s) => s.saveBatchItem);
  const saveBatchAll = useUpscaleSession((s) => s.saveBatchAll);

  return (
    <>
      <BatchQueue
        title="Batch"
        icon="layers"
        accept=".jpg,.jpeg,.png,.webp"
        items={batch}
        busy={batchRunning}
        disabled={!modelReady || modelLocked || singleStatus === 'running'}
        max={25}
        onFiles={addBatch}
        onRun={() => {
          runGate.gate(() => {
            void startBatch({
            model,
            sharpen: prefs.sharpen,
            acceleration,
            memoryMode,
            format: prefs.format,
            quality,
            preset: prefs.preset,
            mode: prefs.mode,
            factor: prefs.factor,
            limit: limits.image,
            batchConcurrency,
            });
          });
        }}
        onClear={clearBatch}
        onRemove={removeBatch}
        onSave={(id) => void saveBatchItem(id)}
        onSaveAll={() => void saveBatchAll()}
        runLabel="Upscale batch"
        doneLabel="Save all"
      />
      {runGate.dialog}
      {batchRunning && (
        <div className="batch-overall">
          <div className="row-between">
            <span className="small strong">Batch progress</span>
            <span className="small mono">{Math.round(batchProgress)}%</span>
          </div>
          <Progress value={batchProgress} />
          <div className="row-between">
            <span className="tiny muted">{batchStage}</span>
            <Button size="sm" variant="quiet" icon="x" onClick={cancelBatch}>Cancel</Button>
          </div>
        </div>
      )}
    </>
  );
}

function RunCard({
  canRun,
  onRun,
  modelLocked,
  modelReady,
  hasSource,
  batchRunning,
  format,
  quality,
}: {
  canRun: boolean;
  onRun: () => void;
  modelLocked: boolean;
  modelReady: boolean;
  hasSource: boolean;
  batchRunning: boolean;
  format: UpscaleFormat;
  quality: number;
}) {
  const single = useUpscaleSession((s) => s.single);
  const cancelSingle = useUpscaleSession((s) => s.cancelSingle);
  const saveSingle = useUpscaleSession((s) => s.saveSingle);
  const progressPct = Math.max(0, Math.min(100, Math.round(single.progress)));

  return (
    <Card flush>
      <CardHead title="Upscale" icon="image" />
      <div className="card-body col" style={{ gap: 12 }}>
        {single.status === 'running' ? (
          <div className="upscale-progress">
            <div className="upscale-progress-head">
              <span className="strong">{single.stage || 'Upscaling'}</span>
              <span className="upscale-progress-pct">{progressPct}%</span>
            </div>
            <Progress value={progressPct} />
            <Button variant="default" icon="x" block onClick={cancelSingle}>
              Cancel
            </Button>
          </div>
        ) : (
          <>
            {single.status === 'done' && single.result && (
              <div className="upscale-done">
                <Icon name="check_circle" size={17} />
                <span className="grow">
                  <strong>Done</strong>
                  <span className="tiny muted" style={{ display: 'block' }}>
                    {single.result.width} × {single.result.height} · {formatBytes(single.result.size)}
                  </span>
                </span>
                <Button size="sm" variant="quiet" icon="download" onClick={() => void saveSingle(format, quality)}>
                  Save
                </Button>
              </div>
            )}
            {single.status === 'failed' && single.error && (
              <div className="notice notice-danger">
                <Icon name="circle-x" size={14} />
                <span className="small">{single.error}</span>
              </div>
            )}
            {single.error && single.status === 'done' && <span className="tiny danger">{single.error}</span>}
            {single.saveError && <span className="tiny" style={{ color: 'var(--danger)' }}>{single.saveError}</span>}
            <Button
              variant="primary"
              icon="image"
              block
              size="lg"
              disabled={!canRun}
              onClick={onRun}
            >
              {single.status === 'done' ? 'Upscale again' : 'Upscale image'}
            </Button>
            {modelLocked && <span className="tiny" style={{ color: 'var(--warn)' }}>This model is included with Pro.</span>}
            {hasSource && !modelReady && !modelLocked && <span className="tiny muted">Install the selected model to start.</span>}
            {batchRunning && <span className="tiny muted">Finish the batch first.</span>}
          </>
        )}
      </div>
    </Card>
  );
}

export default function UpscaleImagePage({ chrome }: { chrome?: PageChrome } = {}) {
  const plan = useSession((s) => s.plan);
  const planCode = useSession((s) => s.planCode);
  const limits = planLimits(plan, planCode);
  const quality = useSettings((s) => s.jpegQuality);
  const memoryMode = useSettings((s) => s.memoryMode);
  const acceleration = useSettings((s) => s.acceleration);
  const batchConcurrency = useSettings((s) => s.batchConcurrency);

  const source = useUpscaleSession((s) => s.source);
  const prefs = useUpscaleSession((s) => s.prefs);
  const setPrefs = useUpscaleSession((s) => s.setPrefs);
  const singleStatus = useUpscaleSession((s) => s.single.status);
  const singleResult = useUpscaleSession((s) => s.single.result);
  const batchRunning = useUpscaleSession((s) => s.batchRunning);
  const loadSource = useUpscaleSession((s) => s.loadSource);
  const clearSource = useUpscaleSession((s) => s.clearSource);
  const startSingle = useUpscaleSession((s) => s.startSingle);
  const saveSingle = useUpscaleSession((s) => s.saveSingle);

  const folder = useOutputFolder((s) => s.folder);
  const folderSupported = useOutputFolder((s) => s.supported);
  const folderError = useOutputFolder((s) => s.error);
  const initFolder = useOutputFolder((s) => s.init);
  const chooseFolder = useOutputFolder((s) => s.choose);
  const clearFolder = useOutputFolder((s) => s.clear);

  const [view, setView] = useState<'result' | 'source'>(singleResult ? 'result' : 'source');
  const fileInput = useRef<HTMLInputElement>(null);

  const models = useMemo(() => modelsFor('image-upscale'), []);
  const model = models.find((entry) => entry.id === prefs.modelId) ?? models[0];
  const modelReady = useModelReady(model);
  const modelLocked = model.tier === 'pro' && plan !== 'pro';

  useEffect(() => {
    void initFolder();
  }, [initFolder]);

  useEffect(() => {
    if (prefs.preset > limits.image) setPrefs({ preset: limits.image });
  }, [prefs.preset, limits.image, setPrefs]);

  useEffect(() => {
    if (singleResult) setView('result');
  }, [singleResult]);

  useEffect(() => {
    if (!source) setView('source');
  }, [source]);

  const target = useMemo(() => {
    if (!source) return null;
    let longEdge = prefs.preset;
    if (prefs.mode === 'factor') longEdge = Math.round(Math.max(source.width, source.height) * prefs.factor);
    longEdge = Math.min(limits.image, Math.max(1, longEdge));
    const ratio = longEdge / Math.max(source.width, source.height);
    return {
      width: Math.max(1, Math.round(source.width * ratio)),
      height: Math.max(1, Math.round(source.height * ratio)),
      longEdge,
    };
  }, [source, prefs.preset, prefs.mode, prefs.factor, limits.image]);

  const shown = view === 'result' && singleResult ? singleResult.url : source?.url;
  const canRun = Boolean(source && modelReady && !modelLocked && !batchRunning && singleStatus !== 'running');

  const onFile = async (file: File) => {
    if (!isImageFile(file.name, file.type)) {
      toast.error('Use a JPG, PNG or WebP image.');
      return;
    }
    await loadSource(file);
    setView('source');
  };

  const runGate = useHeavyRun(model, target?.longEdge ?? 0);

  const run = () => {
    if (!target || !canRun) return;
    runGate.gate(() => {
      void startSingle({
        model,
        target: { width: target.width, height: target.height },
        sharpen: prefs.sharpen,
        acceleration,
        memoryMode,
        format: prefs.format,
        quality,
      });
    });
  };

  const chooseDestination = async () => {
    const selected = await chooseFolder();
    if (selected) toast.ok(`Saving to ${selected.name}`);
  };

  return (
    <div className="fade-in upscale-page">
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

      {runGate.dialog}

      <PageHead
        icon={chrome?.icon ?? 'image'}
        title={chrome?.title ?? 'Image Upscaler'}
        actions={
          <>
            {chrome?.switch}
            {source ? (
              <Button
                size="sm"
                variant="quiet"
                icon="x"
                disabled={singleStatus === 'running'}
                onClick={() => {
                  clearSource();
                  setView('source');
                }}
              >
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
              title="Drop an image, or click to browse"
              icon="image"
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
                    { value: 'source', label: 'Original' },
                    { value: 'result', label: 'Result', disabled: !singleResult },
                  ]}
                  size="sm"
                />
              }
            />
            <div className="card-body">
              <PreviewPane
                checker={prefs.format === 'png'}
                busy={singleStatus === 'running'}
                scanLabel="Upscaling"
                minHeight={320}
              >
                {shown ? <img src={shown} alt="Preview" className="preview-media" style={{ maxHeight: 440 }} /> : null}
              </PreviewPane>
              <div className="row wrap" style={{ gap: 8, marginTop: 12 }}>
                <Button
                  icon="download"
                  variant="primary"
                  disabled={!singleResult}
                  onClick={() => void saveSingle(prefs.format, quality)}
                >
                  Save {prefs.format.toUpperCase()}
                </Button>
                <Button
                  variant="quiet"
                  icon="upload"
                  disabled={singleStatus === 'running'}
                  onClick={() => fileInput.current?.click()}
                >
                  Replace
                </Button>
                {singleResult && (
                  <span className="tiny muted">
                    {formatBytes(singleResult.size)}
                  </span>
                )}
              </div>
            </div>
          </Card>
        )}


        <BatchSection
          model={model}
          modelReady={modelReady}
          modelLocked={modelLocked}
          singleStatus={singleStatus}
          prefs={prefs}
          limits={limits}
          acceleration={acceleration}
          memoryMode={memoryMode}
          batchConcurrency={batchConcurrency}
          quality={quality}
        />

        <UpscaleHistory />
        </div>

        <div className="stack">
        <Card flush>
          <CardHead title="Output" icon="frame" />
          <div className="card-body col" style={{ gap: 12 }}>
            <Field label="Scale mode">
              <Segmented
                value={prefs.mode}
                onChange={(value) => setPrefs({ mode: value as ScaleMode })}
                options={[
                  { value: 'long-edge', label: 'By size' },
                  { value: 'factor', label: 'By factor' },
                ]}
                block
              />
            </Field>
            {prefs.mode === 'long-edge' ? (
              <Field label="Resolution">
                <Segmented
                  value={String(prefs.preset)}
                  onChange={(value) => setPrefs({ preset: Number(value) })}
                  options={RESOLUTIONS.map((entry) => ({
                    value: String(entry.value),
                    label: entry.label,
                    icon: entry.value <= limits.image ? ('monitor' as const) : ('lock' as const),
                    disabled: entry.value > limits.image,
                  }))}
                  block
                />
              </Field>
            ) : (
              <Field label="Factor">
                <Segmented
                  value={String(prefs.factor)}
                  onChange={(value) => setPrefs({ factor: Number(value) })}
                  options={[
                    { value: '2', label: '2×' },
                    { value: '3', label: '3×' },
                    { value: '4', label: '4×' },
                    { value: '8', label: '8×' },
                  ]}
                  block
                />
              </Field>
            )}
            <Field label="Format">
              <Segmented
                value={prefs.format}
                onChange={(value) => setPrefs({ format: value as UpscaleFormat })}
                options={FORMATS}
                block
              />
            </Field>
            <Range
              label="Detail recovery"
              min={0}
              max={1}
              step={0.05}
              value={prefs.sharpen}
              format={(value) => value.toFixed(2)}
              onChange={(value) => setPrefs({ sharpen: value })}
            />
            {prefs.format !== 'png' && <QualityControl label="Quality" />}
            <Field label="Save to">
              <div className="folder-row">
                <button
                  type="button"
                  className="folder-select"
                  onClick={() => void chooseDestination()}
                  disabled={!folderSupported}
                  title={folderSupported ? 'Choose where finished images are saved' : 'Folder selection is unavailable in this browser'}
                >
                  <Icon name="folder" size={17} />
                  <span className="strong truncate">{folder?.name ?? (folderSupported ? 'Choose Folder' : 'Downloads')}</span>
                  <Icon name="chevron-right" size={14} />
                </button>
                {folder && (
                  <IconButton
                    size="sm"
                    variant="quiet"
                    icon="x"
                    label="Clear output folder"
                    onClick={() => void clearFolder()}
                  />
                )}
              </div>
            </Field>
            {folderError && <span className="tiny" style={{ color: 'var(--danger)' }}>{folderError}</span>}
          </div>
        </Card>

        <Card flush>
          <CardHead title="Model" icon="cpu" />
          <div className="card-body">
            <ModelPicker
              category="image-upscale"
              value={model.id}
              onChange={(id) => setPrefs({ modelId: id })}
              variant="dropdown"
            />

          </div>
        </Card>

        <RunCard
          canRun={canRun}
          onRun={run}
          modelLocked={modelLocked}
          modelReady={modelReady}
          hasSource={Boolean(source)}
          batchRunning={batchRunning}
          format={prefs.format}
          quality={quality}
        />
        </div>
      </div>
    </div>
  );
}
