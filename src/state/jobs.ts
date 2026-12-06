import { create } from 'zustand';
import { TOOL_BY_ID, type ToolId } from '../lib/tools';
import { claimHeavy, heavyBusyMessage, releaseHeavy, type WorkClass } from './heavyGate';
import { toast } from './ui';

/**
 * Long-running tool work lives outside the React tree.
 *
 * A route change unmounts the page, but it must not abort a render. Jobs are
 * keyed by tool id, keep their own AbortController and publish progress into a
 * store that both the page and the shell can subscribe to.
 */
export interface JobState {
  busy: boolean;
  progress: number;
  stage: string;
  detail?: string;
  warnings: string[];
  error: string | null;
  startedAt?: number;
  finishedAt?: number;
}

export type JobReporter = (progress: number, stage?: string, detail?: string) => void;

export interface JobRun {
  (key: string, job: (report: JobReporter, signal: AbortSignal) => Promise<void>): Promise<void>;
}

const IDLE: JobState = { busy: false, progress: 0, stage: '', warnings: [], error: null };

const controllers = new Map<string, AbortController>();
const runs = new Map<string, number>();

interface JobsStore {
  tasks: Record<string, JobState>;
  setTask: (key: string, patch: Partial<JobState>) => void;
  clearTask: (key: string) => void;
}

export const useJobs = create<JobsStore>((set) => ({
  tasks: {},
  setTask: (key, patch) => set((state) => ({
    tasks: { ...state.tasks, [key]: { ...(state.tasks[key] ?? IDLE), ...patch } },
  })),
  clearTask: (key) => set((state) => {
    const tasks = { ...state.tasks };
    delete tasks[key];
    return { tasks };
  }),
}));

export function jobState(key: string): JobState {
  return useJobs.getState().tasks[key] ?? IDLE;
}

export function isJobRunning(key: string): boolean {
  return jobState(key).busy;
}

function setTask(key: string, patch: Partial<JobState>): void {
  useJobs.getState().setTask(key, patch);
}

/**
 * Which tools need the device to themselves. `model` is ONNX/NCNN inference,
 * `render` is a long CPU encode or trace, and anything unlisted is light enough
 * to start while a heavy job is already running. The media sessions claim their
 * own gate because they know the chosen model's runtime; these keys do not.
 */
const WORK_CLASS: Partial<Record<ToolId, WorkClass>> = {
  'html-mp4': 'render',
  'html-eps': 'render',
  'html-svg': 'render',
  'batch-render': 'render',
  'motion-video': 'render',
  'image-to-video': 'render',
  'image-to-vector': 'render',
  backgrounds: 'render',
};

export async function runJob(
  key: string,
  job: (report: JobReporter, signal: AbortSignal) => Promise<void>,
): Promise<void> {
  const name = TOOL_BY_ID[key as ToolId]?.name ?? key;
  const gate = claimHeavy({ key, label: name, kind: WORK_CLASS[key as ToolId] ?? 'light' });
  if (!gate) {
    const message = heavyBusyMessage(name);
    setTask(key, { busy: false, progress: 0, stage: 'Stopped', detail: undefined, warnings: [], error: message, finishedAt: Date.now() });
    toast.error(message);
    return;
  }
  controllers.get(key)?.abort();
  const runId = (runs.get(key) ?? 0) + 1;
  runs.set(key, runId);
  const current = new AbortController();
  controllers.set(key, current);
  setTask(key, { busy: true, progress: 0, stage: 'Starting', detail: undefined, warnings: [], error: null, startedAt: Date.now(), finishedAt: undefined });

  const live = () => runs.get(key) === runId;
  const report: JobReporter = (progress, stage, detail) => {
    if (!live() || current.signal.aborted) return;
    setTask(key, { progress, stage: stage ?? jobState(key).stage, detail });
  };
  try {
    await job(report, current.signal);
    if (!live()) return;
    if (current.signal.aborted) {
      setTask(key, { busy: false, stage: 'Cancelled', finishedAt: Date.now() });
      return;
    }
    setTask(key, { busy: false, progress: 100, stage: 'Done', detail: undefined, finishedAt: Date.now() });
    const meta = JOB_META[key as ToolId];
    const onRoute = window.location.hash.split('?')[0].startsWith(`#${meta?.route ?? ''}`);
    if (meta && (!onRoute || document.visibilityState === 'hidden')) {
      toast.action(`${meta.label} complete`, 'Open', () => { window.location.hash = `#${meta.route}`; });
    }
  } catch (error) {
    if (!live()) return;
    const message = error instanceof Error ? error.message : String(error);
    if (current.signal.aborted || /cancel/i.test(message)) {
      setTask(key, { busy: false, progress: 0, stage: 'Cancelled', detail: undefined, error: null, finishedAt: Date.now() });
    } else {
      setTask(key, { busy: false, stage: 'Stopped', detail: undefined, error: message, finishedAt: Date.now() });
      toast.error(message);
    }
  } finally {
    releaseHeavy(gate);
    if (controllers.get(key) === current) controllers.delete(key);
  }
}

