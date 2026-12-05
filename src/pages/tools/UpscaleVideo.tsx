import { useEffect, useMemo } from 'react';
import {
  Button,
  Card,
  CardHead,
  Dropzone,
  Field,
  IconButton,
  PageHead,
  Progress,
  Segmented,
  Select,
} from '../../components/ui';
import { Icon } from '../../components/Icons';
import { ModelPicker, PreviewPane, useHeavyRun } from '../../components/toolkit';
import type { PageChrome } from '../../components/ui';
import { BatchQueue } from '../../components/BatchQueue';
import { UpscaleHistory } from '../../components/UpscaleHistory';
import { useModelReady } from '../../engine/vault';
import { modelsFor } from '../../data/models';
import { formatBytes } from '../../lib/platform';
import { useSettings } from '../../state/settings';
import { useSession } from '../../state/session';
import { planLimits } from '../../lib/limits';
import { useOutputFolder } from '../../state/outputFolder';
import { toast } from '../../state/ui';
import {
  MAX_VIDEO_BATCH,
  useVideoUpscaleSession,
  type VideoFpsChoice,
} from '../../state/videoUpscaleSession';
import { VIDEO_ACCEPT } from '../../engine/video';

const RESOLUTIONS = [2560, 3840, 7680];

export default function UpscaleVideoPage({ chrome }: { chrome?: PageChrome } = {}) {
  const plan = useSession((s) => s.plan);
  const planCode = useSession((s) => s.planCode);
  const limits = planLimits(plan, planCode);
  const memoryMode = useSettings((s) => s.memoryMode);
  const acceleration = useSettings((s) => s.acceleration);

  const source = useVideoUpscaleSession((s) => s.source);
  const prefs = useVideoUpscaleSession((s) => s.prefs);
  const setPrefs = useVideoUpscaleSession((s) => s.setPrefs);
  const singleStatus = useVideoUpscaleSession((s) => s.single.status);
  const singleResult = useVideoUpscaleSession((s) => s.single.result);
  const batchRunning = useVideoUpscaleSession((s) => s.batchRunning);
  const loadSource = useVideoUpscaleSession((s) => s.loadSource);
  const clearSource = useVideoUpscaleSession((s) => s.clearSource);
  const startSingle = useVideoUpscaleSession((s) => s.startSingle);
  const saveSingle = useVideoUpscaleSession((s) => s.saveSingle);

  const folder = useOutputFolder((s) => s.folder);
  const folderSupported = useOutputFolder((s) => s.supported);
  const folderError = useOutputFolder((s) => s.error);
  const initFolder = useOutputFolder((s) => s.init);
  const chooseFolder = useOutputFolder((s) => s.choose);
  const clearFolder = useOutputFolder((s) => s.clear);

  const models = useMemo(() => modelsFor('video-upscale'), []);
  const model = models.find((entry) => entry.id === prefs.modelId) ?? models[0];
  const modelReady = useModelReady(model);
  const modelLocked = model.tier === 'pro' && plan !== 'pro';
  const canRun = Boolean(source && modelReady && !modelLocked && !batchRunning && singleStatus !== 'running');
  const runGate = useHeavyRun(model, prefs.preset);

  useEffect(() => {
    void initFolder();
  }, [initFolder]);

  useEffect(() => {
    if (prefs.preset > limits.video) setPrefs({ preset: limits.video });
  }, [prefs.preset, limits.video, setPrefs]);

  useEffect(() => {
    if (!source) return;
    const edge = Math.max(source.probe.width, source.probe.height);
    const preferred = Math.min(limits.video, Math.max(2560, edge * 2));
    if (preferred !== prefs.preset && preferred > prefs.preset) setPrefs({ preset: preferred });
    // Only react to a newly loaded clip; the user owns later changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  const run = () => {
    if (!canRun) return;
    runGate.gate(() => {
      void startSingle({
        model,
        preset: prefs.preset,
        fpsChoice: prefs.fpsChoice,
        acceleration,
        memoryMode,
        limit: limits.video,
      });
    });
  };

  const chooseDestination = async () => {
    const selected = await chooseFolder();
    if (selected) toast.ok(`Saving to ${selected.name}`);
  };

  return (
    <div className="fade-in upscale-page">
      {runGate.dialog}
      <PageHead
        icon={chrome?.icon ?? 'video-upscale'}
        title={chrome?.title ?? 'Video Upscaler'}
        actions={
          <>
            {chrome?.switch}
            {source ? (
              <Button size="sm" variant="quiet" icon="x" disabled={singleStatus === 'running'} onClick={clearSource}>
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
              accept={VIDEO_ACCEPT}
              title="Drop a video, or click to browse"
              icon="video-upscale"
              onFiles={(files) => void loadSource(files[0])}
            />
          </Card>
        ) : (
          <Card flush>
            <CardHead title={source.name} icon="video-upscale" />
            <div className="card-body">
              <PreviewPane busy={singleStatus === 'running'} scanLabel="Upscaling frames" minHeight={300}>
                {singleResult ? (
                  <video src={singleResult.url} controls className="preview-media" style={{ maxHeight: 460 }} />
                ) : (
                  <video src={source.probe.url} controls muted className="preview-media" style={{ maxHeight: 460 }} />
                )}
              </PreviewPane>
              <div className="row wrap" style={{ gap: 8, marginTop: 12 }}>
                <Button icon="download" variant="primary" disabled={!singleResult} onClick={() => void saveSingle()}>
                  Save MP4
                </Button>
                {singleResult && <span className="tiny muted">{formatBytes(singleResult.size)}</span>}
              </div>
            </div>
          </Card>
        )}


        <BatchSection
          modelReady={modelReady}
          modelLocked={modelLocked}
          singleStatus={singleStatus}
          preset={prefs.preset}
          fpsChoice={prefs.fpsChoice}
          modelId={model.id}
          limit={limits.video}
          acceleration={acceleration}
          memoryMode={memoryMode}
        />

        <UpscaleHistory />
        </div>

        <div className="stack">
        <Card flush>
          <CardHead title="Output" icon="frame" />
          <div className="card-body col" style={{ gap: 12 }}>
            <Field label="Resolution">
              <Segmented
                value={String(prefs.preset)}
                onChange={(value) => setPrefs({ preset: Number(value) })}
                options={RESOLUTIONS.map((value) => ({
                  value: String(value),
                  label: value === 2560 ? '2K' : value === 3840 ? '4K' : '8K',
                  icon: value <= limits.video ? ('monitor' as const) : ('lock' as const),
                  disabled: value > limits.video,
                }))}
                block
              />
            </Field>
            <Field label="Frame rate">
              <Select
                value={String(prefs.fpsChoice)}
                onChange={(value) =>
                  setPrefs({ fpsChoice: value === 'auto' ? 'auto' : (Number(value) as VideoFpsChoice) })
                }
                options={[
                  { value: 'auto', label: 'Auto' },
                  { value: '24', label: '24 fps' },
                  { value: '30', label: '30 fps' },
                  { value: '60', label: '60 fps' },
                ]}
              />
            </Field>
            <Field label="Save to">
              <div className="folder-row">
                <button
                  type="button"
                  className="folder-select"
                  onClick={() => void chooseDestination()}
                  disabled={!folderSupported}
                  title={folderSupported ? 'Choose where finished videos are saved' : 'Folder selection is unavailable in this browser'}
                >
                  <Icon name="folder" size={17} />
                  <span className="strong truncate">{folder?.name ?? 'Choose Folder'}</span>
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
              category="video-upscale"
              value={model.id}
              onChange={(id) => setPrefs({ modelId: id })}
              variant="dropdown"
            />

          </div>
        </Card>

        <RunCard
          canRun={canRun}
          onRun={run}
          hasSource={Boolean(source)}
          modelReady={modelReady}
          modelLocked={modelLocked}
          batchRunning={batchRunning}
        />
        </div>
      </div>
    </div>
  );
}

function RunCard({
  canRun,
  onRun,
  hasSource,
  modelReady,
  modelLocked,
  batchRunning,
}: {
  canRun: boolean;
  onRun: () => void;
  hasSource: boolean;
  modelReady: boolean;
  modelLocked: boolean;
  batchRunning: boolean;
}) {
  const single = useVideoUpscaleSession((s) => s.single);
  const cancelSingle = useVideoUpscaleSession((s) => s.cancelSingle);
  const saveSingle = useVideoUpscaleSession((s) => s.saveSingle);
  const progressPct = Math.max(0, Math.min(100, Math.round(single.progress)));

  return (
    <Card flush>
      <CardHead title="Run" icon="play" />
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
                  <span className="tiny muted" style={{ display: 'block' }}>{formatBytes(single.result.size)}</span>
                </span>
                <Button size="sm" variant="quiet" icon="download" onClick={() => void saveSingle()}>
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
            {single.saveError && <span className="tiny" style={{ color: 'var(--danger)' }}>{single.saveError}</span>}
            <Button variant="primary" icon="video-upscale" block size="lg" disabled={!canRun} onClick={onRun}>
              {single.status === 'done' ? 'Upscale again' : 'Upscale video'}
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

function BatchSection({
  modelReady,
  modelLocked,
  singleStatus,
  preset,
  fpsChoice,
  modelId,
  limit,
  acceleration,
  memoryMode,
}: {
  modelReady: boolean;
  modelLocked: boolean;
  singleStatus: string;
  preset: number;
  fpsChoice: VideoFpsChoice;
  modelId: string;
  limit: number;
  acceleration: ReturnType<typeof useSettings.getState>['acceleration'];
  memoryMode: ReturnType<typeof useSettings.getState>['memoryMode'];
}) {
  const batch = useVideoUpscaleSession((s) => s.batch);
  const batchRunning = useVideoUpscaleSession((s) => s.batchRunning);
  const batchProgress = useVideoUpscaleSession((s) => s.batchProgress);
  const batchStage = useVideoUpscaleSession((s) => s.batchStage);
  const addBatch = useVideoUpscaleSession((s) => s.addBatch);
  const removeBatch = useVideoUpscaleSession((s) => s.removeBatch);
  const clearBatch = useVideoUpscaleSession((s) => s.clearBatch);
  const startBatch = useVideoUpscaleSession((s) => s.startBatch);
  const cancelBatch = useVideoUpscaleSession((s) => s.cancelBatch);
  const saveBatchItem = useVideoUpscaleSession((s) => s.saveBatchItem);
  const saveBatchAll = useVideoUpscaleSession((s) => s.saveBatchAll);
  const model = modelsFor('video-upscale').find((entry) => entry.id === modelId);
  // The queue clamps every file to the plan limit, so the dialog quotes that edge.
  const runGate = useHeavyRun(model, Math.min(preset, limit));

  return (
    <>
      {runGate.dialog}
      <BatchQueue
        title="Batch"
        icon="video-upscale"
        accept={VIDEO_ACCEPT}
        items={batch}
        busy={batchRunning}
        disabled={!modelReady || modelLocked || singleStatus === 'running'}
        max={MAX_VIDEO_BATCH}
        itemNoun="videos"
        onFiles={addBatch}
        onRun={() => {
          if (!model) return;
          runGate.gate(() => {
            void startBatch({ model, preset, fpsChoice, acceleration, memoryMode, limit });
          });
        }}
        onClear={clearBatch}
        onRemove={removeBatch}
        onSave={(id) => void saveBatchItem(id)}
        onSaveAll={() => void saveBatchAll()}
        runLabel="Upscale videos"
        doneLabel="Save all"
      />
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
