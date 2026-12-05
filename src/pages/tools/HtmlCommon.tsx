import { useEffect, useRef, useState } from 'react';
import { Button, Card, CardHead, Dropzone, IconButton, Notice, Segmented, TextArea } from '../../components/ui';
import { Icon, type IconName } from '../../components/Icons';
import { HTML_SAMPLE, buildHtmlPreview, measureHtml, type HtmlMeasurement } from '../../engine/html';
import { toast } from '../../state/ui';
import type { ToolId } from '../../lib/tools';

/** Hard ceiling on a measurement so a stuck page reports a failure instead of measuring forever. */
const MEASURE_TIMEOUT_MS = 30000;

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
        const measurement = await Promise.race([
          measureHtml(html),
          new Promise<never>((_resolve, reject) => {
            window.setTimeout(
              () => reject(new Error('This page took too long to measure. Try a simpler document, or render it from a file instead.')),
              MEASURE_TIMEOUT_MS,
            );
          }),
        ]);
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

export interface HtmlFrameOption {
  id: string;
  label: string;
  icon: IconName;
  width?: number;
  height?: number;
}

export const HTML_FRAMES: HtmlFrameOption[] = [
  { id: 'auto', label: 'Auto', icon: 'frame' },
  { id: '16:9', label: '16:9', icon: 'landscape', width: 16, height: 9 },
  { id: '9:16', label: '9:16', icon: 'portrait', width: 9, height: 16 },
  { id: '1:1', label: '1:1', icon: 'square', width: 1, height: 1 },
  { id: '4:5', label: '4:5', icon: 'portrait', width: 4, height: 5 },
  { id: '4:3', label: '4:3', icon: 'landscape', width: 4, height: 3 },
  { id: '3:2', label: '3:2', icon: 'landscape', width: 3, height: 2 },
  { id: '21:9', label: '21:9', icon: 'crop', width: 21, height: 9 },
];

export function frameOption(id: string): HtmlFrameOption | undefined {
  return HTML_FRAMES.find((entry) => entry.id === id);
}

/** Aspect picker with a glyph on every option (native selects cannot). */
export function FramePicker({
  value,
  onChange,
  tool,
}: {
  value: string;
  onChange: (value: string) => void;
  tool?: ToolId;
}) {
  const [open, setOpen] = useState(false);
  const [openUp, setOpenUp] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const active = frameOption(value) ?? HTML_FRAMES[0];

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <div className={open ? 'model-dropdown is-open' : 'model-dropdown'} ref={root} data-tool={tool}>
      <button
        type="button"
        className="model-dropdown-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Frame"
        onClick={() => {
          if (!open) {
            const rect = root.current?.getBoundingClientRect();
            setOpenUp(Boolean(rect && window.innerHeight - rect.bottom < 348 && rect.top > 348));
          }
          setOpen((current) => !current);
        }}
      >
        <span className="frame-mark"><Icon name={active.icon} size={17} /></span>
        <span className="model-dropdown-title">{active.label}</span>
        <Icon name="chevron-down" size={15} />
      </button>
      {open && (
        <div className={openUp ? 'model-dropdown-menu is-up' : 'model-dropdown-menu'} role="listbox" aria-label="Frame">
          {HTML_FRAMES.map((entry) => (
            <button
              type="button"
              key={entry.id}
              role="option"
              aria-selected={entry.id === value}
              className={entry.id === value ? 'model-dropdown-option is-selected' : 'model-dropdown-option'}
              onClick={() => {
                onChange(entry.id);
                setOpen(false);
              }}
            >
              <span className="frame-mark"><Icon name={entry.icon} size={16} /></span>
              <span className="model-dropdown-name">{entry.label}</span>
              {entry.id === value && <Icon name="check" size={14} className="model-ready" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function HtmlFramePreview({
  documentText,
  measurement,
  error,
}: {
  documentText: string | null;
  measurement: HtmlMeasurement | null;
  error: string | null;
}) {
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

  // Fitting the width and scrolling beats fitting the whole page: a tall
  // document scaled to 560px of height is an unreadable sliver of pixels.
  const scale = measurement && available > 0 ? available / measurement.cssWidth : 0;
  const full = measurement ? measurement.cssHeight * scale : 0;
  const visible = Math.min(full, 620);

  return (
    <div className="html-frame" ref={host} style={{ minHeight: measurement ? undefined : 260 }}>
      {measurement && documentText && scale > 0 ? (
        <div
          style={{
            width: Math.min(Math.max(1, Math.round(measurement.cssWidth * scale)), available),
            height: Math.max(1, Math.round(visible)),
            overflowY: full > visible + 1 ? 'auto' : 'hidden',
            overflowX: 'hidden',
          }}
        >
          <div
            className="html-frame-stage"
            style={{ width: Math.max(1, measurement.cssWidth * scale), height: Math.max(1, full) }}
          >
            <div
              className="html-frame-inner"
              style={{ width: measurement.cssWidth, height: measurement.cssHeight, transform: `scale(${scale})` }}
            >
              <iframe
                title="HTML preview"
                srcDoc={documentText}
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
        </div>
      ) : (
        <span className="small muted" style={{ padding: 12 }}>
          {error ?? 'Reading the frame…'}
        </span>
      )}
    </div>
  );
}

export function HtmlSourceCard({
  html,
  onChange,
  measurement,
  error,
  onClear,
}: {
  html: string;
  onChange: (value: string) => void;
  measurement: HtmlMeasurement | null;
  measuring: boolean;
  error?: string | null;
  onClear?: () => void;
}) {
  const [tab, setTab] = useState<'code' | 'preview'>('code');
  const [previewDoc, setPreviewDoc] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    if (tab !== 'preview') return;
    setPreviewDoc(null);
    setPreviewError(null);
    let live = true;
    void buildHtmlPreview(html || '<p></p>')
      .then((documentText) => {
        if (live) setPreviewDoc(documentText);
      })
      .catch((buildError: unknown) => {
        if (!live) return;
        setPreviewDoc(null);
        setPreviewError(buildError instanceof Error ? buildError.message : 'The preview could not be built.');
      });
    return () => {
      live = false;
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
            {onClear && <IconButton size="sm" variant="quiet" icon="x" label="Clear" onClick={onClear} />}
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
          <HtmlFramePreview
            documentText={previewDoc}
            measurement={measurement}
            error={previewError ?? (measurement ? null : (error ?? null))}
          />
        )}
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