export function cancelJob(key: string): void {
  runs.set(key, (runs.get(key) ?? 0) + 1);
  controllers.get(key)?.abort();
  controllers.delete(key);
  const current = jobState(key);
  setTask(key, {
    busy: false,
    progress: 0,
    stage: current.busy ? 'Cancelled' : current.stage === 'Done' ? 'Done' : current.stage,
    detail: undefined,
    error: null,
    finishedAt: Date.now(),
  });
}

export function resetJob(key: string): void {
  runs.set(key, (runs.get(key) ?? 0) + 1);
  controllers.get(key)?.abort();
  controllers.delete(key);
  useJobs.getState().setTask(key, { ...IDLE });
}

/** Adds a non-fatal warning to a running job (used by batch rows). */
export function warnJob(key: string, message: string): void {
  const warnings = jobState(key).warnings;
  if (!warnings.includes(message)) setTask(key, { warnings: [...warnings, message] });
}

export interface RunningJob {
  key: ToolId;
  label: string;
  route: string;
  progress: number;
  icon: 'code' | 'image' | 'film_frame' | 'vector-file' | 'file-eps' | 'file-svg' | 'layers' | 'motion' | 'play' | 'background' | 'tag' | 'trace' | 'pen' | 'vector' | 'wand-sparkles';
}

/**
 * Each HTML format job points at its own tab rather than the shared /app/html-renderer
 * prefix, because a running job on the page you are viewing suppresses its chip.
 */
const JOB_META: Partial<Record<ToolId, { label: string; route: string; icon: RunningJob['icon'] }>> = {
  'html-png': { label: 'Rendering PNG', route: '/app/html-renderer/png', icon: 'code' },
  'html-jpg': { label: 'Rendering JPG', route: '/app/html-renderer/jpg', icon: 'image' },
  'html-mp4': { label: 'Rendering MP4', route: '/app/html-renderer/mp4', icon: 'film_frame' },
  'html-eps': { label: 'Tracing EPS', route: '/app/html-renderer/eps', icon: 'file-eps' },
  'html-svg': { label: 'Tracing SVG', route: '/app/html-renderer/svg', icon: 'file-svg' },
  'batch-render': { label: 'Rendering batch', route: '/app/html-renderer/batch', icon: 'layers' },
  'motion-video': { label: 'Rendering motion', route: '/app/motion-video', icon: 'motion' },
  'image-to-video': { label: 'Animating still', route: '/app/image-to-video', icon: 'play' },
  backgrounds: { label: 'Rendering background', route: '/app/backgrounds', icon: 'background' },
  metadata: { label: 'Writing metadata', route: '/app/metadata', icon: 'tag' },
  'image-to-vector': { label: 'Tracing image', route: '/app/image-to-vector', icon: 'trace' },
  'vector-studio': { label: 'Importing vector', route: '/app/vector-studio', icon: 'pen' },
  'vector-generator': { label: 'Generating vector', route: '/app/vector-generator', icon: 'vector-file' },
  'mockup-generator': { label: 'Photographing mockup', route: '/app/mockup-generator', icon: 'image' },
};

export function isJobTool(key: string): key is ToolId {
  return key in JOB_META;
}

export function runningJobs(): RunningJob[] {
  const tasks = useJobs.getState().tasks;
  return (Object.keys(JOB_META) as ToolId[])
    .filter((key) => tasks[key]?.busy)
    .map((key) => {
      const meta = JOB_META[key] as { label: string; route: string; icon: RunningJob['icon'] };
      return {
        key,
        label: meta.label,
        route: meta.route,
        icon: meta.icon,
        progress: Math.max(0, Math.min(100, Math.round(tasks[key]?.progress ?? 0))),
      };
    });
}
