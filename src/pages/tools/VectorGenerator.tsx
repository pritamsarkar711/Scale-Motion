import { useMemo, useState } from 'react';
import { Icon } from '../../components/Icons';
import { Badge, Button, Card, CardHead, Field, Notice, PageHead, Range, Select, Switch, TextArea } from '../../components/ui';
import { PlanGate, PreviewPane } from '../../components/toolkit';
import { THEMES, VECTOR_DESIGNS, generateVectorArt, type VectorDesign } from '../../engine/vectorArt';
import { toEps, toPdf, toSvg, type VectorDoc } from '../../engine/vector';
import { slugName } from '../../engine/image';
import { formatBytes, saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';
import type { ToolId } from '../../lib/tools';

const FORMAT_INFO = {
  eps: { title: 'EPS File Generator', icon: 'vector' as const, note: 'PostScript vector, editable in Illustrator, CorelDRAW and Inkscape.' },
  svg: { title: 'SVG File Generator', icon: 'layers' as const, note: 'Open web vector format with crisp paths at any size.' },
  ai: { title: 'AI File Generator', icon: 'file-text' as const, note: 'Illustrator-compatible PDF stream with live editable paths.' },
};

const DESIGN_KEYWORDS: [RegExp, VectorDesign][] = [
  [/mandala|rangoli|ornament|radial|diya/i, 'mandala'],
  [/icon|sheet|set|badge|glyph/i, 'icon-sheet'],
  [/emblem|logo|crest|seal|monogram/i, 'emblem'],
  [/pattern|seamless|tile|repeat|texture/i, 'pattern'],
  [/poster|composition|layout|editorial|banner/i, 'poster'],
  [/line|sketch|minimal|single/i, 'linework'],
];

const TOOL_FOR: Record<'eps' | 'svg' | 'ai', ToolId> = {
  eps: 'eps-generator',
  svg: 'svg-generator',
  ai: 'ai-generator',
};

export default function VectorGeneratorPage({ format }: { format: 'eps' | 'svg' | 'ai' }) {
  const info = FORMAT_INFO[format];
  const tool = TOOL_FOR[format] ?? 'html-eps';
  const [prompt, setPrompt] = useState('Festive diwali ornament with fine gold line work');
  const [design, setDesign] = useState<VectorDesign>('mandala');
  const [themeId, setThemeId] = useState('festive');
  const [aspect, setAspect] = useState<'1:1' | '4:5' | '16:9' | '9:16'>('1:1');
  const [size, setSize] = useState(3000);
  const [complexity, setComplexity] = useState(0.6);
  const [background, setBackground] = useState(true);
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e9));

  const doc: VectorDoc = useMemo(() => {
    const [w, h] = aspect.split(':').map(Number);
    const width = w >= h ? size : Math.round((size * w) / h);
    const height = w >= h ? Math.round((size * h) / w) : size;
    return generateVectorArt({
      design,
      themeId,
      seed,
      width,
      height,
      complexity,
      background,
    });
  }, [design, themeId, seed, aspect, size, complexity, background]);

  const svg = useMemo(() => toSvg(doc), [doc]);

  const applyPrompt = () => {
    const match = DESIGN_KEYWORDS.find(([pattern]) => pattern.test(prompt));
    if (match) setDesign(match[1]);
    const theme = THEMES.find((entry) => new RegExp(entry.name.split(' ')[0], 'i').test(prompt));
    if (theme) setThemeId(theme.id);
    setSeed(Math.floor(Math.random() * 1e9));
  };

  const save = async () => {
    const base = slugName(prompt || doc.title || 'scale-motion-vector', format, format);
    const blob =
      format === 'eps'
        ? new Blob([toEps(doc)], { type: 'application/postscript' })
        : format === 'svg'
          ? new Blob([toSvg(doc)], { type: 'image/svg+xml' })
          : new Blob([toPdf(doc) as unknown as BlobPart], { type: 'application/pdf' });
    const saved = await saveBlob(blob, base, [{ name: format.toUpperCase(), extensions: [format] }]);
    if (!saved.canceled) toast.ok(`Saved ${saved.name ?? base}`);
  };

  return (
    <div className="fade-in">
      <PageHead
        icon={info.icon}
        title={info.title}
        sub={info.note}
        actions={
          <Badge tone="pro" icon="diamond">
            Pro
          </Badge>
        }
      />
      <PlanGate tool={tool}>
        <div className="split">
          <div className="stack">
            <Card flush>
              <CardHead
                title="Preview"
                icon={info.icon}
                actions={
                  <div className="row" style={{ gap: 6 }}>
                    <Badge tone="plain">{doc.shapes.length} paths</Badge>
                    <Button size="sm" variant="quiet" icon="shuffle" onClick={() => setSeed(Math.floor(Math.random() * 1e9))}>
                      Shuffle
                    </Button>
                    <Button size="sm" variant="primary" icon="download" onClick={() => void save()}>
                      Export {format.toUpperCase()}
                    </Button>
                  </div>
                }
              />
              <div className="card-body">
                <PreviewPane checker={!background} minHeight={380} caption={`${doc.width}×${doc.height} · ${formatBytes(svg.length)}`}>
                  <div className="svg-preview" style={{ width: '100%', maxHeight: 520 }} dangerouslySetInnerHTML={{ __html: svg }} />
                </PreviewPane>
              </div>
            </Card>
            <Card flush>
              <CardHead title="Prompt" icon="message" actions={<Button size="sm" variant="quiet" icon="refresh" onClick={applyPrompt}>Apply</Button>} />
              <div className="card-body col" style={{ gap: 10 }}>
                <TextArea
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  placeholder="Describe the artwork — subject, style, mood"
                  style={{ minHeight: 76 }}
                  aria-label="Artwork prompt"
                />
                <div className="row wrap" style={{ gap: 6 }}>
                  {['Diwali diya ornament', 'Christmas angular pattern', 'Eid geometric emblem', 'Corporate icon sheet', 'Minimal line poster'].map((sample) => (
                    <button key={sample} className="chip" type="button" onClick={() => setPrompt(sample)}>
                      {sample}
                    </button>
                  ))}
                </div>
              </div>
            </Card>
          </div>

          <div className="stack">
            <Card flush>
              <CardHead title="Composition" icon="sliders" />
              <div className="card-body col" style={{ gap: 12 }}>
                <Field label="Theme">
                  <Select value={themeId} onChange={setThemeId} options={THEMES.map((theme) => ({ value: theme.id, label: theme.name }))} />
                </Field>
                <Field label="Design">
                  <Select value={design} onChange={(value) => setDesign(value as VectorDesign)} options={VECTOR_DESIGNS.map((entry) => ({ value: entry.id, label: `${entry.name} — ${entry.note}` }))} />
                </Field>
                <div className="grid grid-2">
                  <Field label="Aspect">
                    <Select
                      value={aspect}
                      onChange={(value) => setAspect(value as typeof aspect)}
                      options={[
                        { value: '1:1', label: '1:1' },
                        { value: '4:5', label: '4:5' },
                        { value: '16:9', label: '16:9' },
                        { value: '9:16', label: '9:16' },
                      ]}
                    />
                  </Field>
                  <Field label="Size">
                    <Select value={String(size)} onChange={(value) => setSize(Number(value))} options={[2000, 3000, 4000, 5000].map((value) => ({ value: String(value), label: `${value} px` }))} />
                  </Field>
                </div>
                <Range label="Complexity" min={0.2} max={1} step={0.05} value={complexity} format={(value) => `${Math.round(value * 100)}%`} onChange={setComplexity} />
                <Switch checked={background} onChange={setBackground} label="Background plate" hint="Turn off for transparent artwork." />
              </div>
            </Card>
            <Card flush>
              <CardHead title="File" icon="file-text" />
              <div className="card-body col" style={{ gap: 8 }}>
                <div className="row-between">
                  <span className="small muted">Paths</span>
                  <span className="small">{doc.shapes.length}</span>
                </div>
                <div className="row-between">
                  <span className="small muted">Asset size</span>
                  <span className="small">{formatBytes(format === 'eps' ? toEps(doc).length : format === 'svg' ? svg.length : toPdf(doc).length)}</span>
                </div>
                <div className="row-between">
                  <span className="small muted">Licence</span>
                  <span className="small">Original artwork · royalty free</span>
                </div>
              </div>
            </Card>
            <Notice icon="info">Every file is generated from seeded geometry, so it is original and safe for commercial marketplaces. Re-shuffle for a fresh composition.</Notice>
          </div>
        </div>
      </PlanGate>
      <div className="row" style={{ gap: 6, marginTop: 12 }}>
        <Icon name="diamond" size={14} style={{ color: 'var(--muted)' }} />
        <span className="tiny muted">Vector generators are part of Scale Motion Pro.</span>
      </div>
    </div>
  );
}
