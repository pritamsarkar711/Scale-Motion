import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../../components/Icons';
import { Badge, Button, Card, CardHead, Field, PageHead, Range, Select, Switch, TextArea } from '../../components/ui';
import { PlanGate, PreviewPane, RunPanel, useTask } from '../../components/toolkit';
import { generateAiVector } from '../../engine/aiVector';
import type { VectorStyle } from '../../engine/promptVector';
import { toEps, toPdf, toSvg, type VectorDoc } from '../../engine/vector';
import { slugName } from '../../engine/image';
import { formatBytes, saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';
import { freshDesignSeed } from '../../lib/unique';
import { useSession } from '../../state/session';
import type { ToolId } from '../../lib/tools';
import {
  addHistory,
  clearHistory,
  deleteHistory,
  listHistory,
  type VectorHistoryEntry,
} from '../../lib/vectorStore';

type Format = 'eps' | 'svg' | 'ai';

const FORMAT_INFO: Record<
  Format,
  {
    title: string;
    icon: 'pen' | 'layers-2' | 'cube';
    placeholder: string;
    extension: string;
    mime: string;
    label: string;
  }
> = {
  eps: {
    title: 'EPS Generator',
    icon: 'pen',
    placeholder: 'A vintage coffee roastery emblem, roasted-bean brown and cream, circular badge…',
    extension: 'eps',
    mime: 'application/postscript',
    label: 'EPS',
  },
  svg: {
    title: 'SVG Generator',
    icon: 'layers-2',
    placeholder: 'Minimal line-art mountain and sun, sage green on off-white, flat icon…',
    extension: 'svg',
    mime: 'image/svg+xml',
    label: 'SVG',
  },
  ai: {
    title: 'AI Generator',
    icon: 'cube',
    placeholder: 'A celestial astrology badge, navy and gold, fine orbit rings and stars…',
    extension: 'ai',
    mime: 'application/pdf',
    label: 'AI',
  },
};

const STYLE_OPTIONS: { value: VectorStyle; label: string }[] = [
  { value: 'auto', label: 'Auto from prompt' },
  { value: 'emblem', label: 'Emblem' },
  { value: 'botanical', label: 'Botanical' },
  { value: 'isometric', label: 'Isometric' },
  { value: 'celestial', label: 'Celestial' },
  { value: 'ribbon', label: 'Ribbon' },
  { value: 'terrain', label: 'Terrain' },
  { value: 'poster', label: 'Poster' },
  { value: 'pattern', label: 'Pattern' },
];

const TOOL_FOR: Record<Format, ToolId> = {
  eps: 'eps-generator',
  svg: 'svg-generator',
  ai: 'ai-generator',
};

function whenLabel(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'Recently';
  }
}

