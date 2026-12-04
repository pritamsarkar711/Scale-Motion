/**
 * Reading and writing the Vector Studio's autosave.
 *
 * The studio keeps the whole editable document in `localStorage`, and losing it
 * silently is the worst failure the tool can have: the artwork a person was
 * mid-edit on exists nowhere else. So the reader is strict about what it accepts
 * (a payload whose shapes are junk used to pass a width/height/array check and
 * then crash the layer list), it never destroys what it could not read, and the
 * payload carries a version so a later schema can be migrated instead of
 * discarded.
 */
import type { VectorDoc, VectorShape } from './vector';

/** Shape of the stored envelope. Bumped only when older builds could not read it. */
export const STUDIO_VERSION = 1;

/** The live autosave slot, and the slot an unreadable payload is moved to. */
export const AUTOSAVE_KEY = 'scalmo:vector-studio:v1';
export const RECOVERY_KEY = 'scalmo:vector-studio:recovery';

/** Above this a canvas dimension is a corrupt number, not a real artwork. */
const MAX_DIMENSION = 20_000;

interface StudioEnvelope {
  version: number;
  savedAt: number;
  doc: VectorDoc;
}

export type StudioRead =
  | { status: 'empty' }
  | { status: 'ok'; doc: VectorDoc; savedAt: number; droppedShapes: number }
  | { status: 'corrupt'; reason: string };

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * A layer needs a path string. Everything else is optional and is dropped when
 * present-but-wrong rather than rejected, because an opacity typo should not
 * throw away a whole session.
 */
function readShape(value: unknown): VectorShape | null {
  if (!value || typeof value !== 'object') return null;
  const shape = value as Record<string, unknown>;
  if (typeof shape.d !== 'string' || !shape.d.trim()) return null;
  const out: VectorShape = { d: shape.d };
  for (const key of ['fill', 'stroke', 'name'] as const) {
    if (typeof shape[key] === 'string') out[key] = shape[key];
  }
  if (shape.fillRule === 'nonzero' || shape.fillRule === 'evenodd') out.fillRule = shape.fillRule;
  for (const key of ['strokeWidth', 'opacity'] as const) {
    if (isFiniteNumber(shape[key])) out[key] = shape[key];
  }
  for (const key of ['hidden', 'locked', 'noKeyline'] as const) {
    if (typeof shape[key] === 'boolean') out[key] = shape[key];
  }
  return out;
}

/**
 * Salvage rather than reject: the canvas dimensions are required, a bad shape is
 * counted and skipped. `droppedShapes` lets the editor say what happened instead
 * of opening a quieter document.
 */
export function readStudioDoc(value: unknown): { doc: VectorDoc; droppedShapes: number } | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Record<string, unknown>;
  if (!isFiniteNumber(candidate.width) || !isFiniteNumber(candidate.height)) return null;
  if (candidate.width <= 0 || candidate.height <= 0) return null;
  if (candidate.width > MAX_DIMENSION || candidate.height > MAX_DIMENSION) return null;
  if (!Array.isArray(candidate.shapes)) return null;
  const shapes: VectorShape[] = [];
  let droppedShapes = 0;
  for (const entry of candidate.shapes) {
    const shape = readShape(entry);
    if (shape) shapes.push(shape);
    else droppedShapes++;
  }
  const doc: VectorDoc = {
    width: candidate.width,
    height: candidate.height,
    shapes,
    title: typeof candidate.title === 'string' ? candidate.title : undefined,
  };
  if (typeof candidate.background === 'string') doc.background = candidate.background;
  if (candidate.metadata && typeof candidate.metadata === 'object') {
    doc.metadata = candidate.metadata as Record<string, string>;
  }
  if (isFiniteNumber(candidate.version)) doc.version = candidate.version;
  return { doc, droppedShapes };
}

/** Wraps a document for storage. The envelope, not the doc, carries `savedAt`. */
export function serialiseStudioDoc(doc: VectorDoc, savedAt = Date.now()): string {
  const envelope: StudioEnvelope = { version: STUDIO_VERSION, savedAt, doc: { ...doc, version: doc.version ?? STUDIO_VERSION } };
  return JSON.stringify(envelope);
}

/**
 * Accepts the versioned envelope and the bare document that older builds wrote,
 * so an upgrade never strands a session. Anything else is reported, never
 * overwritten by this function.
 */
export function parseStudioDoc(raw: string | null): StudioRead {
  if (!raw) return { status: 'empty' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { status: 'corrupt', reason: 'The stored text is not valid JSON.' };
  }
  if (!parsed || typeof parsed !== 'object') return { status: 'corrupt', reason: 'The stored text is not a document.' };
  const record = parsed as Record<string, unknown>;
  const isEnvelope = isFiniteNumber(record.version) && isFiniteNumber(record.savedAt) && !!record.doc && typeof record.doc === 'object';
  const body = isEnvelope ? (record.doc as unknown) : parsed;
  const saved = readStudioDoc(body);
  if (!saved) return { status: 'corrupt', reason: 'The stored document has no readable canvas size or layer list.' };
  if (isEnvelope && Number(record.version) > STUDIO_VERSION) {
    return { status: 'corrupt', reason: `That session was saved by a newer version of Scalmo (v${String(record.version)}).` };
  }
  return {
    status: 'ok',
    savedAt: isEnvelope ? Number(record.savedAt) : 0,
    doc: { ...saved.doc, version: STUDIO_VERSION },
    droppedShapes: saved.droppedShapes,
  };
}

/**
 * An unreadable payload is moved aside, not deleted. Storage can fail (quota,
 * private mode), so the caller is told whether the copy actually landed.
 */
export function quarantine(store: { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }): { moved: boolean } {
  const raw = store.getItem(AUTOSAVE_KEY);
  if (raw === null) return { moved: false };
  try {
    store.setItem(RECOVERY_KEY, JSON.stringify({ movedAt: Date.now(), raw }));
    store.removeItem(AUTOSAVE_KEY);
    return { moved: true };
  } catch {
    return { moved: false };
  }
}

/** The text a person can rescue by hand from a quarantined session. */
export function recoveryText(store: { getItem(key: string): string | null }): string | null {
  const held = store.getItem(RECOVERY_KEY);
  if (!held) return null;
  try {
    const parsed = JSON.parse(held) as { raw?: unknown };
    return typeof parsed.raw === 'string' ? parsed.raw : held;
  } catch {
    return held;
  }
}
