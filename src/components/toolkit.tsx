import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { Icon, type IconName } from './Icons';
import { Badge, Button, Card, CardHead, Field, Progress, Select, TextInput } from './ui';
import { useSession } from '../state/session';
import { useUsage } from '../state/settings';
import { toast } from '../state/ui';
import { checkGate } from '../state/settings';
import type { ToolId } from '../lib/tools';
import { installModel, isModelReady, removeModel, useVault } from '../engine/vault';
import { MODELS, modelsFor, type ModelCategory, type ModelSpec, RUNTIME_LABEL } from '../data/models';
import { formatBytes } from '../lib/platform';
import { Link } from 'react-router-dom';
import { BrandLogo } from './brand/BrandLogo';

/* ------------------------------------------------------------------- tasks */

export interface TaskState {
  busy: boolean;
  progress: number;
  stage: string;
  detail?: string;
  warnings: string[];
  error: string | null;
}

export function useTask() {
  const [state, setState] = useState<TaskState>({
    busy: false,
    progress: 0,
    stage: '',
    warnings: [],
    error: null,
  });
  const controller = useRef<AbortController | null>(null);

  const report = useCallback((progress: number, stage?: string, detail?: string) => {
    setState((s) => ({ ...s, progress, stage: stage ?? s.stage, detail }));
  }, []);

  const warn = useCallback((message: string) => {
    setState((s) => ({ ...s, warnings: s.warnings.includes(message) ? s.warnings : [...s.warnings, message] }));
  }, []);

  const run = useCallback(
    async (job: (report: (p: number, stage?: string, detail?: string) => void, signal: AbortSignal) => Promise<void>) => {
      controller.current?.abort();
      controller.current = new AbortController();
      setState({ busy: true, progress: 0, stage: 'Starting', warnings: [], error: null });
      try {
        await job(report, controller.current.signal);
        setState((s) => ({ ...s, busy: false, progress: 100, stage: 'Done' }));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/cancel/i.test(message)) {
          setState((s) => ({ ...s, busy: false, stage: 'Cancelled', error: null }));
        } else {
          setState((s) => ({ ...s, busy: false, stage: 'Failed', error: message }));
          toast.error(message);
        }
      }
    },
    [report],
  );

  const cancel = useCallback(() => {
    controller.current?.abort();
    setState((s) => ({ ...s, busy: false, stage: 'Cancelled' }));
  }, []);

  const reset = useCallback(() => {
    controller.current?.abort();
    setState({ busy: false, progress: 0, stage: '', warnings: [], error: null });
  }, []);

  return { state, run, cancel, reset, report, warn };
}

/* ------------------------------------------------------------- plan gating */

