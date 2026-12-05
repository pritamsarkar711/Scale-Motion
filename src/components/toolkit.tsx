import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { Icon, type IconName } from './Icons';
import { Badge, Button, Card, CardHead, Field, Modal, Progress, Range, Select, TextInput } from './ui';
import { useSession } from '../state/session';
import { useSettings } from '../state/settings';
import { useUsage } from '../state/settings';
import { toast } from '../state/ui';
import { checkGate } from '../state/settings';
import type { ToolId } from '../lib/tools';
import { installModel, isModelReady, removeModel, useVault } from '../engine/vault';
import { MODELS, modelsFor, type ModelCategory, type ModelSpec } from '../data/models';
import { ModelMark } from './ModelMark';
import { formatBytes } from '../lib/platform';
import { useJobs, runJob, cancelJob, resetJob, warnJob, type JobState } from '../state/jobs';
import { Link } from 'react-router-dom';

/* ------------------------------------------------------------------- tasks */

export interface TaskState {
  busy: boolean;
  progress: number;
  stage: string;
  detail?: string;
  warnings: string[];
  error: string | null;
}

function useLocalTask() {
  const [state, setState] = useState<TaskState>({
    busy: false,
    progress: 0,
    stage: '',
    warnings: [],
    error: null,
  });
  const controller = useRef<AbortController | null>(null);

  const lastReport = useRef({ at: 0, progress: -1, stage: '' });
  const report = useCallback((progress: number, stage?: string, detail?: string) => {
    const now = performance.now();
    const unchanged = progress === lastReport.current.progress && (stage ?? '') === lastReport.current.stage;
    // Progress callbacks can fire many times per frame; keep the UI at a calm
    // ~12 fps instead of re-rendering the whole tool on every band.
    if (unchanged && now - lastReport.current.at < 90) return;
    if (progress < 100 && now - lastReport.current.at < 60) return;
    lastReport.current = { at: now, progress, stage: stage ?? '' };
    setState((s) => ({ ...s, progress, stage: stage ?? s.stage, detail }));
  }, []);

  const warn = useCallback((message: string) => {
    setState((s) => ({ ...s, warnings: s.warnings.includes(message) ? s.warnings : [...s.warnings, message] }));
  }, []);

  const run = useCallback(
    async (job: (report: (p: number, stage?: string, detail?: string) => void, signal: AbortSignal) => Promise<void>) => {
      controller.current?.abort();
      const current = new AbortController();
      controller.current = current;
      setState({ busy: true, progress: 0, stage: 'Starting', warnings: [], error: null });
      try {
        await job(report, current.signal);
        if (controller.current !== current) return;
        if (current.signal.aborted) {
          setState((s) => ({ ...s, busy: false, stage: 'Cancelled' }));
          return;
        }
        setState((s) => ({ ...s, busy: false, progress: 100, stage: 'Done' }));
      } catch (error) {
        if (controller.current !== current) return;
        const message = error instanceof Error ? error.message : String(error);
        if (current.signal.aborted || /cancel/i.test(message)) {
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
    controller.current = null;
    setState((s) => ({ ...s, busy: false, stage: 'Cancelled' }));
  }, []);

  useEffect(() => () => controller.current?.abort(), []);

  const reset = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setState({ busy: false, progress: 0, stage: '', warnings: [], error: null });
  }, []);

  return { state, run, cancel, reset, report, warn };
}

const DETACHED_KEY = '__detached-task';

function useSharedTask(key: string) {
  const state = useJobs((store) => store.tasks[key] as JobState | undefined);
  const run = useCallback(
    (job: (report: (p: number, stage?: string, detail?: string) => void, signal: AbortSignal) => Promise<void>) =>
      runJob(key, job),
    [key],
  );
  const cancel = useCallback(() => cancelJob(key), [key]);
  const reset = useCallback(() => resetJob(key), [key]);
  const report = useCallback(
    (progress: number, stage?: string, detail?: string) => {
      useJobs.getState().setTask(key, { progress, stage: stage ?? useJobs.getState().tasks[key]?.stage ?? '', detail });
    },
    [key],
  );
  const warn = useCallback((message: string) => warnJob(key, message), [key]);
  return { state: state ?? { busy: false, progress: 0, stage: '', warnings: [], error: null }, run, cancel, reset, report, warn };
}

/**
 * Tool task state. Pass a tool id to keep work alive across route changes; a
 * key-less call keeps the original component-local lifecycle for harnesses.
 */
export function useTask(key?: string) {
  const local = useLocalTask();
  const shared = useSharedTask(key ?? DETACHED_KEY);
  return key ? shared : local;
}

