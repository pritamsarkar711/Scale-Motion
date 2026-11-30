import { useState } from 'react';
import { Icon } from '../../components/Icons';
import { Badge, Button, Card, CardHead, Field, PageHead, Range, Select, Switch, TextArea } from '../../components/ui';
import { PlanGate, PreviewPane, RunPanel, useTask } from '../../components/toolkit';
import { generateAiVector } from '../../engine/aiVector';
import { makeVectorPreview } from '../../engine/vectorPreview';
import { toEps, toPdf, toSvg, type VectorDoc } from '../../engine/vector';
import { slugName } from '../../engine/image';
import { formatBytes, saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';
import type { ToolId } from '../../lib/tools';

const FORMAT_INFO = {
  eps: { title: 'EPS Generator', icon: 'pen' as const },
  svg: { title: 'SVG Generator', icon: 'layers-2' as const },
  ai: { title: 'AI Generator', icon: 'cube' as const },
};

const TOOL_FOR: Record<'eps' | 'svg' | 'ai', ToolId> = {
  eps: 'eps-generator',
  svg: 'svg-generator',
  ai: 'ai-generator',
};

const SAMPLES = [
  'Diwali diya ornament in fine gold line work',
  'Christmas angular snowflake pattern',
  'Eid geometric emblem in emerald and cream',
  'Corporate icon sheet, rounded geometric',
  'Minimal botanical poster, single line',
];

export default function VectorGeneratorPage({ format }: { format: 'eps' | 'svg' | 'ai' }) {
  const info = FORMAT_INFO[format];
  const tool = TOOL_FOR[format];
  const [prompt, setPrompt] = useState('Festive diya ornament in fine gold line work');
  const [aspect, setAspect] = useState<'1:1' | '4:5' | '16:9' | '9:16'>('1:1');
  const [size, setSize] = useState('3000');
  const [colors, setColors] = useState('12');
  const [detail, setDetail] = useState(1.1);
  const [background, setBackground] = useState(true);
  const [doc, setDoc] = useState<VectorDoc | null>(() => makeVectorPreview(1600, Math.floor(Math.random() * 1e9)));
  const [generated, setGenerated] = useState(false);
  const task = useTask();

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
      const result = await generateAiVector({
        prompt,
        width: output.width,
        height: output.height,
        colors: Number(colors),
        detail,
        background,
        seed: Math.floor(Math.random() * 1e9),
        signal,
        onProgress: (percent, stage, detailText) => report(percent, stage, detailText),
      });
      if (signal.aborted) return;
      setDoc(result);
      setGenerated(true);
    });
  };

  const save = async () => {
    if (!doc) return;
    const base = slugName(prompt || doc.title || 'scale-motion-vector', format, format);
    const blob =
      format === 'eps'
        ? new Blob([toEps(doc)], { type: 'application/postscript' })
        : format === 'svg'
          ? new Blob([toSvg(doc)], { type: 'image/svg+xml' })
          : new Blob([toPdf(doc) as unknown as BlobPart], { type: 'application/pdf' });
    try {
      const saved = await saveBlob(blob, base, [{ name: format.toUpperCase(), extensions: [format] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? base}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The file could not be saved.');
    }
  };

  const svg = doc ? toSvg(doc) : null;

  return (
    <div className="fade-in">
      <PageHead
        icon={info.icon}
        title={info.title}
        actions={
          <div className="row" style={{ gap: 6 }}>
            <Button size="sm" variant="primary" icon="download" disabled={!doc || !generated} onClick={() => void save()}>
              Save {format.toUpperCase()}
            </Button>
          </div>
        }
      />
      <PlanGate tool={tool}>
        <div className="split">
          <div className="stack">
            <Card flush>
              <CardHead
                title="Preview"
                icon={info.icon}
                actions={generated && doc ? <Badge tone="plain">{doc.shapes.length} paths</Badge> : undefined}
              />
              <div className="card-body">
                <PreviewPane
                  checker={!background}
                  minHeight={380}
                  busy={task.state.busy}
                  scanLabel={`Generating ${format.toUpperCase()}`}
                  caption={generated && doc && svg ? `${doc.width}×${doc.height} · ${formatBytes(new Blob([svg]).size)}` : 'Vector preview'}
                >
                  {svg ? (
                    <div className="svg-preview" style={{ width: '100%', maxHeight: 520 }} dangerouslySetInnerHTML={{ __html: svg }} />
                  ) : (
                    <div className="col" style={{ alignItems: 'center', gap: 8 }}>
                      <Icon name={info.icon} size={24} style={{ color: 'var(--muted)' }} />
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
                  placeholder="Describe the artwork, subject, style and mood"
                  style={{ minHeight: 90 }}
                  aria-label="Artwork prompt"
                />
                <div className="row wrap" style={{ gap: 6 }}>
                  {SAMPLES.map((sample) => (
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
              <CardHead title="Output" icon="sliders" />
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
                  <Field label="Detail">
                    <Range label="Detail" min={0.4} max={2.4} step={0.1} value={detail} format={(value) => value.toFixed(1)} onChange={setDetail} />
                  </Field>
                </div>
                <Switch checked={background} onChange={setBackground} label="Background plate" />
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

            {format === 'eps' && (
              <Card flush>
                <CardHead title="How this file is made" icon="info" />
                <div className="card-body col" style={{ gap: 7 }}>
                  <p className="small muted" style={{ margin: 0 }}>
                    Prompt to art uses FLUX, a free model that needs no API key. Scalmo traces that artwork into editable EPS paths on this PC.
                  </p>
                  <p className="tiny muted" style={{ margin: 0 }}>No paid model is required for EPS output.</p>
                </div>
              </Card>
            )}

            <Card flush>
              <CardHead title="File" icon="file-text" />
              <div className="card-body col" style={{ gap: 8 }}>
                <div className="row-between">
                  <span className="small muted">Paths</span>
                  <span className="small">{doc?.shapes.length ?? 0}</span>
                </div>
                <div className="row-between">
                  <span className="small muted">Asset size</span>
                  <span className="small">{doc ? formatBytes(format === 'eps' ? toEps(doc).length : format === 'svg' ? (svg?.length ?? 0) : toPdf(doc).length) : '0 KB'}</span>
                </div>
              </div>
            </Card>
          </div>
        </div>
      </PlanGate>
    </div>
  );
}