export default function VectorGeneratorPage({ format }: { format: Format }) {
  const info = FORMAT_INFO[format];
  const navigate = useNavigate();
  const tool = TOOL_FOR[format];
  const [prompt, setPrompt] = useState('');
  const [aspect, setAspect] = useState<'1:1' | '4:5' | '16:9' | '9:16'>('1:1');
  const [size, setSize] = useState('3000');
  const [colors, setColors] = useState('12');
  const [detail, setDetail] = useState(1.4);
  const [style, setStyle] = useState<VectorStyle>('auto');
  const [background, setBackground] = useState(true);
  const accountKey = useSession((s) => s.user?.id || s.user?.email || 'guest');
  const [doc, setDoc] = useState<VectorDoc | null>(null);
  const [generated, setGenerated] = useState(false);
  const [history, setHistory] = useState<VectorHistoryEntry[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const task = useTask();
  const storageKey = `scalmo:vector-gen:${format}`;

  // Each generator remembers its own prompt and current artwork while the app
  // stays open. The key includes the format, so moving between EPS, SVG and AI
  // never carries a document across.
  useEffect(() => {
    let live = true;
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (raw) {
        const saved = JSON.parse(raw) as {
          prompt?: string;
          doc?: VectorDoc | null;
          aspect?: typeof aspect;
          size?: string;
          colors?: string;
          detail?: number;
          style?: VectorStyle;
          background?: boolean;
        };
        if (saved.prompt) setPrompt(saved.prompt);
        if (saved.aspect) setAspect(saved.aspect);
        if (saved.size) setSize(saved.size);
        if (saved.colors) setColors(saved.colors);
        if (typeof saved.detail === 'number') setDetail(saved.detail);
        if (saved.style) setStyle(saved.style);
        if (typeof saved.background === 'boolean') setBackground(saved.background);
        if (saved.doc && Array.isArray(saved.doc.shapes)) {
          setDoc(saved.doc);
          setGenerated(true);
        }
      }
    } catch {
      /* ignore a corrupt or oversized snapshot */
    }
    if (live) setHydrated(true);
    return () => { live = false; };
  }, [format, storageKey]);

  useEffect(() => {
    if (!hydrated) return;
    const snapshot = { prompt, doc, generated, aspect, size, colors, detail, style, background };
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(snapshot));
    } catch {
      try {
        sessionStorage.setItem(storageKey, JSON.stringify({ ...snapshot, doc: null }));
      } catch {
        /* session storage is optional */
      }
    }
  }, [hydrated, storageKey, prompt, doc, generated, aspect, size, colors, detail, style, background]);

  useEffect(() => {
    let live = true;
    listHistory(format)
      .then((rows) => { if (live) setHistory(rows); })
      .catch(() => { if (live) setHistory([]); });
    return () => { live = false; };
  }, [format]);

  const refreshHistory = async () => {
    try {
      setHistory(await listHistory(format));
    } catch {
      /* local storage can be unavailable in private windows */
    }
  };

  const dimensions = () => {
    const [w, h] = aspect.split(':').map(Number);
    const edge = Number(size);
    return {
      width: w >= h ? edge : Math.round((edge * w) / h),
      height: w >= h ? Math.round((edge * h) / w) : edge,
    };
  };

  const run = () => {
    const output = dimensions();
    void task.run(async (report, signal) => {
      const seed = freshDesignSeed(accountKey);
      const result = await generateAiVector({
        prompt,
        width: output.width,
        height: output.height,
        colors: Number(colors),
        detail,
        style,
        background,
        seed,
        signal,
        onProgress: (percent, stage, detailText) => report(percent, stage, detailText),
      });
      if (signal.aborted) return;
      setDoc(result);
      setGenerated(true);
      try {
        await addHistory(format, prompt, result);
        await refreshHistory();
      } catch {
        /* generation still succeeds when history cannot be stored */
      }
    });
  };

  const clear = () => {
    task.cancel();
    task.reset();
    setDoc(null);
    setGenerated(false);
    setPrompt('');
    toast.info('Cleared. Describe a new artwork when you are ready.');
  };

  const restore = (entry: VectorHistoryEntry) => {
    setDoc(entry.doc);
    setGenerated(true);
    setPrompt(entry.prompt);
    toast.ok('Artwork restored from this history');
  };

  const removeEntry = async (entry: VectorHistoryEntry) => {
    try {
      await deleteHistory(entry.id);
      await refreshHistory();
      toast.ok('History entry deleted');
    } catch {
      toast.error('That history entry could not be deleted.');
    }
  };

  const wipeHistory = async () => {
    try {
      await clearHistory(format);
      setHistory([]);
      toast.ok(`${info.label.split(' ')[0]} history cleared`);
    } catch {
      toast.error('History could not be cleared.');
    }
  };

  const save = async () => {
    if (!doc) return;
    const base = slugName(prompt || doc.title || `scalmo-${format}-vector`, format, format);
    const blob =
      format === 'eps'
        ? new Blob([toEps(doc)], { type: info.mime })
        : format === 'svg'
          ? new Blob([toSvg(doc)], { type: info.mime })
          : new Blob([toPdf(doc) as unknown as BlobPart], { type: info.mime });
    try {
      const saved = await saveBlob(blob, base, [{ name: format === 'ai' ? 'AI (Illustrator)' : format.toUpperCase(), extensions: [format] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? base}`);
      return saved;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The file could not be saved.');
      return null;
    }
  };

  const svg = doc ? toSvg(doc) : null;
  const stats = useMemo(() => {
    if (!doc) return null;
    return {
      paths: doc.shapes.length,
      colours: new Set(doc.shapes.map((shape) => shape.fill).filter(Boolean)).size,
      bytes: format === 'eps' ? toEps(doc).length : format === 'svg' ? (svg?.length ?? 0) : toPdf(doc).length,
    };
  }, [doc, format, svg]);

  return (
    <div className="fade-in">
      <PageHead
        icon={info.icon}
        title={info.title}
        badge={doc ? <Badge tone="plain">{doc.shapes.length} paths</Badge> : <Badge tone="plain">{info.label}</Badge>}
        actions={
          <div className="row wrap" style={{ gap: 6 }}>
            {doc && (
              <Button size="sm" variant="quiet" icon="x" onClick={clear} aria-label="Clear artwork" title="Clear" />
            )}
            <Button
              size="sm"
              variant="quiet"
              icon="pen"
              aria-label="Open in Studio"
              title="Open in Studio"
              disabled={!doc}
              onClick={() => {
                if (!doc) return;
                try {
                  sessionStorage.setItem('scalmo:vector', toSvg(doc));
                  navigate('/app/vector-studio');
                } catch {
                  toast.error('This artwork is too large for the editor. Save the SVG and import it instead.');
                }
              }}
            />
            <Button size="sm" variant="primary" icon="download" disabled={!doc} onClick={() => void save()} aria-label={`Download ${format.toUpperCase()}`} title={`Download ${format.toUpperCase()}`} />
          </div>
        }
      />
      <PlanGate tool={tool}>
        <div className="split vector-generator">
          <div className="stack">
            <Card flush>
              <CardHead
                title={`${format.toUpperCase()} preview`}
                icon={info.icon}
                actions={generated && doc ? <Badge tone="plain">{doc.width}×{doc.height}</Badge> : undefined}
              />
              <div className="card-body">
                <PreviewPane
                  checker={!background}
                  minHeight={420}
                  busy={task.state.busy}
                  scanLabel={`Generating ${format.toUpperCase()}`}
                  caption={generated && doc && stats ? `${doc.width}×${doc.height} · ${stats.paths} paths · ${formatBytes(stats.bytes)}` : undefined}
                >
                  {svg ? (
                    <div className="svg-preview" style={{ width: '100%', maxHeight: 560 }} dangerouslySetInnerHTML={{ __html: svg }} />
                  ) : (
                    <div className="vector-empty">
                      <Icon name={info.icon} size={30} />
                      <span className="small muted">No artwork yet</span>
                    </div>
                  )}
                </PreviewPane>
              </div>
            </Card>

            <Card flush>
              <CardHead title="Prompt" icon="message" />
              <div className="card-body col" style={{ gap: 10 }}>
                <TextArea
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  placeholder={info.placeholder}
                  style={{ minHeight: 118 }}
                  aria-label={`${format.toUpperCase()} artwork prompt`}
                />
              </div>
            </Card>

            <Card flush>
              <CardHead
                title={`${format.toUpperCase()} history`}
                icon="clock"
                actions={history.length ? <Button size="sm" variant="quiet" icon="trash" onClick={() => void wipeHistory()} aria-label="Clear history" title="Clear history" /> : undefined}
              />
              <div className="card-body">
                {history.length === 0 ? (
                  <div className="studio-empty">
                    <span className="small muted">No history yet</span>
                  </div>
                ) : (
                  <div className="vector-history">
                    {history.map((entry) => (
                      <div key={entry.id} className="vector-history-row">
                        <button type="button" className="vector-history-thumb" onClick={() => restore(entry)} aria-label={`Restore ${entry.prompt || 'artwork'}`}>
                          <span dangerouslySetInnerHTML={{ __html: toSvg(entry.doc) }} />
                        </button>
                        <button type="button" className="vector-history-copy" onClick={() => restore(entry)}>
                          <span className="row-title truncate">{entry.prompt || entry.doc.title || 'Untitled artwork'}</span>
                          <span className="row-sub">{whenLabel(entry.createdAt)} · {entry.doc.shapes.length} paths</span>
                        </button>
                        <Button size="sm" variant="quiet" icon="trash" aria-label="Delete history entry" onClick={() => void removeEntry(entry)} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Card>
          </div>

          <div className="stack">
            <Card flush>
              <CardHead title="Output settings" icon="sliders" />
              <div className="card-body col" style={{ gap: 12 }}>
                <div className="grid grid-2">
                  <Field label="Aspect">
                    <Select
                      value={aspect}
                      onChange={(value) => setAspect(value as typeof aspect)}
                      options={['1:1', '4:5', '16:9', '9:16'].map((value) => ({ value, label: value }))}
                    />
                  </Field>
                  <Field label="Size">
                    <Select value={size} onChange={setSize} options={[2000, 3000, 4000, 5000].map((value) => ({ value: String(value), label: `${value} px` }))} />
                  </Field>
                </div>
                <div className="grid grid-2">
                  <Field label="Colours">
                    <Select value={colors} onChange={setColors} options={[6, 8, 10, 12, 16, 20, 24].map((value) => ({ value: String(value), label: String(value) }))} />
                  </Field>
                  <Field label="Style">
                    <Select value={style} onChange={(value) => setStyle(value as VectorStyle)} options={STYLE_OPTIONS} />
                  </Field>
                </div>
                <Range label="Detail" min={0.4} max={3.2} step={0.1} value={detail} format={(value) => value.toFixed(1)} onChange={setDetail} />
                <Switch checked={background} onChange={setBackground} label="Background" />
                <RunPanel
                  tool={tool}
                  busy={task.state.busy}
                  progress={task.state.progress}
                  stage={task.state.stage}
                  detail={task.state.detail}
                  error={task.state.error}
                  warnings={task.state.warnings}
                  onRun={run}
                  onCancel={task.cancel}
                  label={`Generate ${format.toUpperCase()}`}
                  icon={info.icon}
                  disabled={!prompt.trim()}
                />
              </div>
            </Card>

            <Card flush>
              <CardHead title="File" icon="file-text" />
              <div className="card-body col" style={{ gap: 8 }}>
                <div className="row-between">
                  <span className="small muted">Format</span>
                  <span className="small">{format === 'ai' ? 'AI (Illustrator PDF)' : format.toUpperCase()}</span>
                </div>
                <div className="row-between">
                  <span className="small muted">Paths</span>
                  <span className="small">{stats?.paths ?? 0}</span>
                </div>
                <div className="row-between">
                  <span className="small muted">Colours</span>
                  <span className="small">{stats?.colours ?? 0}</span>
                </div>
                <div className="row-between">
                  <span className="small muted">Asset size</span>
                  <span className="small">{stats ? formatBytes(stats.bytes) : '0 KB'}</span>
                </div>
                <div className="row wrap" style={{ gap: 6, marginTop: 4 }}>
                  <Button size="sm" variant="primary" icon="download" disabled={!doc} onClick={() => void save()}>
                    Download {format.toUpperCase()}
                  </Button>
                  {doc && (
                    <Button size="sm" variant="quiet" icon="x" onClick={clear}>
                      Clear output
                    </Button>
                  )}
                </div>
              </div>
            </Card>

          </div>
        </div>
      </PlanGate>
    </div>
  );
}