/* -------------------------------------------------------- resource gating */

const HEAVY_CONSENT = 'scalmo:consent:heavy';
/** Weight at which a local model stops being a quick job. */
const HEAVY_MODEL_MB = 30;
/** 2K is where a model run occupies the machine for minutes, not seconds. */
const HEAVY_EDGE = 2048;

/**
 * One question before a run that will tie up the machine. Two words and no
 * lecture, and an agreement is remembered so the same person is not asked twice
 * for the same kind of job. A run that is not heavy never opens a dialog.
 *
 * `edge` is the long side in pixels, or 'batch' for a queue whose per-file output
 * size is not known yet — a batch of heavy runs is long work regardless, and the
 * dialog then names the model without claiming a number.
 */
export function useHeavyRun(model?: ModelSpec | null, edge: number | 'batch' = 0) {
  const [pending, setPending] = useState<null | (() => void)>(null);
  const heavy = Boolean(model && model.sizeMB >= HEAVY_MODEL_MB) && (edge === 'batch' || edge >= HEAVY_EDGE);
  const gate = (run: () => void) => {
    if (!heavy || localStorage.getItem(HEAVY_CONSENT) === '1') return run();
    setPending(() => run);
  };
  const answer = (ok: boolean) => {
    const run = pending;
    setPending(null);
    if (!run || !ok) return;
    try {
      localStorage.setItem(HEAVY_CONSENT, '1');
    } catch {
      /* Private mode: the question simply comes back next run. */
    }
    run();
  };
  const dialog = pending ? (
    <Modal
      open
      onClose={() => answer(false)}
      title="Run at this size?"
      icon="cpu"
      width={330}
      footer={
        <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
          <Button size="sm" variant="quiet" onClick={() => answer(false)}>Disagree</Button>
          <Button size="sm" variant="primary" onClick={() => answer(true)}>Agree</Button>
        </div>
      }
    >
      <p className="small muted">{model?.name}{typeof edge === 'number' ? ` · ${edge} px` : null}</p>
    </Modal>
  ) : null;
  return { heavy, gate, dialog };
}

/* ------------------------------------------------------------- plan gating */

