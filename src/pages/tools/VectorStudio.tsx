import { useMemo, useState } from 'react';
import { Badge, Button, Card, CardHead, Dropzone, Field, PageHead, Progress, Range, Select, Switch, TextInput } from '../../components/ui';
import { useTask } from '../../components/toolkit';
import { importSvg, importVectorFile } from '../../engine/vectorImport';
import { toEps, toPdf, toSvg, type VectorDoc, type VectorShape } from '../../engine/vector';
import { makeVectorPreview } from '../../engine/vectorPreview';
import { slugName } from '../../engine/image';
import { saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';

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

export default function VectorStudioPage() {
  const [doc, setDoc] = useState<VectorDoc>(() => {
    const saved = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('scalmo:vector') : null;
    if (saved) {
      try {
        return importSvg(saved);
      } catch {
        /* fall back to the sample */
      }
    }
    return makeVectorPreview(1400, 41);
  });
  const [selected, setSelected] = useState<number | null>(null);
  const [format, setFormat] = useState<'svg' | 'eps' | 'ai'>('svg');
  const [showBackground, setShowBackground] = useState(true);
  const task = useTask();

  const palette = useMemo(() => paletteOf(doc), [doc]);
  const shape = selected !== null ? doc.shapes[selected] : null;

  const patchShape = (index: number, patch: Partial<VectorShape>) => {
    setDoc((current) => ({
      ...current,
      shapes: current.shapes.map((entry, entryIndex) => (entryIndex === index ? { ...entry, ...patch } : entry)),
    }));
  };

  const remap = (from: string, to: string) => {
    setDoc((current) => ({
      ...current,
      shapes: current.shapes.map((entry) => ({
        ...entry,
        ...(entry.fill?.toLowerCase() === from.toLowerCase() ? { fill: to } : {}),
        ...(entry.stroke?.toLowerCase() === from.toLowerCase() ? { stroke: to } : {}),
      })),
    }));
  };

  const load = (file: File) => {
    void task.run(async (report) => {
      report(12, 'Reading file', file.name);
      const imported = await importVectorFile(file);
      report(84, 'Preparing paths', `${imported.shapes.length} shapes`);
      setDoc(imported);
      setSelected(null);
      report(100, 'Imported');
      toast.ok(`${file.name} imported`);
    });
  };

  const addShape = () => {
    const width = doc.width;
    const height = doc.height;
    const inset = Math.min(width, height) * 0.16;
    const next: VectorShape = {
      d: `M${inset} ${inset}H${width - inset}V${height - inset}H${inset}Z`,
      fill: palette[1] ?? '#111111',
      name: 'Rectangle',
    };
    setDoc((current) => ({ ...current, shapes: [...current.shapes, next] }));
    setSelected(doc.shapes.length);
  };

  const move = (direction: -1 | 1) => {
    if (selected === null) return;
    const target = selected + direction;
    if (target < 0 || target >= doc.shapes.length) return;
    setDoc((current) => {
      const shapes = [...current.shapes];
      [shapes[selected], shapes[target]] = [shapes[target], shapes[selected]];
      return { ...current, shapes };
    });
    setSelected(target);
  };

  const remove = () => {
    if (selected === null) return;
    setDoc((current) => ({ ...current, shapes: current.shapes.filter((_, index) => index !== selected) }));
    setSelected(null);
  };

  const save = async () => {
    try {
      const name = slugName(doc.title || 'vector-studio', 'studio', format);
      const blob =
        format === 'svg'
          ? new Blob([toSvg(doc)], { type: 'image/svg+xml' })
          : format === 'eps'
            ? new Blob([toEps(doc)], { type: 'application/postscript' })
            : new Blob([toPdf(doc) as BlobPart], { type: 'application/pdf' });
      const saved = await saveBlob(blob, name, [{ name: format.toUpperCase(), extensions: [format] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The file could not be saved.');
    }
  };

  return (
    <div className="fade-in">
      <PageHead
        icon="pen"
        title="Vector Studio"
        badge={<Badge tone="plain">{doc.shapes.length} paths</Badge>}
        actions={
          <>
            <Button variant="quiet" icon="plus" onClick={addShape}>Shape</Button>
            <Button variant="primary" icon="download" onClick={() => void save()}>Save {format.toUpperCase()}</Button>
          </>
        }
      />
      <div className="studio-grid">
        <div className="stack">
          <Card flush>
            <CardHead
              title="Canvas"
              icon="frame"
              actions={
                <div className="row" style={{ gap: 6 }}>
                  <Select
                    value={format}
                    onChange={(value) => setFormat(value as 'svg' | 'eps' | 'ai')}
                    ariaLabel="Export format"
                    options={[
                      { value: 'svg', label: 'SVG' },
                      { value: 'eps', label: 'EPS' },
                      { value: 'ai', label: 'AI' },
                    ]}
                  />
                </div>
              }
            />
            <div className="card-body">
              <div className="studio-canvas" onClick={() => setSelected(null)}>
                <svg viewBox={`0 0 ${doc.width} ${doc.height}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={doc.title || 'Vector artwork'}>
                  {showBackground && doc.background && <rect x={0} y={0} width={doc.width} height={doc.height} fill={doc.background} />}
                  {doc.shapes.map((entry, index) => (
                    <path
                      key={`${index}-${entry.d.slice(0, 24)}`}
                      d={entry.d}
                      fill={entry.fill ?? 'none'}
                      fillRule={entry.fillRule ?? 'nonzero'}
                      stroke={entry.stroke ?? 'none'}
                      strokeWidth={entry.strokeWidth ?? 0}
                      opacity={entry.opacity ?? 1}
                      onClick={(event) => {
                        event.stopPropagation();
                        setSelected(index);
                      }}
                      className={selected === index ? 'is-selected' : undefined}
                    />
                  ))}
                </svg>
              </div>
            </div>
          </Card>

          <Card flush>
            <CardHead title="Colours" icon="palette" actions={<span className="tiny muted">{palette.length}</span>} />
            <div className="card-body">
              <div className="studio-palette">
                {palette.map((colour) => (
                  <label key={colour} className="studio-swatch" title={colour}>
                    <input type="color" value={colour.length === 4 ? `#${colour.slice(1).split('').map((c) => c + c).join('')}` : colour.slice(0, 7)} onChange={(event) => remap(colour, event.target.value)} />
                    <span style={{ background: colour }} />
                    <em>{colour}</em>
                  </label>
                ))}
                {!palette.length && <span className="small muted">No fills yet.</span>}
              </div>
            </div>
          </Card>

          <Card flush>
            <CardHead title="Import" icon="upload" />
            <div className="card-body">
              <Dropzone
                title="Drop SVG, EPS, AI or PDF"
                hint="Paths, colours and strokes stay editable"
                accept=".svg,.eps,.ps,.ai,.pdf"
                icon="upload"
                onFiles={(files) => files[0] && load(files[0])}
                disabled={task.state.busy}
              />
            </div>
          </Card>
        </div>

        <div className="stack">
          <Card flush>
            <CardHead title="Inspector" icon="sliders" actions={shape ? <Badge tone="plain">{selected! + 1}</Badge> : null} />
            <div className="card-body col" style={{ gap: 12 }}>
              {shape ? (
                <>
                  <Field label="Name">
                    <TextInput value={shape.name ?? ''} onChange={(event) => patchShape(selected!, { name: event.target.value })} />
                  </Field>
                  <div className="grid grid-2">
                    <Field label="Fill">
                      <div className="row" style={{ gap: 6 }}>
                        <input type="color" value={shape.fill && shape.fill.startsWith('#') ? shape.fill.slice(0, 7) : '#111111'} onChange={(event) => patchShape(selected!, { fill: event.target.value })} aria-label="Fill colour" />
                        <TextInput value={shape.fill ?? 'none'} onChange={(event) => patchShape(selected!, { fill: event.target.value })} />
                      </div>
                    </Field>
                    <Field label="Stroke">
                      <div className="row" style={{ gap: 6 }}>
                        <input type="color" value={shape.stroke && shape.stroke.startsWith('#') ? shape.stroke.slice(0, 7) : '#111111'} onChange={(event) => patchShape(selected!, { stroke: event.target.value })} aria-label="Stroke colour" />
                        <TextInput value={shape.stroke ?? 'none'} onChange={(event) => patchShape(selected!, { stroke: event.target.value })} />
                      </div>
                    </Field>
                  </div>
                  <Range label="Stroke width" value={shape.strokeWidth ?? 0} min={0} max={Math.max(8, Math.round(Math.min(doc.width, doc.height) * 0.02))} step={0.5} onChange={(value) => patchShape(selected!, { strokeWidth: value })} />
                  <Range label="Opacity" value={Math.round((shape.opacity ?? 1) * 100)} min={0} max={100} step={1} onChange={(value) => patchShape(selected!, { opacity: value / 100 })} format={(value) => `${value}%`} />
                  <Field label="Fill rule">
                    <Select value={shape.fillRule ?? 'nonzero'} onChange={(value) => patchShape(selected!, { fillRule: value as 'nonzero' | 'evenodd' })} options={[{ value: 'nonzero', label: 'Non-zero' }, { value: 'evenodd', label: 'Even-odd' }]} />
                  </Field>
                  <div className="row wrap" style={{ gap: 6 }}>
                    <Button size="sm" variant="quiet" icon="arrow-up" onClick={() => move(1)}>Forward</Button>
                    <Button size="sm" variant="quiet" icon="arrow-down" onClick={() => move(-1)}>Back</Button>
                    <Button size="sm" variant="quiet" icon="copy" onClick={() => setDoc((current) => ({ ...current, shapes: [...current.shapes, { ...shape }] }))}>Duplicate</Button>
                    <Button size="sm" variant="quiet" icon="trash" onClick={remove}>Delete</Button>
                  </div>
                </>
              ) : (
                <div className="studio-empty">
                  <span className="small muted">Select a path on the canvas.</span>
                </div>
              )}
            </div>
          </Card>

          <Card flush>
            <CardHead title="Document" icon="file" />
            <div className="card-body col" style={{ gap: 12 }}>
              <Field label="Title">
                <TextInput value={doc.title ?? ''} onChange={(event) => setDoc((current) => ({ ...current, title: event.target.value }))} />
              </Field>
              <div className="grid grid-2">
                <Field label="Width">
                  <TextInput value={String(doc.width)} onChange={(event) => setDoc((current) => ({ ...current, width: Math.max(16, Number(event.target.value) || current.width) }))} />
                </Field>
                <Field label="Height">
                  <TextInput value={String(doc.height)} onChange={(event) => setDoc((current) => ({ ...current, height: Math.max(16, Number(event.target.value) || current.height) }))} />
                </Field>
              </div>
              <div className="row-between">
                <span className="small">Background</span>
                <Switch checked={showBackground} onChange={setShowBackground} label="Show" />
              </div>
              <Field label="Background colour">
                <div className="row" style={{ gap: 6 }}>
                  <input type="color" value={(doc.background || '#f4f1ea').slice(0, 7)} onChange={(event) => setDoc((current) => ({ ...current, background: event.target.value }))} aria-label="Background colour" />
                  <TextInput value={doc.background ?? ''} placeholder="Transparent" onChange={(event) => setDoc((current) => ({ ...current, background: event.target.value || undefined }))} />
                </div>
              </Field>
            </div>
          </Card>

          {(task.state.busy || task.state.error) && (
            <Card flush>
              <CardHead title={task.state.busy ? task.state.stage || 'Importing' : 'Import failed'} icon={task.state.busy ? 'upload' : 'circle-x'} />
              <div className="card-body col" style={{ gap: 8 }}>
                {task.state.busy ? <Progress value={task.state.progress} label={task.state.detail} /> : <span className="small danger">{task.state.error}</span>}
                {task.state.busy && <Button size="sm" variant="quiet" onClick={task.cancel}>Cancel</Button>}
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
