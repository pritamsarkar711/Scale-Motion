import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  CardHead,
  Dropzone,
  Field,
  PageHead,
  Range,
  Select,
  Switch,
  TextInput,
} from '../../components/ui';
import { Icon } from '../../components/Icons';
import { useTask } from '../../components/toolkit';
import { importSvg, importVectorFile } from '../../engine/vectorImport';
import { toEps, toPdf, toSvg, type VectorDoc, type VectorShape } from '../../engine/vector';
import { pathBounds, placeLibraryPath, scalePath, translatePath, type Bounds } from '../../engine/vectorGeometry';
import { makeVectorPreview } from '../../engine/vectorPreview';
import { slugName } from '../../engine/image';
import { saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';
import { deleteFile, listFiles, saveFile, type VectorFileEntry } from '../../lib/vectorStore';
import { ELEMENT_CATEGORIES, VECTOR_ELEMENTS, type ElementCategory, type VectorElement } from '../../data/vectorElements';

type Format = 'svg' | 'eps' | 'ai';
type Handle = 'nw' | 'ne' | 'sw' | 'se';
type DragState =
  | {
      mode: 'move';
      index: number;
      pointerId: number;
      start: { x: number; y: number };
      originalDoc: VectorDoc;
      originalD: string;
    }
  | {
      mode: 'resize';
      index: number;
      pointerId: number;
      handle: Handle;
      start: { x: number; y: number };
      originalDoc: VectorDoc;
      originalD: string;
      bounds: Bounds;
    };

const ACCENTS = ['#1f6b52', '#d9773f', '#355c9a', '#c94c5b', '#d9ad3f', '#74508f', '#2c8c99', '#111312'];

function paletteOf(doc: VectorDoc): string[] {
  const seen = new Map<string, number>();
  for (const shape of doc.shapes) {
    for (const colour of [shape.fill, shape.stroke]) {
      if (!colour || !/^#[0-9a-f]{3,8}$/i.test(colour)) continue;
      seen.set(colour.toLowerCase(), (seen.get(colour.toLowerCase()) ?? 0) + 1);
    }
  }
  return [...seen.entries()].sort((a, b) => b[1] - a[1]).map(([colour]) => colour);
}

function initialDoc(): VectorDoc {
  const saved = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('scalmo:vector') : null;
  if (saved) {
    try {
      sessionStorage.removeItem('scalmo:vector');
      const imported = importSvg(saved);
      return { ...imported, title: imported.title || 'Imported artwork' };
    } catch {
      /* fall through to the sample */
    }
  }
  return { ...makeVectorPreview(1600, 41), title: 'Scalmo sample artwork' };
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

function MiniArt({ doc }: { doc: VectorDoc }) {
  return <span className="studio-mini" dangerouslySetInnerHTML={{ __html: toSvg(doc) }} />;
}

export default function VectorStudioPage() {
  const [doc, setDocState] = useState<VectorDoc>(initialDoc);
  const docRef = useRef(doc);
  const [selected, setSelected] = useState<number | null>(null);
  const [format, setFormat] = useState<Format>('svg');
  const [showBackground, setShowBackground] = useState(true);
  const [tab, setTab] = useState<'elements' | 'files'>('elements');
  const [category, setCategory] = useState<ElementCategory>('Basic');
  const [elementSearch, setElementSearch] = useState('');
  const [zoom, setZoom] = useState(1);
  const [files, setFiles] = useState<VectorFileEntry[]>([]);
  const [fileName, setFileName] = useState('Scalmo sample artwork');
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const undoRef = useRef<VectorDoc[]>([]);
  const redoRef = useRef<VectorDoc[]>([]);
  const dragRef = useRef<DragState | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const task = useTask();

  const palette = useMemo(() => paletteOf(doc), [doc]);
  const layerBounds = useMemo(() => doc.shapes.map((entry) => pathBounds(entry.d)), [doc.shapes]);
  const shape = selected !== null ? doc.shapes[selected] ?? null : null;
  const bounds = shape ? pathBounds(shape.d) : null;
  const unit = Math.min(doc.width, doc.height);
  const handleSize = Math.max(7, Math.min(20, unit * 0.009));

  const setDoc = useCallback((next: VectorDoc) => {
    docRef.current = next;
    setDocState(next);
  }, []);

  const flags = useCallback(() => {
    setCanUndo(undoRef.current.length > 0);
    setCanRedo(redoRef.current.length > 0);
  }, []);

  const pushUndo = useCallback((snapshot: VectorDoc) => {
    undoRef.current.push(snapshot);
    if (undoRef.current.length > 60) undoRef.current.shift();
    redoRef.current = [];
    flags();
  }, [flags]);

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
    setSelected(null);
    flags();
  }, [flags, setDoc]);

  const redo = useCallback(() => {
    const next = redoRef.current.pop();
    if (!next) return;
    undoRef.current.push(docRef.current);
    setDoc(next);
    setSelected(null);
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

  const patchShape = (index: number, patch: Partial<VectorShape>) => {
    update((current) => ({
      ...current,
      shapes: current.shapes.map((entry, entryIndex) => (entryIndex === index ? { ...entry, ...patch } : entry)),
    }));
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

  const removeSelected = () => {
    if (selected === null) return;
    update((current) => ({ ...current, shapes: current.shapes.filter((_, index) => index !== selected) }));
    setSelected(null);
    toast.info('Layer deleted');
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
      setFileName(imported.title || file.name);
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
      const saved = await saveFile(fileName || current.title || 'Untitled design', current);
      setFileName(saved.name);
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
    update(() => entry.doc);
    setSelected(null);
    setFileName(entry.name);
    toast.ok(`Opened ${entry.name}`);
  };

  const save = async () => {
    const current = docRef.current;
    try {
      const name = slugName(fileName || current.title || 'vector-studio', 'studio', format);
      const blob =
        format === 'svg'
          ? new Blob([toSvg(current)], { type: 'image/svg+xml' })
          : format === 'eps'
            ? new Blob([toEps(current)], { type: 'application/postscript' })
            : new Blob([toPdf(current) as BlobPart], { type: 'application/pdf' });
      const saved = await saveBlob(blob, name, [{ name: format === 'ai' ? 'AI (Illustrator)' : format.toUpperCase(), extensions: [format] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The file could not be saved.');
    }
  };

  const toSvgPoint = (event: React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const matrix = svg.getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const mapped = point.matrixTransform(matrix.inverse());
    return { x: mapped.x, y: mapped.y };
  };

  const startMove = (event: React.PointerEvent, index: number) => {
    const entry = docRef.current.shapes[index];
    if (!entry || entry.hidden || entry.locked) return;
    event.stopPropagation();
    event.preventDefault();
    setSelected(index);
    pushUndo(docRef.current);
    dragRef.current = {
      mode: 'move',
      index,
      pointerId: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      originalDoc: docRef.current,
      originalD: entry.d,
    };
    svgRef.current?.setPointerCapture(event.pointerId);
  };

  const startResize = (event: React.PointerEvent, index: number, handle: Handle) => {
    const entry = docRef.current.shapes[index];
    if (!entry || entry.hidden || entry.locked) return;
    event.stopPropagation();
    event.preventDefault();
    setSelected(index);
    pushUndo(docRef.current);
    dragRef.current = {
      mode: 'resize',
      index,
      pointerId: event.pointerId,
      handle,
      start: { x: event.clientX, y: event.clientY },
      originalDoc: docRef.current,
      originalD: entry.d,
      bounds: pathBounds(entry.d),
    };
    svgRef.current?.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const point = toSvgPoint(event);
    const shapes = drag.originalDoc.shapes.map((entry, index) => {
      if (index !== drag.index) return entry;
      if (drag.mode === 'move') {
        const start = toSvgFromClient(drag.start);
        return { ...entry, d: translatePath(drag.originalD, point.x - start.x, point.y - start.y) };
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
      if (event.shiftKey) {
        const uniform = Math.max(sx, sy);
        sx = uniform;
        sy = uniform;
      }
      return { ...entry, d: scalePath(drag.originalD, sx, sy, anchorX, anchorY) };
    });
    const next = { ...drag.originalDoc, shapes };
    docRef.current = next;
    setDocState(next);
  };

  const toSvgFromClient = (client: { x: number; y: number }) => {
    const svg = svgRef.current;
    if (!svg) return client;
    const matrix = svg.getScreenCTM();
    if (!matrix) return client;
    // getScreenCTM maps user space → screen; invert it to convert a drag offset.
    const inverse = matrix.inverse();
    const point = svg.createSVGPoint();
    point.x = client.x;
    point.y = client.y;
    const mapped = point.matrixTransform(inverse);
    return { x: mapped.x, y: mapped.y };
  };

  const endDrag = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    if (svgRef.current?.hasPointerCapture(event.pointerId)) svgRef.current.releasePointerCapture(event.pointerId);
    flags();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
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
      const step = event.shiftKey ? 10 : 1;
      if (event.key === 'ArrowLeft') { event.preventDefault(); nudge(-step, 0); }
      if (event.key === 'ArrowRight') { event.preventDefault(); nudge(step, 0); }
      if (event.key === 'ArrowUp') { event.preventDefault(); nudge(0, -step); }
      if (event.key === 'ArrowDown') { event.preventDefault(); nudge(0, step); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const filteredElements = VECTOR_ELEMENTS.filter(
    (entry) =>
      entry.category === category &&
      (!elementSearch.trim() || entry.name.toLowerCase().includes(elementSearch.trim().toLowerCase())),
  );

  const handles: Handle[] = ['nw', 'ne', 'sw', 'se'];

  return (
    <div className="fade-in">
      <PageHead
        icon="pen"
        title="Vector Studio"
        sub="A simple visual editor: pick an element, drag it, resize it, recolour it. Everything stays editable."
        badge={<Badge tone="plain">{doc.shapes.length} layers</Badge>}
        actions={
          <>
            <Button
              size="sm"
              variant="quiet"
              icon="plus"
              onClick={() => {
                update(() => blankDoc());
                setSelected(null);
                setFileName('Untitled design');
              }}
            >
              New
            </Button>
            <Button size="sm" variant="quiet" icon="folder" onClick={() => void saveToLibrary()}>
              Save file
            </Button>
            <Select
              value={format}
              onChange={(value) => setFormat(value as Format)}
              ariaLabel="Download format"
              options={[
                { value: 'svg', label: 'SVG' },
                { value: 'eps', label: 'EPS' },
                { value: 'ai', label: 'AI' },
              ]}
            />
            <Button size="sm" variant="primary" icon="download" onClick={() => void save()}>
              Download {format.toUpperCase()}
            </Button>
          </>
        }
      />

      <div className="studio-workspace">
        <div className="studio-left stack">
          <Card flush>
            <div className="studio-tabs" role="tablist" aria-label="Studio library">
              <button type="button" role="tab" aria-selected={tab === 'elements'} className={`studio-tab${tab === 'elements' ? ' is-on' : ''}`} onClick={() => setTab('elements')}>
                <Icon name="grid" size={14} /> Elements
              </button>
              <button type="button" role="tab" aria-selected={tab === 'files'} className={`studio-tab${tab === 'files' ? ' is-on' : ''}`} onClick={() => setTab('files')}>
                <Icon name="folder" size={14} /> My files
              </button>
            </div>

            {tab === 'elements' ? (
              <div className="card-body col" style={{ gap: 10 }}>
                <TextInput
                  value={elementSearch}
                  onChange={(event) => setElementSearch(event.target.value)}
                  placeholder="Search shapes and symbols"
                  aria-label="Search elements"
                />
                <div className="row wrap" style={{ gap: 4 }}>
                  {ELEMENT_CATEGORIES.map((entry) => (
                    <button key={entry} type="button" className={`chip${category === entry ? ' is-on' : ''}`} onClick={() => setCategory(entry)}>
                      {entry}
                    </button>
                  ))}
                </div>
                <div className="studio-element-grid">
                  {filteredElements.map((element) => (
                    <button key={element.id} type="button" className="studio-element" title={`Add ${element.name}`} onClick={() => addElement(element)}>
                      <svg viewBox="0 0 100 100" aria-hidden="true">
                        <path d={element.d} fill="currentColor" fillRule={element.fillRule ?? 'nonzero'} />
                      </svg>
                      <span>{element.name}</span>
                    </button>
                  ))}
                </div>
                {!filteredElements.length && <span className="small muted">No element matches that search.</span>}
                <span className="tiny muted">Click any element to add it as a new layer. Elements are real vector paths.</span>
              </div>
            ) : (
              <div className="card-body col" style={{ gap: 10 }}>
                <Field label="Design name">
                  <TextInput value={fileName} onChange={(event) => setFileName(event.target.value)} aria-label="Design name" />
                </Field>
                <Button size="sm" variant="primary" icon="folder" onClick={() => void saveToLibrary()}>
                  Save current design
                </Button>
                <Dropzone
                  title="Drop SVG, EPS, AI or PDF"
                  hint="Opens in the editor and keeps its paths"
                  accept=".svg,.eps,.ps,.ai,.pdf"
                  icon="upload"
                  onFiles={(incoming) => incoming[0] && load(incoming[0])}
                  disabled={task.state.busy}
                />
                <div className="studio-files">
                  {files.map((entry) => (
                    <div key={entry.id} className="studio-file-row">
                      <button type="button" className="studio-file-open" onClick={() => openFile(entry)}>
                        <MiniArt doc={entry.doc} />
                        <span className="col grow" style={{ gap: 0 }}>
                          <span className="row-title truncate">{entry.name}</span>
                          <span className="row-sub">{entry.doc.shapes.length} layers · {new Date(entry.updatedAt).toLocaleDateString()}</span>
                        </span>
                      </button>
                      <Button size="sm" variant="quiet" icon="trash" aria-label={`Delete ${entry.name}`} onClick={() => void removeFile(entry)} />
                    </div>
                  ))}
                  {!files.length && <span className="tiny muted">Saved designs appear here. Files stay on this device.</span>}
                </div>
              </div>
            )}
          </Card>
        </div>

        <div className="studio-center stack">
          <Card flush>
            <div className="studio-toolbar">
              <div className="row" style={{ gap: 4 }}>
                <Button size="sm" variant="quiet" icon="arrow-left" aria-label="Undo" disabled={!canUndo} onClick={undo} />
                <Button size="sm" variant="quiet" icon="arrow-right" aria-label="Redo" disabled={!canRedo} onClick={redo} />
                <span className="studio-toolbar-rule" />
                <Button size="sm" variant="quiet" icon="copy" disabled={!shape} onClick={duplicate}>
                  Duplicate
                </Button>
                <Button size="sm" variant="quiet" icon="trash" disabled={!shape} onClick={removeSelected}>
                  Delete
                </Button>
              </div>
              <span className="spacer" />
              <div className="row" style={{ gap: 4 }}>
                <span className="tiny muted">Zoom</span>
                <Button size="sm" variant="quiet" onClick={() => setZoom((value) => Math.max(0.5, Math.round((value - 0.1) * 10) / 10))} aria-label="Zoom out">−</Button>
                <span className="tiny muted" style={{ width: 38, textAlign: 'center' }}>{Math.round(zoom * 100)}%</span>
                <Button size="sm" variant="quiet" onClick={() => setZoom((value) => Math.min(2, Math.round((value + 0.1) * 10) / 10))} aria-label="Zoom in">+</Button>
              </div>
            </div>
            <div className="studio-canvas studio-canvas-lg">
              <svg
                ref={svgRef}
                viewBox={`0 0 ${doc.width} ${doc.height}`}
                preserveAspectRatio="xMidYMid meet"
                role="img"
                aria-label={doc.title || 'Vector artwork'}
                style={{ width: `${zoom * 100}%`, maxHeight: zoom <= 1 ? '70vh' : 'none' }}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              >
                <rect x={0} y={0} width={doc.width} height={doc.height} fill={showBackground && doc.background ? doc.background : 'transparent'} onPointerDown={() => setSelected(null)} />
                {doc.shapes.map((entry, index) =>
                  entry.hidden ? null : (
                    <g key={`shape-${index}-${entry.name ?? 'layer'}`}>
                      <path
                        d={entry.d}
                        fill={entry.fill ?? 'none'}
                        fillRule={entry.fillRule ?? 'nonzero'}
                        stroke={entry.stroke ?? 'none'}
                        strokeWidth={entry.strokeWidth ?? 0}
                        opacity={entry.opacity ?? 1}
                        style={{ cursor: entry.locked ? 'default' : 'move' }}
                        onPointerDown={(event) => startMove(event, index)}
                      />
                      <path
                        d={entry.d}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={Math.max(8, unit * 0.012)}
                        pointerEvents="stroke"
                        onPointerDown={(event) => startMove(event, index)}
                      />
                    </g>
                  ),
                )}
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
            <div className="studio-canvas-foot">
              <span className="tiny muted">
                {shape ? `${shape.name || `Shape ${selected! + 1}`} selected · drag to move, corner handles to resize` : 'Click a shape to select it, or add one from the element library.'}
              </span>
              <span className="tiny muted">Arrows nudge · Shift+Arrow ×10 · Ctrl/⌘ Z undo</span>
            </div>
          </Card>

          <Card flush>
            <CardHead
              title="Colours"
              icon="palette"
              actions={
                <div className="row" style={{ gap: 6 }}>
                  <span className="tiny muted">{palette.length} in artwork</span>
                  {shape && <span className="tiny muted">Click to apply to selection</span>}
                </div>
              }
            />
            <div className="card-body">
              <div className="studio-palette">
                {palette.map((colour) => (
                  <button
                    key={colour}
                    type="button"
                    className="studio-swatch"
                    title={shape ? `Set selection to ${colour}` : `Recolour ${colour}`}
                    onClick={() => (shape && selected !== null ? patchShape(selected, { fill: colour }) : setSelected(null))}
                  >
                    <span style={{ background: colour }} />
                    <em>{colour}</em>
                  </button>
                ))}
                {!palette.length && <span className="small muted">Add an element to start a palette.</span>}
              </div>
            </div>
          </Card>
        </div>

        <div className="studio-right stack">
          <Card flush>
            <CardHead title="Layers" icon="layers" actions={<Badge tone="plain">{doc.shapes.length}</Badge>} />
            <div className="card-body">
              <div className="studio-layers">
                {[...doc.shapes].reverse().map((entry, reverseIndex) => {
                  const index = doc.shapes.length - 1 - reverseIndex;
                  return (
                    <div key={`layer-${index}`} className={`studio-layer${selected === index ? ' is-active' : ''}`} onClick={() => setSelected(index)}>
                      <button
                        type="button"
                        className="studio-layer-icon"
                        aria-label={entry.hidden ? 'Show layer' : 'Hide layer'}
                        title={entry.hidden ? 'Show layer' : 'Hide layer'}
                        onClick={(event) => { event.stopPropagation(); toggleHidden(index); }}
                      >
                        <Icon name={entry.hidden ? 'eye-off' : 'eye'} size={13} />
                      </button>
                      <span className="studio-layer-thumb">
                        <svg
                          viewBox={(() => {
                            const b = layerBounds[index] ?? { x: 0, y: 0, width: 1, height: 1 };
                            const pad = Math.max(1, Math.max(b.width, b.height) * 0.08);
                            return `${b.x - pad} ${b.y - pad} ${Math.max(1, b.width + pad * 2)} ${Math.max(1, b.height + pad * 2)}`;
                          })()}
                          preserveAspectRatio="xMidYMid meet"
                          aria-hidden="true"
                        >
                          <path d={entry.d} fill={entry.fill ?? 'none'} stroke={entry.stroke ?? 'none'} strokeWidth={entry.strokeWidth ?? 0} fillRule={entry.fillRule ?? 'nonzero'} />
                        </svg>
                      </span>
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
                  );
                })}
                {!doc.shapes.length && (
                  <div className="studio-empty">
                    <span className="small muted">No layers yet. Add an element.</span>
                  </div>
                )}
              </div>
            </div>
          </Card>

          <Card flush>
            <CardHead title="Selected layer" icon="sliders" actions={shape ? <Badge tone="plain">{selected! + 1}</Badge> : null} />
            <div className="card-body col" style={{ gap: 10 }}>
              {shape && selected !== null ? (
                <>
                  <Field label="Layer name">
                    <TextInput value={shape.name ?? `Shape ${selected + 1}`} onChange={(event) => patchShape(selected, { name: event.target.value })} aria-label="Layer name" />
                  </Field>
                  <div className="grid grid-2">
                    <Field label="Fill">
                      <div className="row" style={{ gap: 6 }}>
                        <input
                          type="color"
                          value={shape.fill && shape.fill.startsWith('#') ? shape.fill.slice(0, 7) : '#111111'}
                          onChange={(event) => patchShape(selected, { fill: event.target.value })}
                          aria-label="Fill colour"
                        />
                        <TextInput value={shape.fill ?? 'none'} onChange={(event) => patchShape(selected, { fill: event.target.value })} aria-label="Fill value" />
                      </div>
                    </Field>
                    <Field label="Stroke">
                      <div className="row" style={{ gap: 6 }}>
                        <input
                          type="color"
                          value={shape.stroke && shape.stroke.startsWith('#') ? shape.stroke.slice(0, 7) : '#111111'}
                          onChange={(event) => patchShape(selected, { stroke: event.target.value })}
                          aria-label="Stroke colour"
                        />
                        <TextInput value={shape.stroke ?? 'none'} onChange={(event) => patchShape(selected, { stroke: event.target.value })} aria-label="Stroke value" />
                      </div>
                    </Field>
                  </div>
                  <Range label="Stroke width" value={shape.strokeWidth ?? 0} min={0} max={Math.max(8, Math.round(unit * 0.02))} step={0.5} onChange={(value) => patchShape(selected, { strokeWidth: value })} />
                  <Range label="Opacity" value={Math.round((shape.opacity ?? 1) * 100)} min={0} max={100} step={1} onChange={(value) => patchShape(selected, { opacity: value / 100 })} format={(value) => `${value}%`} />
                  <Field label="Fill rule">
                    <Select
                      value={shape.fillRule ?? 'nonzero'}
                      onChange={(value) => patchShape(selected, { fillRule: value as 'nonzero' | 'evenodd' })}
                      options={[{ value: 'nonzero', label: 'Solid shape' }, { value: 'evenodd', label: 'Cut-out holes' }]}
                    />
                  </Field>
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
                    <Button size="sm" variant="quiet" icon="plus" aria-label="Centre layer" onClick={() => {
                      const b = pathBounds(shape.d);
                      patchShape(selected, { d: translatePath(shape.d, doc.width / 2 - (b.x + b.width / 2), doc.height / 2 - (b.y + b.height / 2)) });
                    }} />
                    <Button size="sm" variant="quiet" icon="chevron-right" aria-label="Move right" onClick={() => nudge(Math.max(2, unit * 0.01), 0)} />
                    <span />
                    <Button size="sm" variant="quiet" icon="arrow-down" aria-label="Move down" onClick={() => nudge(0, Math.max(2, unit * 0.01))} />
                    <span />
                  </div>
                  <div className="row wrap" style={{ gap: 6 }}>
                    <Button size="sm" variant="quiet" icon="arrow-up" onClick={() => moveLayer(selected, 1)}>Forward</Button>
                    <Button size="sm" variant="quiet" icon="arrow-down" onClick={() => moveLayer(selected, -1)}>Back</Button>
                    <Button size="sm" variant="quiet" onClick={toFront}>To front</Button>
                    <Button size="sm" variant="quiet" onClick={toBack}>To back</Button>
                  </div>
                  <div className="row wrap" style={{ gap: 6 }}>
                    <Button size="sm" variant="quiet" icon="copy" onClick={duplicate}>Duplicate</Button>
                    <Button size="sm" variant="quiet" icon="trash" onClick={removeSelected}>Delete layer</Button>
                  </div>
                </>
              ) : (
                <div className="studio-empty">
                  <span className="small muted">Select a layer on the canvas or in the list.</span>
                </div>
              )}
            </div>
          </Card>

          <Card flush>
            <CardHead title="Document" icon="file" />
            <div className="card-body col" style={{ gap: 12 }}>
              <Field label="Title">
                <TextInput value={doc.title ?? ''} onChange={(event) => update((current) => ({ ...current, title: event.target.value }))} aria-label="Document title" />
              </Field>
              <div className="grid grid-2">
                <Field label="Width">
                  <TextInput value={String(doc.width)} onChange={(event) => update((current) => ({ ...current, width: Math.max(16, Number(event.target.value) || current.width) }))} aria-label="Canvas width" />
                </Field>
                <Field label="Height">
                  <TextInput value={String(doc.height)} onChange={(event) => update((current) => ({ ...current, height: Math.max(16, Number(event.target.value) || current.height) }))} aria-label="Canvas height" />
                </Field>
              </div>
              <div className="row-between">
                <span className="small">Show background</span>
                <Switch checked={showBackground} onChange={setShowBackground} label="Show background" />
              </div>
              <Field label="Background colour">
                <div className="row" style={{ gap: 6 }}>
                  <input
                    type="color"
                    value={(doc.background || '#f4f1ea').slice(0, 7)}
                    onChange={(event) => update((current) => ({ ...current, background: event.target.value }))}
                    aria-label="Background colour"
                  />
                  <TextInput value={doc.background ?? ''} placeholder="Transparent" onChange={(event) => update((current) => ({ ...current, background: event.target.value || undefined }))} aria-label="Background colour value" />
                </div>
              </Field>
              <Button size="sm" variant="quiet" icon="refresh" onClick={() => update(() => ({ ...makeVectorPreview(1600, 41), title: 'Scalmo sample artwork' }))}>
                Load sample artwork
              </Button>
            </div>
          </Card>

          {(task.state.busy || task.state.error) && (
            <Card flush>
              <CardHead title={task.state.busy ? task.state.stage || 'Importing' : 'Import failed'} icon={task.state.busy ? 'upload' : 'circle-x'} />
              <div className="card-body col" style={{ gap: 8 }}>
                {task.state.busy ? <span className="small muted">{task.state.progress}% · {task.state.detail ?? 'Reading paths'}</span> : <span className="small danger">{task.state.error}</span>}
                {task.state.busy && <Button size="sm" variant="quiet" onClick={task.cancel}>Cancel</Button>}
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
