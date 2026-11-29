import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/Icons';
import { Badge, Button, Card, CardHead, Dropzone, Segmented, TextArea } from '../../components/ui';
import { HTML_SAMPLE, measureHtml, sanitizeHtml, type HtmlMeasurement } from '../../engine/html';
import { toast } from '../../state/ui';

export function useHtmlMeasurement(html: string) {
  const [state, setState] = useState<{ measuring: boolean; measurement: HtmlMeasurement | null; error: string | null }>({
    measuring: false,
    measurement: null,
    error: null,
  });
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (!html.trim()) {
      setState({ measuring: false, measurement: null, error: null });
      return;
    }
    setState((s) => ({ ...s, measuring: true, error: null }));
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      try {
        const measurement = await measureHtml(html);
        setState({ measuring: false, measurement, error: null });
      } catch (error) {
        setState({ measuring: false, measurement: null, error: error instanceof Error ? error.message : 'Measurement failed' });
      }
    }, 650);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [html]);

  return state;
}

export function HtmlSourceCard({
  html,
  onChange,
  measurement,
  measuring,
}: {
  html: string;
  onChange: (value: string) => void;
  measurement: HtmlMeasurement | null;
  measuring: boolean;
}) {
  const [tab, setTab] = useState<'code' | 'preview'>('code');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (tab !== 'preview') return;
    const blob = new Blob([sanitizeHtml(html || '<p></p>')], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    setPreviewUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return url;
    });
    return () => URL.revokeObjectURL(url);
  }, [html, tab]);

  return (
    <Card flush>
      <CardHead
        title="HTML source"
        icon="code"
        actions={
          <div className="row" style={{ gap: 6 }}>
            <Segmented
              value={tab}
              onChange={setTab}
              options={[
                { value: 'code', label: 'Code' },
                { value: 'preview', label: 'Preview' },
              ]}
              size="sm"
            />
            <Button size="sm" variant="quiet" icon="file-text" onClick={() => onChange(HTML_SAMPLE)}>
              Sample
            </Button>
          </div>
        }
      />
      <div className="card-body">
        {tab === 'code' ? (
          <div className="col" style={{ gap: 10 }}>
            <TextArea
              value={html}
              onChange={(event) => onChange(event.target.value)}
              spellCheck={false}
              placeholder="Paste HTML, or drop an .html file below."
              style={{ minHeight: 250, fontFamily: 'var(--font-mono)', fontSize: 12, lineHeight: 1.6 }}
              aria-label="HTML source"
            />
            <Dropzone
              compact
              accept=".html,.htm"
              title="Drop an HTML file"
              hint="Scripts are removed before rendering"
              icon="upload"
              onFiles={async (files) => {
                const file = files[0];
                if (!file) return;
                const text = await file.text();
                onChange(text);
                toast.ok(`${file.name} loaded`);
              }}
            />
          </div>
        ) : (
          <div className="preview" style={{ minHeight: 280, padding: 0, overflow: 'hidden' }}>
            {previewUrl ? (
              <iframe
                title="HTML preview"
                src={previewUrl}
                sandbox="allow-same-origin"
                style={{ width: '100%', height: 380, border: 0, background: '#fff' }}
              />
            ) : (
              <span className="small muted">Preview loads when you switch tabs.</span>
            )}
          </div>
        )}
        <div className="row-between wrap" style={{ gap: 8, marginTop: 10 }}>
          <div className="row wrap" style={{ gap: 6 }}>
            {measuring ? (
              <Badge tone="plain">Measuring…</Badge>
            ) : measurement ? (
              <>
                <Badge tone="accent" icon="frame">{measurement.aspectLabel}</Badge>
                <Badge tone="plain">{measurement.cssWidth}×{measurement.cssHeight} CSS px</Badge>
              </>
            ) : (
              <Badge tone="plain">No document</Badge>
            )}
          </div>
          <span className="tiny muted row" style={{ gap: 4 }}>
            <Icon name="info" size={13} /> Aspect ratio is detected automatically
          </span>
        </div>
        {measurement?.warnings?.length ? (
          <div className="col" style={{ gap: 4, marginTop: 8 }}>
            {measurement.warnings.slice(0, 3).map((warning) => (
              <span className="tiny" key={warning} style={{ color: 'var(--warn)' }}>{warning}</span>
            ))}
          </div>
        ) : null}
      </div>
    </Card>
  );
}

export function dimensionsForLongEdge(cssWidth: number, cssHeight: number, longEdge: number) {
  const scale = longEdge / Math.max(cssWidth, cssHeight);
  return {
    width: Math.max(1, Math.round(cssWidth * scale)),
    height: Math.max(1, Math.round(cssHeight * scale)),
    scale,
  };
}
