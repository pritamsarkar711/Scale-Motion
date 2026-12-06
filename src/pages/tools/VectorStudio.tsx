import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  CardHead,
  Field,
  IconButton,
  IconSelect,
  Notice,
  PageHead,
  Range,
  Select,
  Switch,
  TextInput,
} from '../../components/ui';
import { Icon, type IconName } from '../../components/Icons';
import { useTask } from '../../components/toolkit';
import { importSvg, importVectorFile } from '../../engine/vectorImport';
import { parseColour, toEps, toPdf, toSvg, type VectorDoc, type VectorShape } from '../../engine/vector';
import { pathBounds, placeLibraryPath, rotatePath, scalePath, separateShapeElements, translatePath, type Bounds } from '../../engine/vectorGeometry';
import { makeVectorPreview } from '../../engine/vectorPreview';
import {
  AUTOSAVE_KEY,
  parseStudioDoc,
  quarantine,
  recoveryText,
  serialiseStudioDoc,
} from '../../engine/studioStore';
import { slugName } from '../../engine/image';
import { saveBlob } from '../../lib/platform';
import { scrollBehavior } from '../../lib/motion';
import { toast } from '../../state/ui';
import { deleteFile, getFileDoc, listFiles, saveFile, type VectorFileEntry } from '../../lib/vectorStore';
import { countElements, ELEMENT_CATEGORIES, pageElements, type ElementCategory, type VectorElement } from '../../data/vectorElements';

type Format = 'svg' | 'eps' | 'ai';
type DockTab = 'add' | 'layers' | 'design';
type Handle = 'nw' | 'ne' | 'sw' | 'se';

const FORMATS: { value: Format; label: string; icon: IconName }[] = [
  { value: 'svg', label: 'SVG', icon: 'file-svg' },
  { value: 'eps', label: 'EPS', icon: 'file-eps' },
  { value: 'ai', label: 'AI', icon: 'file-ai' },
];

const CATEGORY_ICONS: Record<ElementCategory | 'All', IconName> = {
  All: 'grid',
  Basic: 'square',
  Symbols: 'circle-dot',
  Arrows: 'arrow-right',
  Nature: 'flower',
  Badges: 'diamond',
  Frames: 'frame',
};
type DragState =
  | {
      mode: 'move';
      index: number;
      pointerId: number;
      start: { x: number; y: number };
      startSvg: { x: number; y: number };
      originalDoc: VectorDoc;
      originalD: string;
      pushed?: boolean;
      preview?: { point: { x: number; y: number }; shiftKey: boolean };
    }
  | {
      mode: 'resize';
      index: number;
      pointerId: number;
      handle: Handle;
      start: { x: number; y: number };
      startSvg: { x: number; y: number };
      originalDoc: VectorDoc;
      originalD: string;
      bounds: Bounds;
      pushed?: boolean;
      preview?: { point: { x: number; y: number }; shiftKey: boolean };
    };

const ACCENTS = ['#1f6b52', '#d9773f', '#355c9a', '#c94c5b', '#d9ad3f', '#74508f', '#2c8c99', '#111312'];
const CANVAS_PRESETS: { label: string; width: number; height: number; icon: IconName }[] = [
  { label: 'Square', width: 1600, height: 1600, icon: 'square' },
  { label: 'Portrait', width: 1200, height: 1600, icon: 'portrait' },
  { label: 'Landscape', width: 1600, height: 1200, icon: 'landscape' },
  { label: 'Story', width: 1080, height: 1920, icon: 'story' },
  { label: 'A4', width: 2480, height: 3508, icon: 'file-text' },
  { label: '4K', width: 3840, height: 2160, icon: 'monitor' },
];