export function PlanGate({
  tool,
  children,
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
          {gate.limit && <span className="small muted">Daily limit</span>}
        </div>
        <h3>{gate.reason}</h3>
        <div className="row wrap" style={{ gap: 8 }}>
          <Link to="/app/subscription" className="btn btn-primary btn-sm">
            <Icon name="diamond" size={15} /> Upgrade
          </Link>
          <Link to="/app/models" className="btn btn-sm">
            <Icon name="model" size={15} /> Models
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
  /** A native select is much shorter than a long tile list. */
  variant?: 'list' | 'dropdown';
}

function ModelDropdown({
  options,
  active,
  onChange,
  label,
}: {
  options: ModelSpec[];
  active: ModelSpec | undefined;
  onChange: (id: string) => void;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <div className={clsx('model-dropdown', open && 'is-open')} ref={root}>
      <button
        type="button"
        className="model-dropdown-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((value) => !value)}
      >
        {active && <ModelMark model={active} size={18} />}
        <span className="model-dropdown-title">{active?.name ?? 'Select model'}</span>
        {active?.tier === 'pro' && <Badge tone="pro">Pro</Badge>}
        <Icon name="chevron-down" size={15} />
      </button>
      {open && (
        <div className="model-dropdown-menu" role="listbox" aria-label={label}>
          {(['Built-in', 'AI models'] as const).map((group) => {
            const groupOptions = options.filter((model) =>
              group === 'Built-in' ? model.runtime === 'classical' : model.runtime !== 'classical',
            );
            if (!groupOptions.length) return null;
            return (
              <div className="model-dropdown-group" key={group}>
                <span className="model-dropdown-group-label">{group}</span>
                {groupOptions.map((model) => {
                  const selected = model.id === active?.id;
                  const ready = isModelReady(model);
                  return (
                    <button
                      type="button"
                      key={model.id}
                      role="option"
                      aria-selected={selected}
                      className={clsx('model-dropdown-option', selected && 'is-selected')}
                      onClick={() => {
                        onChange(model.id);
                        setOpen(false);
                      }}
                    >
                      <ModelMark model={model} size={17} />
                      <span className="model-dropdown-name truncate">{model.name}</span>
                      {model.tier === 'pro' && <Badge tone="pro">Pro</Badge>}
                      {ready && <Icon name="check" size={14} className="model-ready" />}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ModelPicker({ category, value, onChange, label = 'Model', showAll, variant = 'list' }: ModelPickerProps) {
  const plan = useSession((s) => s.plan);
  const progress = useVault((s) => s.progress);
  useVault((s) => s.installed);
  useVault((s) => s.engineInstalled);
  const [installing, setInstalling] = useState<string | null>(null);
  const options = useMemo(() => modelsFor(category), [category]);
  const active = options.find((m) => m.id === value) ?? options[0];
  const ready = active ? isModelReady(active) : false;
  const activeProgress = active ? progress[active.id] : undefined;

  const install = async (model: ModelSpec) => {
    setInstalling(model.id);
    try {
      const result = await installModel(model);
      if (result.ok) toast.ok(`${model.name} installed`);
      else toast.error(result.error || 'Install failed');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Install failed');
    } finally {
      setInstalling(null);
    }
  };

  return (
    <div className="model-picker">
      {variant === 'dropdown' ? (
        <ModelDropdown options={options} active={active} onChange={onChange} label={label} />
      ) : (
        <>
          <div className="model-picker-head">
            <span className="mini-label">{label} <span className="model-count">{options.length}</span></span>
            {showAll && (
              <Link to="/app/models" className="model-picker-link">
                <Icon name="model" size={13} /> Library
              </Link>
            )}
          </div>

          <div className="model-options" role="listbox" aria-label={label}>
            {options.map((model) => {
              const modelReady = isModelReady(model);
              return (
                <button
                  type="button"
                  key={model.id}
                  role="option"
                  aria-selected={model.id === active?.id}
                  className={clsx('model-option', model.id === active?.id && 'is-active')}
                  onClick={() => onChange(model.id)}
                >
                  <ModelMark model={model} />
                  <span className="model-option-body">
                    <span className="model-option-name">{model.name}</span>
                  </span>
                  {model.tier === 'pro' && <Badge tone="pro">Pro</Badge>}
                  {modelReady && <Icon name="check" size={14} className="model-ready" />}
                </button>
              );
            })}
          </div>
        </>
      )}

      {active && active.runtime !== 'classical' && !ready && (active.tier !== 'pro' || plan === 'pro') && (
        <div className="model-install">
          {activeProgress?.status === 'downloading' ? (
            <Progress value={activeProgress.percent ?? 0} label={formatBytes(activeProgress.received)} />
          ) : (
            <Button
              size="sm"
              variant="primary"
              icon="download"
              loading={installing === active.id}
              onClick={() => install(active)}
            >
              Install {active.sizeMB ? formatBytes(active.sizeMB * 1024 * 1024) : ''}
            </Button>
          )}
          {activeProgress?.status === 'error' && (
            <span className="tiny" style={{ color: 'var(--danger)' }}>{activeProgress.error}</span>
          )}
        </div>
      )}

      {active?.tier === 'pro' && plan !== 'pro' && (
        <Link to="/app/subscription" className="model-pro-link">
          <Icon name="lock" size={12} /> Upgrade
        </Link>
      )}
    </div>
  );
}

/* --------------------------------------------------------------- model card */

export function ModelCard({ model, selected, onSelect }: { model: ModelSpec; selected?: boolean; onSelect?: () => void }) {
  const progress = useVault((s) => s.progress[model.id]);
  const installed = useVault((s) => Boolean(s.installed[model.id]));
  const record = useVault((s) => s.records[model.id]);
  const [busy, setBusy] = useState(false);
  const ready = isModelReady(model);
  const bytes = record?.bytes ?? (model.sizeMB ? model.sizeMB * 1024 * 1024 : 0);

  return (
    <div className={clsx('model-card', selected && 'is-active')}>
      <div className="model-card-top">
        <ModelMark model={model} size={17} />
        <div className="model-card-title">
          <div className="model-name-row">
            <span className="model-name">{model.name}</span>
            {model.tier === 'pro' && <Badge tone="pro">Pro</Badge>}
          </div>
        </div>
        {bytes > 0 && (
          <span className="model-size" title={record ? 'Measured in the model folder' : 'Catalogue estimate'}>
            {formatBytes(bytes)}
          </span>
        )}
      </div>
      {progress?.status === 'downloading' && <Progress value={progress.percent ?? 0} label={`${formatBytes(progress.received)} of ${formatBytes(progress.total)}`} />}
      {progress?.status === 'error' && <span className="tiny" style={{ color: 'var(--danger)' }}>{progress.error}</span>}
      <div className="model-foot">
        {(ready || installed) && (
          <span className="model-ready">
            <Icon name="check" size={13} />
            {installed ? 'Installed' : 'Ready'}
          </span>
        )}
        <div className="spacer" />
        {onSelect && (
          <Button size="sm" variant={selected ? 'primary' : 'default'} icon={selected ? 'check' : 'select'} onClick={onSelect}>
            {selected ? 'Selected' : 'Use'}
          </Button>
        )}
        {model.runtime === 'classical' ? null : installed ? (
          model.runtime === 'ncnn' ? null : (
            <Button
              size="sm"
              variant="quiet"
              icon="trash"
              onClick={async () => {
                if (!window.confirm(`Remove ${model.name}? The weights have to be downloaded again.`)) return;
                try {
                  await removeModel(model);
                  toast.info(`${model.name} removed`);
                } catch (error) {
                  toast.error(error instanceof Error ? error.message : 'The model could not be removed.');
                }
              }}
            >
              Remove
            </Button>
          )
        ) : ready ? null : (
          <Button
            size="sm"
            variant="primary"
            icon="download"
            loading={busy || progress?.status === 'downloading'}
            onClick={async () => {
              setBusy(true);
              try {
                const result = await installModel(model);
                if (result.ok) toast.ok(`${model.name} installed`);
                else toast.error(result.error || 'Install failed');
              } catch (error) {
                toast.error(error instanceof Error ? error.message : 'Install failed');
              } finally {
                setBusy(false);
              }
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
  busy,
  flush,
  scanLabel = 'Working',
}: {
  children: ReactNode;
  checker?: boolean;
  toolbar?: ReactNode;
  minHeight?: number;
  caption?: string;
  busy?: boolean;
  flush?: boolean;
  scanLabel?: string;
}) {
  return (
    <div className={clsx('preview', checker && 'preview-checker', flush && 'preview-flush')} style={{ minHeight }}>
      {toolbar && <div className="preview-toolbar">{toolbar}</div>}
      {children}
      {busy && (
        <div className="scan-overlay" role="status" aria-live="polite">
          <span className="scan-grid" />
          <span className="scan-line" />
          <span className="scan-corners" />
          <span className="scan-label">
            <span className="scan-dot" />
            {scanLabel}
          </span>
        </div>
      )}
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

/** Inline JPEG/WebP quality control; the same value is saved in Settings. */
export function QualityControl({ label = 'Export quality' }: { label?: string }) {
  const quality = useSettings((s) => s.jpegQuality);
  const setPreference = useSettings((s) => s.setPreference);
  return (
    <Range
      label={label}
      min={70}
      max={100}
      value={quality}
      format={(value) => `${value}%`}
      onChange={(value) => setPreference('jpegQuality', value)}
    />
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
  const gate = useMemo(() => (tool ? checkGate(tool, plan) : ({ allowed: true } as ReturnType<typeof checkGate>)), [tool, plan, counts]);
  const modelLocked = Boolean(model && model.tier === 'pro' && plan !== 'pro');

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
        <>
          <Button variant="primary" icon={icon} onClick={onRun} disabled={disabled || !gate.allowed || modelLocked} block size="lg">
            {label}
          </Button>
          {progress >= 100 && stage === 'Done' && <Progress value={100} label="Complete" />}
        </>
      )}
      {hint && !busy && <span className="tiny muted">{hint}</span>}
      {modelLocked && (
        <div className="notice notice-warn">
          <Icon name="lock" size={14} />
          <span className="small">This model is included with Pro.</span>
        </div>
      )}
      {!gate.allowed && tool && <span className="tiny" style={{ color: 'var(--warn)' }}>{gate.reason}</span>}
      {gate.allowed && gate.limit !== null && tool && (
        <span className="tiny muted">{gate.remaining} of {gate.limit} free runs left today</span>
      )}
      {hint && gate.limit === null && !error && <span className="tiny muted">{hint}</span>}
      {error && (
        <div className="notice notice-danger">
          <Icon name="circle-x" size={14} />
          <span className="small">{error}</span>
        </div>
      )}
      {warnings.slice(0, 8).map((warning) => (
        <div className="notice" key={warning}>
          <Icon name="info" size={14} />
          <span className="small">{warning}</span>
        </div>
      ))}
      {warnings.length > 8 && (
        <span className="tiny muted">+{warnings.length - 8} more warnings</span>
      )}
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
    // Open on something the user can actually run. Without this, a category
    // whose first entry is a downloadable neural model showed a disabled Run
    // button even though a bundled classical model was ready to go.
    const ready = available.find((entry) => isModelReady(entry));
    return ready?.id ?? available[0]?.id ?? '';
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