export function PlanGate({
  tool,
  children,
  compact,
}: {
  tool: ToolId;
  children: ReactNode;
  compact?: boolean;
}) {
  const plan = useSession((s) => s.plan);
  const counts = useUsage((s) => s.counts);
  const gate = useMemo(() => checkGate(tool, plan), [tool, plan, counts]);
  if (gate.allowed) return <>{children}</>;
  return (
    <Card>
      <div className="col" style={{ gap: 10, alignItems: 'flex-start' }}>
        <div className="row">
          <Badge tone="pro" icon="diamond">
            Pro
          </Badge>
          {gate.limit ? <span className="small muted">Daily limit</span> : <span className="small muted">Included with Pro</span>}
        </div>
        <h3>{gate.reason}</h3>
        {!compact && (
          <p className="small muted" style={{ maxWidth: '52ch' }}>
            Pro unlocks every premium model, unlimited generations and the vector generators.
          </p>
        )}
        <div className="row wrap" style={{ gap: 8 }}>
          <Link to="/app/subscription" className="btn btn-primary btn-sm">
            <Icon name="diamond" size={15} /> Upgrade to Pro
          </Link>
          <Link to="/app/models" className="btn btn-sm">
            <Icon name="hard-drive" size={15} /> Manage models
          </Link>
        </div>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------- model picker */

interface ModelPickerProps {
  category: ModelCategory;
  value: string;
  onChange: (id: string) => void;
  label?: string;
  showAll?: boolean;
}

export function ModelPicker({ category, value, onChange, label = 'Model', showAll }: ModelPickerProps) {
  const plan = useSession((s) => s.plan);
  const progress = useVault((s) => s.progress);
  const [installing, setInstalling] = useState<string | null>(null);
  const options = useMemo(() => modelsFor(category), [category]);
  const active = options.find((m) => m.id === value) ?? options[0];
  const ready = active ? isModelReady(active) : false;
  const activeProgress = active ? progress[active.id] : undefined;

  const install = async (model: ModelSpec) => {
    setInstalling(model.id);
    const result = await installModel(model);
    setInstalling(null);
    if (result.ok) toast.ok(`${model.name} installed`);
    else toast.error(result.error || 'Install failed');
  };

  return (
    <div className="col" style={{ gap: 9 }}>
      <Field label={label}>
        <Select
          value={active?.id ?? ''}
          onChange={onChange}
          options={options.map((model) => ({
            value: model.id,
            label: `${model.tier === 'pro' ? 'Pro · ' : ''}${model.name} · ${model.scale}×`,
            group: model.runtime === 'classical' ? 'Built in' : model.runtime === 'onnx' ? 'ONNX models' : 'Vulkan GPU models',
          }))}
        />
      </Field>

      {active && (
        <div className="col" style={{ gap: 8 }}>
          <div className="row wrap" style={{ gap: 6 }}>
            <Badge tone={active.runtime === 'classical' ? 'accent' : 'plain'}>{RUNTIME_LABEL[active.runtime]}</Badge>
            <Badge tone={active.tier === 'pro' ? 'pro' : 'free'}>{active.tier === 'pro' ? 'Pro' : 'Free'}</Badge>
            <Badge tone={active.commercial === 'permissive' ? 'ok' : 'warn'}>
              {active.commercial === 'permissive' ? 'Commercial' : 'Check licence'}
            </Badge>
            <span className="tiny muted">{active.license}</span>
          </div>
          <p className="hint">{active.notes}</p>
          <div className="row-between tiny muted">
            <span className="row" style={{ gap: 4 }}>
              <Icon name="gauge" size={13} /> Quality {active.quality}/5
            </span>
            <span className="row" style={{ gap: 4 }}>
              <Icon name="activity" size={13} /> Speed {active.speed}/5
            </span>
            <span>{active.sizeMB ? formatBytes(active.sizeMB * 1024 * 1024) : 'built in'}</span>
          </div>

          {active.tier === 'pro' && plan !== 'pro' && (
            <div className="notice notice-warn">
              <Icon name="lock" size={14} />
              <span className="small">Pro model — upgrade to run it.</span>
            </div>
          )}

          {active.runtime !== 'classical' && !ready && (
            <div className="col" style={{ gap: 6 }}>
              {activeProgress?.status === 'downloading' ? (
                <Progress value={activeProgress.percent ?? 0} label={`Downloading · ${formatBytes(activeProgress.received)}`} />
              ) : (
                <Button
                  size="sm"
                  variant="primary"
                  icon="download"
                  loading={installing === active.id}
                  onClick={() => install(active)}
                >
                  Install · {active.sizeMB ? formatBytes(active.sizeMB * 1024 * 1024) : 'model'}
                </Button>
              )}
              {activeProgress?.status === 'error' && <span className="hint" style={{ color: 'var(--danger)' }}>{activeProgress.error}</span>}
            </div>
          )}

          {active.runtime === 'ncnn' && ready && (
            <span className="tiny muted row" style={{ gap: 4 }}>
              <Icon name="cpu" size={13} /> GPU engine ready
            </span>
          )}
        </div>
      )}

      {showAll && (
        <Link to="/app/models" className="small row" style={{ gap: 5 }}>
          <Icon name="hard-drive" size={14} /> All models & installs
        </Link>
      )}
    </div>
  );
}

/* --------------------------------------------------------------- model card */

export function ModelCard({ model, selected, onSelect }: { model: ModelSpec; selected?: boolean; onSelect?: () => void }) {
  const plan = useSession((s) => s.plan);
  const progress = useVault((s) => s.progress[model.id]);
  const installed = useVault((s) => Boolean(s.installed[model.id]));
  const [busy, setBusy] = useState(false);
  const ready = isModelReady(model);
  const locked = model.tier === 'pro' && plan !== 'pro';

  return (
    <div className={clsx('model-card', selected && 'is-active')}>
      <div className="model-head">
        <div className="model-logo">
          {model.vendor === 'huggingface' ? (
            <BrandLogo slug="huggingface" size={16} />
          ) : model.vendor === 'github' ? (
            <BrandLogo slug="github" size={16} mono />
          ) : model.vendor === 'scalemotion' ? (
            <Icon name="cube" size={16} />
          ) : (
            <Icon name="cpu" size={16} />
          )}
        </div>
        <div className="grow">
          <div className="model-name">{model.name}</div>
          <div className="model-meta">
            <span>{model.family}</span>
            <span>·</span>
            <span>{model.scale}×</span>
            <span>·</span>
            <span>{model.sizeMB ? `${model.sizeMB} MB` : 'built in'}</span>
          </div>
        </div>
        {locked ? <Badge tone="pro">Pro</Badge> : model.tier === 'pro' ? <Badge tone="pro">Pro</Badge> : null}
      </div>
      <p className="tiny muted" style={{ lineHeight: 1.45 }}>{model.notes}</p>
      <div className="model-meta">
        <Badge tone="plain">{RUNTIME_LABEL[model.runtime]}</Badge>
        <Badge tone={model.commercial === 'permissive' ? 'ok' : 'warn'}>
          {model.commercial === 'permissive' ? model.license : 'Check licence'}
        </Badge>
        {ready && <Badge tone="accent" icon="check">Ready</Badge>}
      </div>
      {progress?.status === 'downloading' && <Progress value={progress.percent ?? 0} label={`${formatBytes(progress.received)} of ${formatBytes(progress.total)}`} />}
      {progress?.status === 'error' && <span className="tiny" style={{ color: 'var(--danger)' }}>{progress.error}</span>}
      <div className="model-foot">
        {onSelect && (
          <Button size="sm" variant={selected ? 'primary' : 'default'} icon={selected ? 'check' : 'select'} onClick={onSelect}>
            {selected ? 'Selected' : 'Use'}
          </Button>
        )}
        <div className="spacer" />
        {model.runtime === 'classical' ? (
          <span className="tiny muted">No download</span>
        ) : installed ? (
          <Button
            size="sm"
            variant="quiet"
            icon="trash"
            onClick={async () => {
              await removeModel(model);
              toast.info(`${model.name} removed`);
            }}
          >
            Remove
          </Button>
        ) : (
          <Button
            size="sm"
            icon="download"
            loading={busy || progress?.status === 'downloading'}
            onClick={async () => {
              setBusy(true);
              const result = await installModel(model);
              setBusy(false);
              if (result.ok) toast.ok(`${model.name} installed`);
              else toast.error(result.error || 'Install failed');
            }}
          >
            Install
          </Button>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ outputs */

export function PreviewPane({
  children,
  checker,
  toolbar,
  minHeight = 280,
  caption,
}: {
  children: ReactNode;
  checker?: boolean;
  toolbar?: ReactNode;
  minHeight?: number;
  caption?: string;
}) {
  return (
    <div className={clsx('preview', checker && 'preview-checker')} style={{ minHeight }}>
      {toolbar && <div className="preview-toolbar">{toolbar}</div>}
      {children}
      {caption && (
        <div
          className="tiny muted mono"
          style={{ position: 'absolute', left: 10, bottom: 8, background: 'var(--surface)', padding: '2px 6px', borderRadius: 2 }}
        >
          {caption}
        </div>
      )}
    </div>
  );
}

export function RunPanel({
  tool,
  busy,
  progress,
  stage,
  detail,
  error,
  warnings,
  onRun,
  onCancel,
  label = 'Generate',
  icon = 'play',
  disabled,
  hint,
  children,
  model,
}: {
  tool?: ToolId;
  model?: ModelSpec;
  busy: boolean;
  progress: number;
  stage: string;
  detail?: string;
  error: string | null;
  warnings: string[];
  onRun: () => void;
  onCancel: () => void;
  label?: string;
  icon?: IconName;
  disabled?: boolean;
  hint?: string;
  children?: ReactNode;
}) {
  const plan = useSession((s) => s.plan);
  const counts = useUsage((s) => s.counts);
  const consume = useUsage((s) => s.consume);
  const gate = useMemo(() => (tool ? checkGate(tool, plan) : ({ allowed: true } as ReturnType<typeof checkGate>)), [tool, plan, counts]);
  const modelLocked = Boolean(model && model.tier === 'pro' && plan !== 'pro');
  const wasBusy = useRef(false);

  // Count a finished generation against the daily allowance.
  useEffect(() => {
    if (wasBusy.current && !busy && !error && tool && !modelLocked) consume(tool);
    wasBusy.current = busy;
  }, [busy, error, tool, consume, modelLocked]);

  return (
    <div className="col" style={{ gap: 10 }}>
      {busy ? (
        <>
          <Progress value={progress} label={detail ? `${stage} · ${detail}` : stage} />
          <Button variant="default" icon="x" onClick={onCancel} block>
            Cancel
          </Button>
        </>
      ) : (
        <Button variant="primary" icon={icon} onClick={onRun} disabled={disabled || !gate.allowed || modelLocked} block size="lg">
          {label}
        </Button>
      )}
      {modelLocked && (
        <div className="notice notice-warn">
          <Icon name="lock" size={14} />
          <span className="small">{model?.name} is a Pro model. Upgrade to run it.</span>
        </div>
      )}
      {!gate.allowed && tool && <span className="tiny" style={{ color: 'var(--warn)' }}>{gate.reason}</span>}
      {gate.allowed && gate.limit !== null && tool && (
        <span className="tiny muted">{gate.remaining} of {gate.limit} free runs left today</span>
      )}
      {error && (
        <div className="notice notice-danger">
          <Icon name="circle-x" size={14} />
          <span className="small">{error}</span>
        </div>
      )}
      {warnings.map((warning) => (
        <div className="notice" key={warning}>
          <Icon name="info" size={14} />
          <span className="small">{warning}</span>
        </div>
      ))}
      {hint && <span className="hint">{hint}</span>}
      {children}
    </div>
  );
}

export function ExportBar({
  children,
  note,
}: {
  children: ReactNode;
  note?: string;
}) {
  return (
    <div className="row-between wrap" style={{ gap: 8 }}>
      <div className="row wrap" style={{ gap: 8 }}>{children}</div>
      {note && <span className="tiny muted">{note}</span>}
    </div>
  );
}

/* ------------------------------------------------------------- resolution */

export const RESOLUTION_PRESETS = [
  { id: 2048, label: '2K' },
  { id: 2560, label: '2.5K' },
  { id: 4096, label: '4K' },
  { id: 6144, label: '6K' },
  { id: 8192, label: '8K' },
  { id: 12288, label: '12K' },
  { id: 15360, label: '16K' },
];

export function ResolutionField({
  value,
  onChange,
  label = 'Output size',
  options = RESOLUTION_PRESETS,
  hint,
}: {
  value: number;
  onChange: (value: number) => void;
  label?: string;
  options?: { id: number; label: string }[];
  hint?: string;
}) {
  return (
    <Field label={label} hint={hint}>
      <Select
        value={String(value)}
        onChange={(next) => onChange(Number(next))}
        options={options.map((option) => ({ value: String(option.id), label: `${option.label} · ${option.id} px` }))}
      />
    </Field>
  );
}

export function CustomSizeField({
  width,
  height,
  onChange,
}: {
  width: number;
  height: number;
  onChange: (width: number, height: number) => void;
}) {
  return (
    <div className="grid grid-2">
      <Field label="Width">
        <TextInput
          type="number"
          min={16}
          max={16384}
          value={width}
          onChange={(e) => onChange(Math.max(16, Math.min(16384, Number(e.target.value) || 0)), height)}
        />
      </Field>
      <Field label="Height">
        <TextInput
          type="number"
          min={16}
          max={16384}
          value={height}
          onChange={(e) => onChange(width, Math.max(16, Math.min(16384, Number(e.target.value) || 0)))}
        />
      </Field>
    </div>
  );
}

/* ---------------------------------------------------------------- shortcuts */

export function AsideCard({ title, icon, children, actions }: { title: string; icon?: IconName; children: ReactNode; actions?: ReactNode }) {
  return (
    <Card flush>
      <CardHead title={title} icon={icon} actions={actions} />
      <div className="card-body">{children}</div>
    </Card>
  );
}

export function useModelSelection(category: ModelCategory, preferred?: string) {
  const available = useMemo(() => modelsFor(category), [category]);
  const initial = useMemo(() => {
    if (preferred && available.some((m) => m.id === preferred)) return preferred;
    return available[0]?.id ?? '';
  }, [preferred, available]);
  const [modelId, setModelId] = useState(initial);
  useEffect(() => {
    if (!available.some((m) => m.id === modelId)) setModelId(available[0]?.id ?? '');
  }, [available, modelId]);
  const model = available.find((m) => m.id === modelId) ?? available[0];
  return { modelId, setModelId, model, models: available };
}

export function useLastEngines() {
  const installed = useVault((s) => s.engineInstalled);
  return installed;
}

export const MODEL_COUNT = MODELS.length;