function paletteOf(shapes: VectorShape[]): string[] {
  const seen = new Map<string, number>();
  for (const shape of shapes) {
    for (const colour of [shape.fill, shape.stroke]) {
      if (!colour || !/^#[0-9a-f]{3,8}$/i.test(colour)) continue;
      seen.set(colour.toLowerCase(), (seen.get(colour.toLowerCase()) ?? 0) + 1);
    }
  }
  return [...seen.entries()].sort((a, b) => b[1] - a[1]).map(([colour]) => colour);
}

/** What the studio opened with, and anything the person should know about it. */
interface StudioBoot {
  doc: VectorDoc;
  notice: string | null;
  /** True when an unreadable session was preserved on disk instead of dropped. */
  rescuable: boolean;
}

/**
 * Colour text is typed one character at a time, so an incomplete value stays in
 * the box and the document keeps the last colour that parsed. Without that, a
 * half-written "#12" would be exported as paint nobody asked for.
 */
function ColourText({ value, label, placeholder, onCommit }: { value: string; label: string; placeholder?: string; onCommit: (colour: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value;
  return (
    <TextInput
      value={shown}
      aria-label={label}
      placeholder={placeholder}
      aria-invalid={draft !== null && !parseColour(draft) ? 'true' : undefined}
      onChange={(event) => {
        const next = event.target.value;
        setDraft(next);
        if (!next.trim() || next.trim().toLowerCase() === 'none') onCommit('');
        else {
          const parsed = parseColour(next);
          if (parsed) onCommit(parsed.hex);
        }
      }}
      onBlur={() => setDraft(null)}
    />
  );
}

/** Skipped layers are worth a sentence; silently vanishing ones are not. */
function droppedNotice(count: number): string | null {
  if (!count) return null;
  return `${count} layer${count === 1 ? '' : 's'} in the saved session could not be read and ${count === 1 ? 'was' : 'were'} skipped.`;
}

function bootStudio(): StudioBoot {
  const sample: VectorDoc = { ...makeVectorPreview(1600, 41), title: 'Scalmo sample artwork' };
  // An incoming hand-off that cannot be read means the artwork someone just
  // generated is not on the canvas. Saying nothing reads as a lost button press.
  let handoff: string | null = null;
  if (typeof sessionStorage !== 'undefined') {
    const staged = sessionStorage.getItem('scalmo:vector-doc');
    // The hand-off is consumed only once it is understood. It used to be deleted
    // before parsing, so an unreadable document was destroyed on the way in.
    if (staged) {
      const read = parseStudioDoc(staged);
      if (read.status === 'ok') {
        sessionStorage.removeItem('scalmo:vector-doc');
        sessionStorage.removeItem('scalmo:vector');
        return { doc: { ...read.doc, title: read.doc.title || 'Untitled design' }, notice: droppedNotice(read.droppedShapes), rescuable: false };
      }
      handoff = 'The artwork sent here could not be opened, so it was not loaded.';
    }
    const svg = sessionStorage.getItem('scalmo:vector');
    if (svg) {
      try {
        const imported = importSvg(svg);
        sessionStorage.removeItem('scalmo:vector');
        return { doc: { ...imported, title: imported.title || 'Imported artwork' }, notice: handoff, rescuable: false };
      } catch {
        /* fall through to the saved studio document */
      }
    }
  }
  if (typeof localStorage === 'undefined') return { doc: sample, notice: handoff, rescuable: false };
  const read = parseStudioDoc(localStorage.getItem(AUTOSAVE_KEY));
  if (read.status === 'ok') {
    return {
      doc: { ...read.doc, title: read.doc.title || 'Untitled design' },
      notice: [handoff, droppedNotice(read.droppedShapes)].filter(Boolean).join(' ') || null,
      rescuable: false,
    };
  }
  if (read.status === 'empty') return { doc: sample, notice: handoff, rescuable: false };
  // Unreadable: the copy is moved aside rather than replaced, because the next
  // autosave would otherwise overwrite the only version of that session.
  const { moved } = quarantine(localStorage);
  return {
    doc: sample,
    notice: moved
      ? 'The last studio session could not be opened, so a fresh canvas started. The unreadable copy was kept.'
      : 'The last studio session could not be opened, and storage refused to keep a copy of it.',
    rescuable: moved,
  };
}

function blankDoc(): VectorDoc {
  return {
    width: 1600,
    height: 1600,
    background: '#f5f1e7',
    shapes: [],
    title: 'Untitled design',
  };
}

/**
 * A row that nobody has scrolled to is not worth measuring or painting.
 *
 * Both thumb types below parse path data per row, so a 900-layer trace spent its
 * entire open cost — and thousands of SVG nodes — on thumbnails off-screen. The
 * dock clips, so the viewport root already accounts for the scroll position.
 */
function useReveal<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || shown) return;
    if (typeof IntersectionObserver === 'undefined') {
      setShown(true);
      return;
    }
    const observer = new IntersectionObserver(
      (rows) => {
        if (rows.some((row) => row.isIntersecting)) {
          observer.disconnect();
          setShown(true);
        }
      },
      { rootMargin: '160px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [shown]);
  return { ref, shown };
}

/** Reads its own artwork only when it scrolls near the viewport. */
const FileThumb = memo(function FileThumb({ entry }: { entry: VectorFileEntry }) {
  const { ref, shown } = useReveal<HTMLSpanElement>();
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    if (!shown || svg !== null) return;
    let cancelled = false;
    void getFileDoc(entry.id).then((doc) => {
      if (!cancelled && doc) setSvg(toSvg(doc));
    });
    return () => {
      cancelled = true;
    };
  }, [shown, entry.id, svg]);
  return <span ref={ref} className="studio-mini" {...(svg ? { dangerouslySetInnerHTML: { __html: svg } } : {})} />;
});

const LayerThumb = memo(function LayerThumb({ entry }: { entry: VectorShape }) {
  const { ref, shown } = useReveal<HTMLSpanElement>();
  const viewBox = useMemo(() => {
    if (!shown) return '0 0 1 1';
    const box = pathBounds(entry.d);
    const pad = Math.max(1, Math.max(box.width, box.height) * 0.08);
    return `${box.x - pad} ${box.y - pad} ${Math.max(1, box.width + pad * 2)} ${Math.max(1, box.height + pad * 2)}`;
  }, [entry.d, shown]);
  return (
    <span ref={ref} className="studio-layer-thumb">
      {shown && (
        <svg viewBox={viewBox} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
          <path d={entry.d} fill={entry.fill ?? 'none'} stroke={entry.stroke ?? 'none'} strokeWidth={entry.strokeWidth ?? 0} fillRule={entry.fillRule ?? 'nonzero'} />
        </svg>
      )}
    </span>
  );
});

const ArtworkShape = memo(function ArtworkShape({
  entry,
  index,
  onStart,
}: {
  entry: VectorShape;
  index: number;
  onStart: (event: React.PointerEvent, index: number) => void;
}) {
  if (entry.hidden) return null;
  const painted = Boolean(entry.fill && entry.fill !== 'none');
  return (
    <path
      data-shape-index={index}
      d={entry.d}
      fill={entry.fill ?? 'none'}
      fillRule={entry.fillRule ?? 'nonzero'}
      stroke={entry.stroke ?? 'none'}
      strokeWidth={entry.strokeWidth ?? 0}
      opacity={entry.opacity ?? 1}
      pointerEvents={painted ? 'visiblePainted' : 'stroke'}
      style={{ cursor: entry.locked ? 'default' : 'move' }}
      onPointerDown={(event) => onStart(event, index)}
    />
  );
});


export default function VectorStudioPage() {
  const [boot, setBoot] = useState<StudioBoot>(bootStudio);
  const [doc, setDocState] = useState<VectorDoc>(boot.doc);
  const docRef = useRef(doc);
  const dirtyRef = useRef(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [format, setFormat] = useState<Format>('svg');
  const [showBackground, setShowBackground] = useState(true);
  const [tab, setTab] = useState<'elements' | 'files'>('elements');
  const [category, setCategory] = useState<ElementCategory | 'All'>('All');
  const [elementSearch, setElementSearch] = useState('');
  const [zoom, setZoom] = useState(1);
  const [panMode, setPanMode] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const panDrag = useRef<{ x: number; y: number; left: number; top: number; pointerId: number } | null>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const measure = () => setStageSize({ width: node.clientWidth, height: node.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const [files, setFiles] = useState<VectorFileEntry[]>([]);
  const [dockTab, setDockTab] = useState<DockTab>('add');
  const [layerFilter, setLayerFilter] = useState('');
  const [dragLayer, setDragLayer] = useState<number | null>(null);
  const [widthDraft, setWidthDraft] = useState(String(doc.width));
  const [heightDraft, setHeightDraft] = useState(String(doc.height));
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const undoRef = useRef<VectorDoc[]>([]);
  const redoRef = useRef<VectorDoc[]>([]);
  const dragRef = useRef<DragState | null>(null);
  const draggingRef = useRef(false);
  const frameRef = useRef(0);
  const pendingDragRef = useRef<{ point: { x: number; y: number }; shiftKey: boolean } | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const clipboardRef = useRef<VectorShape | null>(null);
  const task = useTask('vector-studio');

  // Recolour only when the shape list is replaced; rebuilding a joined key of
  // every fill on each render was measurable on multi-hundred-layer traces.
  const palette = useMemo(() => paletteOf(doc.shapes), [doc.shapes]);
  const shape = selected !== null ? doc.shapes[selected] ?? null : null;
  const boundsKey = shape?.d;
  const bounds = useMemo(() => (boundsKey ? pathBounds(boundsKey) : null), [boundsKey]);
  // Splitting a complex layer is the single heaviest inspector calculation.
  // Run it when the browser is idle, after the drag commit has painted, so
  // dropping a shape never stalls the frame that follows the pointer.
  const [separateParts, setSeparateParts] = useState<ReturnType<typeof separateShapeElements> | null>(null);
  useEffect(() => {
    const geometry = shape;
    if (!geometry) {
      setSeparateParts(null);
      return;
    }
    let cancelled = false;
    setSeparateParts(null);
    const compute = () => {
      if (cancelled) return;
      setSeparateParts(separateShapeElements(geometry, doc.width, doc.height, {
        minAreaRatio: 0,
        maxPerLayer: 32,
        foldSmall: true,
      }));
    };
    const idle = (window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number }).requestIdleCallback;
    const handle = idle ? idle(compute, { timeout: 900 }) : window.setTimeout(compute, 90);
    const cancel = (window as Window & { cancelIdleCallback?: (handle: number) => void }).cancelIdleCallback;
    return () => {
      cancelled = true;
      if (cancel) cancel(handle);
      else window.clearTimeout(handle);
    };
  }, [shape?.d, shape?.fillRule, doc.width, doc.height]);
  const elementCount = separateParts?.length ?? 0;
  // A details layer used to be exempt because it held the specks of the whole
  // page; breaking it apart then produced hundreds of unusable layers. Details
  // now belong to one element each, so each one is splittable on demand.
  const canSeparate = elementCount > 1;
  const unit = Math.min(doc.width, doc.height);
  const handleSize = Math.max(7, Math.min(20, unit * 0.009));

  const setDoc = useCallback((next: VectorDoc) => {
    docRef.current = next;
    dirtyRef.current = true;
    setDocState(next);
  }, []);

  const flags = useCallback(() => {
    setCanUndo(undoRef.current.length > 0);
    setCanRedo(redoRef.current.length > 0);
  }, []);

  const recordUndo = useCallback((snapshot: VectorDoc) => {
    undoRef.current.push(snapshot);
    if (undoRef.current.length > 60) undoRef.current.shift();
    redoRef.current = [];
  }, []);

  const pushUndo = useCallback((snapshot: VectorDoc) => {
    recordUndo(snapshot);
    flags();
  }, [flags, recordUndo]);

  const update = useCallback(
    (producer: (current: VectorDoc) => VectorDoc, record = true) => {
      const current = docRef.current;
      const next = producer(current);
      if (next === current) return;
      if (record) pushUndo(current);
      setDoc(next);
    },
    [pushUndo, setDoc],
  );

  const undo = useCallback(() => {
    const previous = undoRef.current.pop();
    if (!previous) return;
    redoRef.current.push(docRef.current);
    setDoc(previous);
    // Stay on the layer being edited while it still exists: dropping the selection
    // hides the design panel right after the keystroke the user pressed undo for.
    setSelected((value) => (value !== null && value < previous.shapes.length ? value : null));
    flags();
  }, [flags, setDoc]);

  const redo = useCallback(() => {
    const next = redoRef.current.pop();
    if (!next) return;
    undoRef.current.push(docRef.current);
    setDoc(next);
    setSelected((value) => (value !== null && value < next.shapes.length ? value : null));
    flags();
  }, [flags, setDoc]);

  const refreshFiles = useCallback(async () => {
    try {
      setFiles(await listFiles());
    } catch {
      setFiles([]);
    }
  }, []);

  useEffect(() => {
    void refreshFiles();
  }, [refreshFiles]);

  useEffect(() => {
    setWidthDraft(String(doc.width));
    setHeightDraft(String(doc.height));
  }, [doc.width, doc.height]);

  const persistDoc = useCallback(() => {
    try {
      localStorage.setItem(AUTOSAVE_KEY, serialiseStudioDoc(docRef.current));
      dirtyRef.current = false;
    } catch {
      /* private mode or quota: the editor still works without autosave */
    }
  }, []);

  useEffect(() => {
    // The debounce below can be up to 1.6s from the last edit, which is exactly
    // how long a closed window has to lose the work. Flush on the events a
    // real close actually fires; `pagehide` also covers bfcache navigation.
    const flush = () => {
      if (dirtyRef.current) persistDoc();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
      flush();
    };
  }, [persistDoc]);

  const schedulePersist = useCallback(() => {
    const run = () => {
      if (!draggingRef.current) persistDoc();
    };
    const idle = (window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
    }).requestIdleCallback;
    if (idle) idle(run, { timeout: 1_200 });
    else window.setTimeout(run, 180);
  }, [persistDoc]);

  useEffect(() => {
    // Autosave is deliberately quiet during a drag: serialising a large
    // document on every pointer frame is what made the studio stutter.
    if (draggingRef.current) return;
    const timer = window.setTimeout(schedulePersist, 450);
    return () => window.clearTimeout(timer);
  }, [doc, schedulePersist]);

  // The kept copy is JSON a person can open in any text editor, which is the
  // honest limit of what can be offered for a payload this build cannot read.
  const downloadRecovery = async () => {
    const raw = typeof localStorage === 'undefined' ? null : recoveryText(localStorage);
    if (!raw) {
      toast.error('That copy is no longer in storage.');
      setBoot((value) => ({ ...value, notice: null, rescuable: false }));
      return;
    }
    try {
      const saved = await saveBlob(new Blob([raw], { type: 'application/json' }), 'scalmo-studio-unreadable-session.json', [
        { name: 'JSON', extensions: ['json'] },
      ]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? 'scalmo-studio-unreadable-session.json'}`);
    } catch {
      toast.error('The copy could not be saved.');
    }
  };

  const patchShape = (index: number, patch: Partial<VectorShape>) => {
    update((current) => ({
      ...current,
      shapes: current.shapes.map((entry, entryIndex) => (entryIndex === index ? { ...entry, ...patch } : entry)),
    }));
  };

  const newDesign = () => {
    update(() => blankDoc());
    setSelected(null);
    setZoom(1);
    setDockTab('add');
  };

  const loadSample = () => {
    update(() => ({ ...makeVectorPreview(1600, 41), title: 'Scalmo sample artwork' }));
    setSelected(null);
    setZoom(1);
  };

  const resizeCanvas = (width: number, height: number, scaleArtwork = false) => {
    const nextWidth = Math.max(16, Math.round(width));
    const nextHeight = Math.max(16, Math.round(height));
    const current = docRef.current;
    if (nextWidth === current.width && nextHeight === current.height) return;
    update((state) => {
      const scale = Math.min(nextWidth / state.width, nextHeight / state.height);
      const offsetX = (nextWidth - state.width * scale) / 2;
      const offsetY = (nextHeight - state.height * scale) / 2;
      return {
        ...state,
        width: nextWidth,
        height: nextHeight,
        shapes: scaleArtwork
          ? state.shapes.map((entry) => ({
              ...entry,
              d: translatePath(scalePath(entry.d, scale, scale, 0, 0), offsetX, offsetY),
            }))
          : state.shapes,
      };
    });
  };

  const commitCanvasSize = () => {
    const width = Number(widthDraft);
    const height = Number(heightDraft);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 16 || height < 16) {
      setWidthDraft(String(docRef.current.width));
      setHeightDraft(String(docRef.current.height));
      return;
    }
    resizeCanvas(width, height, false);
  };

  const alignSelected = (kind: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom') => {
    if (selected === null || !shape) return;
    const box = pathBounds(shape.d);
    let dx = 0;
    let dy = 0;
    if (kind === 'left') dx = -box.x;
    if (kind === 'center') dx = (doc.width - box.width) / 2 - box.x;
    if (kind === 'right') dx = doc.width - box.width - box.x;
    if (kind === 'top') dy = -box.y;
    if (kind === 'middle') dy = (doc.height - box.height) / 2 - box.y;
    if (kind === 'bottom') dy = doc.height - box.height - box.y;
    patchShape(selected, { d: translatePath(shape.d, dx, dy) });
  };

  const flipSelected = (axis: 'x' | 'y') => {
    if (selected === null || !shape) return;
    const box = pathBounds(shape.d);
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    patchShape(selected, { d: scalePath(shape.d, axis === 'x' ? -1 : 1, axis === 'y' ? -1 : 1, cx, cy) });
  };

  const rotateSelected = () => {
    if (selected === null || !shape) return;
    const box = pathBounds(shape.d);
    patchShape(selected, { d: rotatePath(shape.d, Math.PI / 2, box.x + box.width / 2, box.y + box.height / 2) });
  };

  const reorderLayer = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0) return;
    update((current) => {
      const shapes = [...current.shapes];
      if (from >= shapes.length || to >= shapes.length) return current;
      const [item] = shapes.splice(from, 1);
      shapes.splice(to, 0, item);
      return { ...current, shapes };
    });
    setSelected(to);
  };

  const openAddPanel = () => {
    setDockTab('add');
    window.requestAnimationFrame(() => document.querySelector('.studio-library')?.scrollIntoView({ behavior: scrollBehavior(), block: 'nearest' }));
  };

  const addElement = (element: VectorElement) => {
    const current = docRef.current;
    const size = Math.min(current.width, current.height) * 0.3;
    const fill = ACCENTS[current.shapes.length % ACCENTS.length];
    const next: VectorShape = {
      d: placeLibraryPath(element.d, current.width / 2, current.height / 2, size),
      fill,
      name: element.name,
      fillRule: element.fillRule,
    };
    update((state) => ({ ...state, shapes: [...state.shapes, next] }));
    setSelected(current.shapes.length);
    toast.ok(`${element.name} added to the canvas`);
    if (window.matchMedia('(max-width: 800px)').matches) {
      window.requestAnimationFrame(() =>
        document.querySelector('.studio-stage')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      );
    }
  };

  const insertShape = (next: VectorShape) => {
    update((current) => ({ ...current, shapes: [...current.shapes, next] }));
    setSelected(docRef.current.shapes.length - 1);
  };

  const duplicate = () => {
    if (selected === null || !shape) return;
    const copy: VectorShape = {
      ...shape,
      name: `${shape.name ?? `Shape ${selected + 1}`} copy`,
      d: translatePath(shape.d, unit * 0.025, unit * 0.025),
    };
    insertShape(copy);
  };

  const copySelected = () => {
    if (selected === null || !shape) return;
    clipboardRef.current = { ...shape };
    toast.info('Layer copied');
  };

  const pasteShape = () => {
    const copied = clipboardRef.current;
    if (!copied) return;
    const copy: VectorShape = {
      ...copied,
      name: `${copied.name ?? 'Shape'} copy`,
      d: translatePath(copied.d, unit * 0.03, unit * 0.03),
    };
    insertShape(copy);
    toast.ok('Layer pasted');
  };

  const removeSelected = () => {
    if (selected === null) return;
    update((current) => ({ ...current, shapes: current.shapes.filter((_, index) => index !== selected) }));
    setSelected(null);
    toast.info('Layer deleted');
  };

  const separateSelected = () => {
    if (selected === null || !shape || !canSeparate) return;
    const current = docRef.current;
    // Name the parts from the layer's current name at the moment of the click.
    const parts = separateShapeElements(shape, current.width, current.height, {
      minAreaRatio: 0,
      maxPerLayer: 32,
      foldSmall: true,
      nameParts: true,
    });
    if (parts.length < 2) {
      toast.info('This layer is already a single element');
      return;
    }
    update((state) => ({
      ...state,
      shapes: state.shapes.flatMap((entry, index) => (index === selected ? parts : [entry])),
    }));
    setSelected(selected);
    toast.ok(`${parts.length} elements separated`);
  };

  const moveLayer = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= docRef.current.shapes.length) return;
    update((current) => {
      const shapes = [...current.shapes];
      [shapes[index], shapes[target]] = [shapes[target], shapes[index]];
      return { ...current, shapes };
    });
    setSelected(target);
  };

  const toFront = () => {
    if (selected === null) return;
    update((current) => {
      const shapes = [...current.shapes];
      const [item] = shapes.splice(selected, 1);
      shapes.push(item);
      return { ...current, shapes };
    });
    setSelected(docRef.current.shapes.length - 1);
  };

  const toBack = () => {
    if (selected === null) return;
    update((current) => {
      const shapes = [...current.shapes];
      const [item] = shapes.splice(selected, 1);
      shapes.unshift(item);
      return { ...current, shapes };
    });
    setSelected(0);
  };

  const nudge = (dx: number, dy: number) => {
    if (selected === null || !shape) return;
    patchShape(selected, { d: translatePath(shape.d, dx, dy) });
  };

  const toggleHidden = (index: number) => {
    update((current) => ({
      ...current,
      shapes: current.shapes.map((entry, entryIndex) => (entryIndex === index ? { ...entry, hidden: !entry.hidden } : entry)),
    }));
  };

  const toggleLocked = (index: number) => {
    update((current) => ({
      ...current,
      shapes: current.shapes.map((entry, entryIndex) => (entryIndex === index ? { ...entry, locked: !entry.locked } : entry)),
    }));
  };

  const load = (file: File) => {
    void task.run(async (report) => {
      report(12, 'Reading file', file.name);
      const imported = await importVectorFile(file);
      report(84, 'Preparing paths', `${imported.shapes.length} shapes`);
      update(() => imported);
      setSelected(null);
      report(100, 'Imported');
      toast.ok(`${file.name} imported`);
      try {
        await saveFile(file.name, imported);
        await refreshFiles();
      } catch {
        /* the open document still works without a library copy */
      }
    });
  };

  const saveToLibrary = async () => {
    const current = docRef.current;
    try {
      const saved = await saveFile(current.title?.trim() || 'Untitled design', current);
      update((state) => ({ ...state, title: saved.name }));
      await refreshFiles();
      toast.ok(`Saved “${saved.name}” to your files`);
    } catch {
      toast.error('This design could not be saved to the local library.');
    }
  };

  const removeFile = async (entry: VectorFileEntry) => {
    try {
      await deleteFile(entry.id);
      await refreshFiles();
      toast.ok('File deleted');
    } catch {
      toast.error('That file could not be deleted.');
    }
  };

  const openFile = (entry: VectorFileEntry) => {
    // The list no longer carries the artwork, so opening a design reads it now.
    // A row whose payload went missing must say so instead of opening a blank canvas.
    void (async () => {
      try {
        const loaded = await getFileDoc(entry.id);
        if (!loaded) {
          toast.error(`"${entry.name}" has no artwork left to open.`);
          return;
        }
        update(() => loaded);
        setSelected(null);
        toast.ok(`Opened ${entry.name}`);
      } catch {
        toast.error('That file could not be opened.');
      }
    })();
  };

  const save = async () => {
    const current = docRef.current;
    try {
      const name = slugName(current.title || 'vector-studio', 'studio', format);
      const exported: VectorDoc = showBackground ? current : { ...current, background: undefined };
      const blob =
        format === 'svg'
          ? new Blob([toSvg(exported)], { type: 'image/svg+xml' })
          : format === 'eps'
            ? new Blob([toEps(exported)], { type: 'application/postscript' })
            : new Blob([toPdf(exported) as BlobPart], { type: 'application/pdf' });
      const saved = await saveBlob(blob, name, [{ name: format === 'ai' ? 'AI (Illustrator)' : format.toUpperCase(), extensions: [format] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The file could not be saved.');
    }
  };

  const clientToSvg = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: clientX, y: clientY };
    const matrix = svg.getScreenCTM();
    if (!matrix) return { x: clientX, y: clientY };
    const point = svg.createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    const mapped = point.matrixTransform(matrix.inverse());
    return { x: mapped.x, y: mapped.y };
  }, []);

  const toSvgPoint = useCallback(
    (event: React.PointerEvent<SVGSVGElement>) => clientToSvg(event.clientX, event.clientY),
    [clientToSvg],
  );

  const dragGeometry = useCallback((drag: DragState, point: { x: number; y: number }, shiftKey: boolean) => {
    if (drag.mode === 'move') {
      const dx = point.x - drag.startSvg.x;
      const dy = point.y - drag.startSvg.y;
      return {
        d: translatePath(drag.originalD, dx, dy),
        transform: `translate(${dx} ${dy})`,
      };
    }
    const b = drag.bounds;
    const anchorX = drag.handle.includes('e') ? b.x : b.x + b.width;
    const anchorY = drag.handle.includes('s') ? b.y : b.y + b.height;
    const originalX = drag.handle.includes('e') ? b.x + b.width : b.x;
    const originalY = drag.handle.includes('s') ? b.y + b.height : b.y;
    let sx = Math.abs(originalX - anchorX) < 0.001 ? 1 : (point.x - anchorX) / (originalX - anchorX);
    let sy = Math.abs(originalY - anchorY) < 0.001 ? 1 : (point.y - anchorY) / (originalY - anchorY);
    sx = Math.min(12, Math.max(0.05, sx));
    sy = Math.min(12, Math.max(0.05, sy));
    if (shiftKey) {
      const uniform = Math.max(sx, sy);
      sx = uniform;
      sy = uniform;
    }
    return {
      d: scalePath(drag.originalD, sx, sy, anchorX, anchorY),
      transform: `translate(${anchorX} ${anchorY}) scale(${sx} ${sy}) translate(${-anchorX} ${-anchorY})`,
    };
  }, []);

  const previewDrag = useCallback((point: { x: number; y: number }, shiftKey: boolean) => {
    const drag = dragRef.current;
    if (!drag) return;
    drag.preview = { point, shiftKey };
    if (!drag.pushed) {
      // Record the snapshot without toggling React state mid-drag.
      recordUndo(drag.originalDoc);
      drag.pushed = true;
    }
    // Move the live SVG node, not the document. React only sees one committed
    // edit when the pointer lifts, so a drag never re-renders every layer.
    const geometry = dragGeometry(drag, point, shiftKey);
    const svg = svgRef.current;
    svg?.querySelector<SVGPathElement>(`[data-shape-index="${drag.index}"]`)?.setAttribute('transform', geometry.transform);
    svg?.querySelector<SVGGElement>('.studio-selection')?.setAttribute('transform', geometry.transform);
  }, [dragGeometry, recordUndo]);

  const clearDragPreview = useCallback(() => {
    const svg = svgRef.current;
    svg?.querySelectorAll<SVGPathElement>('[data-shape-index][transform]').forEach((node) => node.removeAttribute('transform'));
    svg?.querySelector<SVGGElement>('.studio-selection')?.removeAttribute('transform');
  }, []);

  const flushDragFrame = useCallback(() => {
    if (frameRef.current) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
    }
    const pending = pendingDragRef.current;
    pendingDragRef.current = null;
    if (pending && dragRef.current) previewDrag(pending.point, pending.shiftKey);
  }, [previewDrag]);

  const startMove = useCallback((event: React.PointerEvent, index: number) => {
    if (panMode) return;
    const entry = docRef.current.shapes[index];
    if (!entry || entry.hidden || entry.locked) return;
    event.stopPropagation();
    event.preventDefault();
    setSelected(index);
    draggingRef.current = true;
    const point = clientToSvg(event.clientX, event.clientY);
    dragRef.current = {
      mode: 'move',
      index,
      pointerId: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      startSvg: point,
      originalDoc: docRef.current,
      originalD: entry.d,
    };
    svgRef.current?.setPointerCapture(event.pointerId);
  }, [clientToSvg, panMode]);

  const startResize = (event: React.PointerEvent, index: number, handle: Handle) => {
    const entry = docRef.current.shapes[index];
    if (!entry || entry.hidden || entry.locked) return;
    event.stopPropagation();
    event.preventDefault();
    setSelected(index);
    draggingRef.current = true;
    const point = clientToSvg(event.clientX, event.clientY);
    dragRef.current = {
      mode: 'resize',
      index,
      pointerId: event.pointerId,
      handle,
      start: { x: event.clientX, y: event.clientY },
      startSvg: point,
      originalDoc: docRef.current,
      originalD: entry.d,
      bounds: pathBounds(entry.d),
    };
    svgRef.current?.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!dragRef.current) return;
    pendingDragRef.current = { point: toSvgPoint(event), shiftKey: event.shiftKey };
    // A pointer can fire faster than the display; one geometry update per
    // frame keeps large documents responsive without changing the result.
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      const pending = pendingDragRef.current;
      pendingDragRef.current = null;
      if (pending && dragRef.current) previewDrag(pending.point, pending.shiftKey);
    });
  };

  const endDrag = (event: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    flushDragFrame();
    clearDragPreview();
    if (drag.pushed && drag.preview) {
      const geometry = dragGeometry(drag, drag.preview.point, drag.preview.shiftKey);
      setDoc({
        ...drag.originalDoc,
        shapes: drag.originalDoc.shapes.map((entry, index) =>
          index === drag.index ? { ...entry, d: geometry.d } : entry,
        ),
      });
    }
    dragRef.current = null;
    draggingRef.current = false;
    if (svgRef.current?.hasPointerCapture(event.pointerId)) svgRef.current.releasePointerCapture(event.pointerId);
    flags();
    schedulePersist();
  };

  const shortcutRef = useRef<(event: KeyboardEvent) => void>(() => {});
  shortcutRef.current = (event) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
      return;
    }
    if (event.key === 'Escape') {
      setSelected(null);
      return;
    }
    if (selected === null) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      removeSelected();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'd') {
      event.preventDefault();
      duplicate();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c') {
      event.preventDefault();
      copySelected();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'v') {
      event.preventDefault();
      pasteShape();
      return;
    }
    // A fixed 1 unit is invisible on a 3000-unit sheet and enormous on a 380-unit
    // one, so the key step travels with the artwork like the nudge pad does.
    const step = Math.max(1, unit * (event.shiftKey ? 0.012 : 0.002));
    if (event.key === 'ArrowLeft') { event.preventDefault(); nudge(-step, 0); }
    if (event.key === 'ArrowRight') { event.preventDefault(); nudge(step, 0); }
    if (event.key === 'ArrowUp') { event.preventDefault(); nudge(0, -step); }
    if (event.key === 'ArrowDown') { event.preventDefault(); nudge(0, step); }
  };

  // Register once; the ref always points at the current handlers, so a
  // document edit no longer tears down and re-adds the global listener.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => shortcutRef.current(event);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const layerRows = useMemo(() => {
    const query = layerFilter.trim().toLowerCase();
    return doc.shapes
      .map((entry, index) => ({ entry, index }))
      .reverse()
      .filter(({ entry, index }) => !query || (entry.name || `Shape ${index + 1}`).toLowerCase().includes(query));
  }, [doc.shapes, layerFilter]);

  // The library is addressable rather than loaded: only the tiles near the
  // scroll position are built, so tens of thousands of shapes cost the same as
  // the twenty-odd a person can see.
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [elementScroll, setElementScroll] = useState(0);
  const [gridMetrics, setGridMetrics] = useState({ columns: 3, rowHeight: 58, height: 410 });
  const elementTotal = useMemo(() => countElements({ category, search: elementSearch }), [category, elementSearch]);

  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const measure = () => {
      const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length || 3;
      const tile = grid.querySelector<HTMLElement>('.studio-element');
      const gap = Number.parseFloat(getComputedStyle(grid).rowGap) || 6;
      const height = grid.clientHeight || 410;
      const rowHeight = (tile?.offsetHeight || 52) + gap;
      setGridMetrics((current) =>
        current.columns === columns && current.rowHeight === rowHeight && current.height === height ? current : { columns, rowHeight, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [elementTotal, category, elementSearch]);

  useEffect(() => {
    if (gridRef.current) gridRef.current.scrollTop = 0;
    setElementScroll(0);
  }, [category, elementSearch]);

  const tileWindow = useMemo(() => {
    const perRow = Math.max(1, gridMetrics.columns);
    const rowHeight = Math.max(24, gridMetrics.rowHeight);
    const totalRows = Math.ceil(elementTotal / perRow);
    const visibleRows = Math.min(Math.max(4, Math.ceil(gridMetrics.height / rowHeight) + 2), Math.max(1, totalRows));
    const firstRow = Math.min(Math.max(0, Math.floor(elementScroll / rowHeight)), Math.max(0, totalRows - visibleRows));
    const page = pageElements({ category, search: elementSearch, offset: firstRow * perRow, limit: visibleRows * perRow });
    const usedRows = Math.ceil(page.items.length / perRow);
    return {
      items: page.items,
      top: firstRow * rowHeight,
      bottom: Math.max(0, (totalRows - firstRow - usedRows) * rowHeight),
    };
  }, [category, elementSearch, elementTotal, elementScroll, gridMetrics]);

  const handles: Handle[] = ['nw', 'ne', 'sw', 'se'];

  const onStageWheel = (event: React.WheelEvent) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    setZoom((value) => Math.min(6, Math.max(0.25, Math.round((value - event.deltaY * 0.0015) * 100) / 100)));
  };

  const startPan = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!panMode && event.button !== 1) return;
    const stage = stageRef.current;
    if (!stage) return;
    event.preventDefault();
    panDrag.current = {
      x: event.clientX,
      y: event.clientY,
      left: stage.scrollLeft,
      top: stage.scrollTop,
      pointerId: event.pointerId,
    };
    stage.setPointerCapture(event.pointerId);
  };

  const movePan = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = panDrag.current;
    const stage = stageRef.current;
    if (!drag || !stage) return;
    stage.scrollLeft = drag.left - (event.clientX - drag.x);
    stage.scrollTop = drag.top - (event.clientY - drag.y);
  };

  const endPan = () => {
    panDrag.current = null;
  };

  return (
    <div className="fade-in studio-page">
      <PageHead
        icon="pen"
        title="Vector Studio"
        actions={
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept=".svg,.eps,.ps,.ai,.pdf"
              className="sr-only"
              aria-label="Import vector file"
              onChange={(event) => {
                const next = event.target.files?.[0];
                if (next) load(next);
                event.target.value = '';
              }}
            />
            <IconButton size="sm" variant="quiet" icon="x" label="Clear canvas" title="Clear the canvas (undoable)" onClick={newDesign} />
            <IconButton size="sm" variant="quiet" icon="upload" label="Import vector file" title="Import SVG, EPS, AI or PDF" onClick={() => fileInputRef.current?.click()} />
          </>
        }
      />

      <Card flush className="studio-stage">
        <div className="studio-toolbar">
          <div className="studio-toolgroup">
            <Button size="sm" variant="quiet" icon="arrow-left" aria-label="Undo" title="Undo (Ctrl/⌘ Z)" disabled={!canUndo} onClick={undo} />
            <Button size="sm" variant="quiet" icon="arrow-right" aria-label="Redo" title="Redo (Ctrl/⌘ Shift Z)" disabled={!canRedo} onClick={redo} />
            <span className="studio-toolbar-rule" />
            <IconButton size="sm" variant="quiet" icon="copy" label="Duplicate layer" disabled={!shape} onClick={duplicate} />
            <IconButton size="sm" variant="quiet" icon="ungroup" label="Separate elements" disabled={!canSeparate} onClick={separateSelected} />
            <IconButton size="sm" variant="quiet" icon="trash" label="Delete layer" disabled={!shape} onClick={removeSelected} />
          </div>
          <span className="spacer" />
          <div className="studio-toolgroup">
            <Button size="sm" variant={panMode ? 'primary' : 'quiet'} icon="hand" aria-label="Pan canvas" title="Pan: drag the canvas" onClick={() => setPanMode((value) => !value)} />
            <Button size="sm" variant="quiet" icon="minus" aria-label="Zoom out" disabled={zoom <= 0.25} onClick={() => setZoom((value) => Math.max(0.25, Math.round((value - 0.15) * 100) / 100))} />
            <span className="studio-zoom-value" aria-live="polite">{Math.round(zoom * 100)}%</span>
            <Button size="sm" variant="quiet" icon="plus" aria-label="Zoom in" disabled={zoom >= 6} onClick={() => setZoom((value) => Math.min(6, Math.round((value + 0.15) * 100) / 100))} />
            <IconButton size="sm" variant="quiet" icon="expand" label="Fit canvas" onClick={() => { setZoom(1); if (stageRef.current) { stageRef.current.scrollLeft = 0; stageRef.current.scrollTop = 0; } }} />
          </div>
          <span className="studio-toolbar-rule" />
          <div className="studio-toolgroup studio-export">
            <IconButton size="sm" variant="quiet" icon="folder" label="Save to my files" onClick={() => void saveToLibrary()} />
            <IconSelect
              value={format}
              onChange={(next) => setFormat(next as Format)}
              options={FORMATS}
              ariaLabel="Save as format"
              style={{ minWidth: 96 }}
            />
            <IconButton size="sm" variant="primary" icon="download" label={`Save as ${format.toUpperCase()}`} onClick={() => void save()} />
          </div>
        </div>

        {boot.notice && (
          <Notice
            role="status"
            action={
              <>
                {boot.rescuable && (
                  <Button size="sm" variant="quiet" icon="download" onClick={() => void downloadRecovery()}>
                    Download the copy
                  </Button>
                )}
                <IconButton size="sm" variant="quiet" icon="x" label="Dismiss" onClick={() => setBoot((value) => ({ ...value, notice: null }))} />
              </>
            }
          >
            {boot.notice}
          </Notice>
        )}

        <div
          ref={stageRef}
          className={`studio-canvas-stage${panMode ? ' is-pan' : ''}`}
          onWheel={onStageWheel}
          onPointerDown={startPan}
          onPointerMove={movePan}
          onPointerUp={endPan}
          onPointerCancel={endPan}
          tabIndex={0}
          aria-label="Canvas stage. Hold Ctrl or Command and scroll to zoom. Turn on Pan to drag the canvas."
        >
          <div
            className="studio-artboard"
            style={(() => {
              const pad = 32;
              const availableW = Math.max(80, stageSize.width - pad);
              const availableH = Math.max(80, stageSize.height - pad);
              const fit = Math.min(availableW / doc.width, availableH / doc.height);
              return {
                width: `${Math.max(40, doc.width * fit * zoom)}px`,
                height: `${Math.max(40, doc.height * fit * zoom)}px`,
                maxWidth: 'none',
                flex: '0 0 auto',
              };
            })()}
          >
            <svg
              ref={svgRef}
              viewBox={`0 0 ${doc.width} ${doc.height}`}
              preserveAspectRatio="xMidYMid meet"
              role="img"
              aria-label={doc.title || 'Vector artwork'}
              style={{ width: '100%', height: '100%', display: 'block' }}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <rect x={0} y={0} width={doc.width} height={doc.height} fill={showBackground && doc.background ? doc.background : 'transparent'} onPointerDown={() => setSelected(null)} />
              {doc.shapes.map((entry, index) => (
                <ArtworkShape key={`shape-${index}`} entry={entry} index={index} onStart={startMove} />
              ))}
              {selected !== null && shape && bounds && !shape.hidden && (
                <g className="studio-selection">
                  <rect
                    className="studio-selection-outline"
                    x={bounds.x - handleSize}
                    y={bounds.y - handleSize}
                    width={bounds.width + handleSize * 2}
                    height={bounds.height + handleSize * 2}
                  />
                  {handles.map((handle) => {
                    const x = handle.includes('e') ? bounds.x + bounds.width : bounds.x;
                    const y = handle.includes('s') ? bounds.y + bounds.height : bounds.y;
                    return (
                      <rect
                        key={handle}
                        className={`studio-handle handle-${handle}`}
                        x={x - handleSize / 2}
                        y={y - handleSize / 2}
                        width={handleSize}
                        height={handleSize}
                        rx={handleSize * 0.18}
                        onPointerDown={(event) => startResize(event, selected, handle)}
                      />
                    );
                  })}
                </g>
              )}
            </svg>
          </div>
          {!doc.shapes.length && (
            <div className="studio-canvas-empty">
              <Button size="sm" variant="primary" icon="plus" onClick={openAddPanel}>Add a shape</Button>
            </div>
          )}
          {selected !== null && shape && (
            <div className="studio-floatbar" role="toolbar" aria-label="Selected layer actions">
              <span className="studio-floatbar-name truncate">{shape.name || `Shape ${selected + 1}`}</span>
              <span className="studio-toolbar-rule" />
              <Button size="sm" variant="quiet" icon="copy" aria-label="Duplicate layer" title="Duplicate (Ctrl/⌘ D)" onClick={duplicate} />
              <Button size="sm" variant="quiet" icon="flip-h" aria-label="Flip horizontally" title="Flip horizontally" onClick={() => flipSelected('x')} />
              <Button size="sm" variant="quiet" icon="flip-v" aria-label="Flip vertically" title="Flip vertically" onClick={() => flipSelected('y')} />
              <Button size="sm" variant="quiet" icon="rotate" aria-label="Rotate 90 degrees" title="Rotate 90°" onClick={rotateSelected} />
              <Button size="sm" variant="quiet" icon="circle-dot" aria-label="Center layer" title="Center on canvas" onClick={() => alignSelected('center')} />
              <Button size="sm" variant="quiet" icon="ungroup" aria-label="Separate elements" title="Separate elements" disabled={!canSeparate} onClick={separateSelected} />
              <Button size="sm" variant="quiet" icon="trash" aria-label="Delete layer" title="Delete" onClick={removeSelected} />
            </div>
          )}
        </div>
      </Card>

      <div className="studio-dock-tabs" role="tablist" aria-label="Studio panels">
        <button type="button" role="tab" aria-label="Add elements" title="Add elements" aria-selected={dockTab === 'add'} className={`studio-dock-tab${dockTab === 'add' ? ' is-on' : ''}`} onClick={() => setDockTab('add')}>
          <Icon name="grid" size={16} /><span>Add</span>
        </button>
        <button type="button" role="tab" aria-label="Layers" title="Layers" aria-selected={dockTab === 'layers'} className={`studio-dock-tab${dockTab === 'layers' ? ' is-on' : ''}`} onClick={() => setDockTab('layers')}>
          <Icon name="layers" size={16} /><span>Layers</span>
        </button>
        <button type="button" role="tab" aria-label="Layer design" title="Layer design" aria-selected={dockTab === 'design'} className={`studio-dock-tab${dockTab === 'design' ? ' is-on' : ''}`} onClick={() => setDockTab('design')}>
          <Icon name="sliders" size={16} /><span>Design</span>
        </button>
      </div>

      <div className="studio-dock" data-panel={dockTab}>
        <Card flush className="studio-library">
          <div className="studio-tabs" role="tablist" aria-label="Studio library">
            <button type="button" role="tab" aria-label="Elements" title="Elements" aria-selected={tab === 'elements'} className={`studio-tab${tab === 'elements' ? ' is-on' : ''}`} onClick={() => setTab('elements')}>
              <Icon name="grid" size={15} />Elements
            </button>
            <button type="button" role="tab" aria-label="My files" title="My files" aria-selected={tab === 'files'} className={`studio-tab${tab === 'files' ? ' is-on' : ''}`} onClick={() => setTab('files')}>
              <Icon name="folder" size={15} />My files
            </button>
          </div>

          {tab === 'elements' ? (
            <div className="studio-library-body">
              <div className="studio-search-row">
                <TextInput
                  value={elementSearch}
                  onChange={(event) => setElementSearch(event.target.value)}
                  placeholder="Search shapes"
                  aria-label="Search elements"
                  icon="search"
                />
              </div>
              <Field label="Category" icon="grid">
                <IconSelect
                  value={category}
                  onChange={(value) => setCategory(value as ElementCategory | 'All')}
                  options={(['All', ...ELEMENT_CATEGORIES] as const).map((entry) => ({
                    value: entry,
                    label: entry,
                    icon: CATEGORY_ICONS[entry],
                  }))}
                  ariaLabel="Shape category"
                />
              </Field>
              <div
                className="studio-element-grid"
                ref={gridRef}
                onScroll={(event) => setElementScroll(event.currentTarget.scrollTop)}
              >
                {tileWindow.top > 0 && <div className="studio-element-pad" style={{ height: tileWindow.top }} aria-hidden="true" />}
                {tileWindow.items.map((element) => (
                  <button key={element.id} type="button" className="studio-element" title={`Add ${element.name}`} aria-label={`Add ${element.name}`} onClick={() => addElement(element)}>
                    <svg viewBox="0 0 100 100" aria-hidden="true">
                      <path d={element.d} fill="currentColor" fillRule={element.fillRule ?? 'nonzero'} />
                    </svg>
                  </button>
                ))}
                {tileWindow.bottom > 0 && <div className="studio-element-pad" style={{ height: tileWindow.bottom }} aria-hidden="true" />}
                {!elementTotal && <span className="studio-empty-note">No match</span>}
              </div>
            </div>
          ) : (
            <div className="studio-library-body">
              <div className="studio-files">
                {files.map((entry) => (
                  <div key={entry.id} className="studio-file-row">
                    <button type="button" className="studio-file-open" onClick={() => openFile(entry)}>
                      <FileThumb entry={entry} />
                      <span className="col grow" style={{ gap: 0 }}>
                        <span className="row-title truncate">{entry.name}</span>
                        <span className="row-sub">{entry.layers} layers · {new Date(entry.updatedAt).toLocaleDateString()}</span>
                      </span>
                    </button>
                    <Button size="sm" variant="quiet" icon="trash" aria-label={`Delete ${entry.name}`} onClick={() => void removeFile(entry)} />
                  </div>
                ))}
                {!files.length && (
                  <Button size="sm" variant="quiet" icon="upload" block onClick={() => fileInputRef.current?.click()}>
                    Import a vector file
                  </Button>
                )}
              </div>
            </div>
          )}
        </Card>

        <Card flush className="studio-layers-card">
          <CardHead title="Layers" icon="layers" />
          {doc.shapes.length > 8 && (
            <div className="studio-layer-search">
              <TextInput value={layerFilter} onChange={(event) => setLayerFilter(event.target.value)} placeholder="Find layer" aria-label="Find layer" icon="search" />
            </div>
          )}
          <div className="studio-layers-body">
            <div className="studio-layers">
              {layerRows.map(({ entry, index }) => (
                <div
                  key={`layer-${index}`}
                  className={`studio-layer${selected === index ? ' is-active' : ''}${dragLayer === index ? ' is-dragging' : ''}`}
                  draggable
                  onDragStart={(event) => {
                    setDragLayer(index);
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', String(index));
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    const from = Number(event.dataTransfer.getData('text/plain'));
                    reorderLayer(Number.isInteger(from) ? from : dragLayer ?? index, index);
                    setDragLayer(null);
                  }}
                  onDragEnd={() => setDragLayer(null)}
                  onClick={() => setSelected(index)}
                >
                  <button
                    type="button"
                    className="studio-layer-icon"
                    aria-label={entry.hidden ? 'Show layer' : 'Hide layer'}
                    title={entry.hidden ? 'Show layer' : 'Hide layer'}
                    onClick={(event) => { event.stopPropagation(); toggleHidden(index); }}
                  >
                    <Icon name={entry.hidden ? 'eye-off' : 'eye'} size={13} />
                  </button>
                  <LayerThumb entry={entry} />
                  <button type="button" className="studio-layer-name truncate" onClick={(event) => { event.stopPropagation(); setSelected(index); }}>
                    {entry.name || `Shape ${index + 1}`}
                  </button>
                  <button
                    type="button"
                    className="studio-layer-icon"
                    aria-label={entry.locked ? 'Unlock layer' : 'Lock layer'}
                    title={entry.locked ? 'Unlock layer' : 'Lock layer'}
                    onClick={(event) => { event.stopPropagation(); toggleLocked(index); }}
                  >
                    <Icon name={entry.locked ? 'lock' : 'unlock'} size={12} />
                  </button>
                </div>
              ))}
              {!doc.shapes.length && (
                <Button size="sm" variant="quiet" icon="plus" block onClick={openAddPanel}>Add a shape</Button>
              )}
              {doc.shapes.length > 0 && !layerRows.length && <span className="studio-empty-note">No layer matches</span>}
            </div>
          </div>
        </Card>

        <Card flush className="studio-inspector">
          <CardHead
            title={shape ? 'Layer' : 'Canvas'}
            icon={shape ? 'sliders' : 'frame'}
            actions={shape && elementCount > 1 ? <Badge tone="plain" icon="layers-2">{elementCount}</Badge> : undefined}
          />
          <div className="studio-inspector-body">
            {shape && selected !== null ? (
              <>
                <Field label="Layer name" icon="name">
                  <TextInput value={shape.name ?? `Shape ${selected + 1}`} onChange={(event) => patchShape(selected, { name: event.target.value })} aria-label="Layer name" />
                </Field>
                <div className="col" style={{ gap: 10 }}>
                  <Field label="Fill" icon="palette">
                    <div className="studio-colour-field">
                      <input
                        type="color"
                        value={shape.fill && shape.fill.startsWith('#') ? shape.fill.slice(0, 7) : '#111111'}
                        onChange={(event) => patchShape(selected, { fill: event.target.value })}
                        aria-label="Fill colour"
                      />
                      <ColourText value={shape.fill ?? ''} label="Fill value" onCommit={(colour) => patchShape(selected, { fill: colour || 'none' })} />
                    </div>
                  </Field>
                  <Field label="Stroke" icon="pen">
                    <div className="studio-colour-field">
                      <input
                        type="color"
                        value={shape.stroke && shape.stroke.startsWith('#') ? shape.stroke.slice(0, 7) : '#111111'}
                        onChange={(event) => patchShape(selected, { stroke: event.target.value })}
                        aria-label="Stroke colour"
                      />
                      <ColourText value={shape.stroke ?? ''} label="Stroke value" onCommit={(colour) => patchShape(selected, { stroke: colour || 'none' })} />
                    </div>
                  </Field>
                </div>
                <Range label="Stroke width" icon="width" value={shape.strokeWidth ?? 0} min={0} max={Math.max(8, Math.round(unit * 0.02))} step={0.5} onChange={(value) => patchShape(selected, { strokeWidth: value })} />
                <Range label="Opacity" icon="droplets" value={Math.round((shape.opacity ?? 1) * 100)} min={0} max={100} step={1} onChange={(value) => patchShape(selected, { opacity: value / 100 })} format={(value) => `${value}%`} />
                <Field label="Fill rule" icon="contrast">
                  <Select
                    value={shape.fillRule ?? 'nonzero'}
                    onChange={(value) => patchShape(selected, { fillRule: value as 'nonzero' | 'evenodd' })}
                    options={[{ value: 'nonzero', label: 'Solid shape' }, { value: 'evenodd', label: 'Cut-out holes' }]}
                  />
                </Field>

                <div className="studio-group" role="group" aria-label="Align">
                  <span className="studio-group-label" title="Align"><Icon name="align-center" size={14} />Align</span>
                  <div className="studio-icon-row">
                    <Button size="sm" variant="quiet" icon="align-left" aria-label="Align left" title="Align left" onClick={() => alignSelected('left')} />
                    <Button size="sm" variant="quiet" icon="align-center" aria-label="Center horizontally" title="Center horizontally" onClick={() => alignSelected('center')} />
                    <Button size="sm" variant="quiet" icon="align-right" aria-label="Align right" title="Align right" onClick={() => alignSelected('right')} />
                    <Button size="sm" variant="quiet" icon="align-top" aria-label="Align top" title="Align top" onClick={() => alignSelected('top')} />
                    <Button size="sm" variant="quiet" icon="align-middle" aria-label="Center vertically" title="Center vertically" onClick={() => alignSelected('middle')} />
                    <Button size="sm" variant="quiet" icon="align-bottom" aria-label="Align bottom" title="Align bottom" onClick={() => alignSelected('bottom')} />
                  </div>
                </div>

                <div className="studio-group" role="group" aria-label="Transform">
                  <span className="studio-group-label" title="Transform"><Icon name="rotate" size={14} />Transform</span>
                  <div className="studio-icon-row">
                    <Button size="sm" variant="quiet" icon="flip-h" aria-label="Flip horizontally" title="Flip horizontally" onClick={() => flipSelected('x')} />
                    <Button size="sm" variant="quiet" icon="flip-v" aria-label="Flip vertically" title="Flip vertically" onClick={() => flipSelected('y')} />
                    <Button size="sm" variant="quiet" icon="rotate" aria-label="Rotate 90 degrees" title="Rotate 90°" onClick={rotateSelected} />
                  </div>
                </div>

                {bounds && (
                  <div className="studio-position">
                    <span>X {Math.round(bounds.x)}</span>
                    <span>Y {Math.round(bounds.y)}</span>
                    <span>W {Math.round(bounds.width)}</span>
                    <span>H {Math.round(bounds.height)}</span>
                  </div>
                )}
                <div className="studio-nudge" aria-label="Move selected layer">
                  <span />
                  <Button size="sm" variant="quiet" icon="arrow-up" aria-label="Move up" onClick={() => nudge(0, -Math.max(2, unit * 0.01))} />
                  <span />
                  <Button size="sm" variant="quiet" icon="chevron-left" aria-label="Move left" onClick={() => nudge(-Math.max(2, unit * 0.01), 0)} />
                  <Button size="sm" variant="quiet" icon="circle-dot" aria-label="Center layer" title="Center on canvas" onClick={() => {
                    const box = pathBounds(shape.d);
                    patchShape(selected, { d: translatePath(shape.d, doc.width / 2 - (box.x + box.width / 2), doc.height / 2 - (box.y + box.height / 2)) });
                  }} />
                  <Button size="sm" variant="quiet" icon="chevron-right" aria-label="Move right" onClick={() => nudge(Math.max(2, unit * 0.01), 0)} />
                  <span />
                  <Button size="sm" variant="quiet" icon="arrow-down" aria-label="Move down" onClick={() => nudge(0, Math.max(2, unit * 0.01))} />
                  <span />
                </div>
                <span className="studio-group-label"><Icon name="layers" size={14} />Order</span>
                <div className="studio-button-row" role="group" aria-label="Layer order">
                  <IconButton size="sm" variant="quiet" icon="bring-forward" label="Bring forward" onClick={() => moveLayer(selected, 1)} />
                  <IconButton size="sm" variant="quiet" icon="send-backward" label="Send backward" onClick={() => moveLayer(selected, -1)} />
                  <IconButton size="sm" variant="quiet" icon="bring-front" label="Bring to front" onClick={toFront} />
                  <IconButton size="sm" variant="quiet" icon="send-back" label="Send to back" onClick={toBack} />
                </div>
                <span className="studio-group-label"><Icon name="sliders" size={14} />Actions</span>
                <div className="studio-button-row" role="group" aria-label="Layer actions">
                  <IconButton size="sm" variant="quiet" icon="copy" label="Duplicate layer" onClick={duplicate} />
                  <IconButton size="sm" variant="quiet" icon="ungroup" label="Separate elements" onClick={separateSelected} disabled={!canSeparate} />
                  <IconButton size="sm" variant="quiet" icon="trash" label="Delete layer" onClick={removeSelected} />
                </div>
                {palette.length > 0 && (
                  <div className="studio-group" role="group" aria-label="Artwork colours">
                    <span className="studio-group-label" title="Artwork colours"><Icon name="palette" size={14} />Artwork colours</span>
                    <div className="studio-palette-row">
                      {palette.map((colour) => (
                        <button
                          key={colour}
                          type="button"
                          className={`studio-swatch-dot${shape.fill === colour ? ' is-on' : ''}`}
                          style={{ background: colour }}
                          title={`Fill with ${colour}`}
                          aria-label={`Fill with ${colour}`}
                          onClick={() => patchShape(selected, { fill: colour })}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <>
                <Field label="Name" icon="name">
                  <TextInput value={doc.title ?? ''} onChange={(event) => update((current) => ({ ...current, title: event.target.value }))} aria-label="Document title" />
                </Field>
                <div className="studio-group" role="group" aria-label="Canvas size">
                  <span className="studio-group-label" title="Canvas size"><Icon name="crop" size={14} />Canvas size</span>
                  <div className="studio-preset-grid">
                    {CANVAS_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        className={`studio-preset${doc.width === preset.width && doc.height === preset.height ? ' is-on' : ''}`}
                        title={`${preset.label} · ${preset.width} × ${preset.height}`}
                        aria-label={`${preset.label} canvas, ${preset.width} by ${preset.height}`}
                        aria-pressed={doc.width === preset.width && doc.height === preset.height}
                        onClick={() => resizeCanvas(preset.width, preset.height, true)}
                      >
                        <Icon name={preset.icon} size={19} />
                        <span className="sr-only">{preset.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="studio-dimension-row">
                  <label className="studio-dimension" title="Canvas width">
                    <Icon name="width" size={14} />
                    <span className="sr-only">Canvas width</span>
                    <input
                      className="input"
                      inputMode="numeric"
                      value={widthDraft}
                      onChange={(event) => setWidthDraft(event.target.value)}
                      onBlur={commitCanvasSize}
                      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                      aria-label="Canvas width"
                    />
                  </label>
                  <span className="studio-dimension-times" aria-hidden="true">×</span>
                  <label className="studio-dimension" title="Canvas height">
                    <Icon name="height" size={14} />
                    <span className="sr-only">Canvas height</span>
                    <input
                      className="input"
                      inputMode="numeric"
                      value={heightDraft}
                      onChange={(event) => setHeightDraft(event.target.value)}
                      onBlur={commitCanvasSize}
                      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                      aria-label="Canvas height"
                    />
                  </label>
                  <span className="studio-dimension-unit">px</span>
                </div>
                <div className="studio-group" role="group" aria-label="Background">
                  <span className="studio-group-label" title="Background"><Icon name="palette" size={14} />Background</span>
                  <div className="studio-colour-field">
                    <input
                      type="color"
                      value={(doc.background || '#f4f1ea').slice(0, 7)}
                      onChange={(event) => update((current) => ({ ...current, background: event.target.value }))}
                      aria-label="Background colour"
                      title="Background colour"
                    />
                    <ColourText value={doc.background ?? ''} placeholder="Transparent" label="Background colour value" onCommit={(colour) => update((current) => ({ ...current, background: colour || undefined }))} />
                  </div>
                </div>
                <Switch checked={showBackground} onChange={setShowBackground} label="Include in export" icon="download" />
                <div className="studio-button-row studio-button-row-end">
                  <IconButton size="sm" variant="quiet" icon="refresh" label="Load sample artwork" onClick={loadSample} />
                </div>
              </>
            )}
          </div>
        </Card>
      </div>

      {(task.state.busy || task.state.error) && (
        <Card flush className="studio-task">
          <CardHead title={task.state.busy ? task.state.stage || 'Importing' : 'Import failed'} icon={task.state.busy ? 'upload' : 'circle-x'} />
          <div className="card-body col" style={{ gap: 8 }}>
            {task.state.busy ? <span className="small muted">{task.state.progress}% · {task.state.detail ?? 'Reading paths'}</span> : <span className="small danger">{task.state.error}</span>}
            {task.state.busy && <Button size="sm" variant="quiet" onClick={task.cancel}>Cancel</Button>}
          </div>
        </Card>
      )}
    </div>
  );
}
