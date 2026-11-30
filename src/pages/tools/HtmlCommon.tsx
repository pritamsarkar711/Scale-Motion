import { useEffect, useRef, useState } from 'react';
import { Badge, Button, Card, CardHead, Dropzone, Notice, Segmented, TextArea } from '../../components/ui';
import { HTML_SAMPLE, buildHtmlPreview, measureHtml, type HtmlMeasurement } from '../../engine/html';
import { toast } from '../../state/ui';

export function useHtmlMeasurement(html: string) {
  const [state, setState] = useState<{ measuring: boolean; measurement: HtmlMeasurement | null; error: string | null }>({
    measuring: false,
    measurement: null,
    error: null,
  });
  const timer = useRef<number | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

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
        if (!mounted.current) return;
        setState({ measuring: false, measurement, error: null });
      } catch (error) {
        if (!mounted.current) return;
        setState({ measuring: false, measurement: null, error: error instanceof Error ? error.message : 'Measurement failed' });
      }
    }, 650);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [html]);

  return state;
}

function HtmlFramePreview({ url, measurement }: { url: string | null; measurement: HtmlMeasurement | null }) {
  const host = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setAvailable(entry.contentRect.width);
    });
    observer.observe(element);
    setAvailable(element.clientWidth);
    return () => observer.disconnect();
  }, []);

  const scale = measurement && available > 0
    ? Math.min(available / measurement.cssWidth, 560 / measurement.cssHeight)
    : 0;

  return (
    <div className="html-frame" ref={host} style={{ minHeight: measurement ? undefined : 260 }}>
      {url && measurement && scale > 0 ? (
        <div
          className="html-frame-stage"
          style={{ width: Math.max(1, measurement.cssWidth * scale), height: Math.max(1, measurement.cssHeight * scale) }}
        >
          <div
            className="html-frame-inner"
            style={{ width: measurement.cssWidth, height: measurement.cssHeight, transform: `scale(${scale})` }}
          >
            <iframe
              title="HTML preview"
              src={url}
              sandbox="allow-same-origin"
              scrolling="no"
              style={{
                width: measurement.layoutWidth,
                height: Math.max(900, measurement.layoutHeight, measurement.offsetY + measurement.cssHeight),
                transform: `translate(${-measurement.offsetX}px, ${-measurement.offsetY}px)`,
                overflow: 'hidden',
              }}
            />
          </div>
        </div>
      ) : (
        <span className="small muted">{url ? 'Reading the frame…' : 'Preview loads when you switch tabs.'}</span>
      )}
    </div>
  );
}

export function HtmlSourceCard({
  html,
  onChange,
  measurement,
  measuring,
  error,
}: {
  html: string;
  onChange: (value: string) => void;
  measurement: HtmlMeasurement | null;
  measuring: boolean;
  error?: string | null;
}) {
  const [tab, setTab] = useState<'code' | 'preview'>('code');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (tab !== 'preview') return;
    setPreviewUrl(null);
    let live = true;
    let url: string | null = null;
    void buildHtmlPreview(html || '<p></p>')
      .then((documentText) => {
        if (!live) return;
        url = URL.createObjectURL(new Blob([documentText], { type: 'text/html' }));
        setPreviewUrl((old) => {
          if (old) URL.revokeObjectURL(old);
          return url;
        });
      })
      .catch(() => setPreviewUrl(null));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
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
          <HtmlFramePreview url={previewUrl} measurement={measurement} />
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
        </div>
        {error ? (
          <Notice tone="danger" icon="circle-x" style={{ marginTop: 10 }}>
            {error}
          </Notice>
        ) : null}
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
