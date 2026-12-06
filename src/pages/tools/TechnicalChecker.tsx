import { useMemo, useState } from 'react';
import { Icon } from '../../components/Icons';
import { Badge, Button, Card, CardHead, Dropzone, PageHead } from '../../components/ui';
import { PlatformLogo } from '../../components/PlatformLogo';
import { PLATFORMS, type PlatformId } from '../../lib/platforms';
import { formatBytes } from '../../lib/platform';
import { useToolState } from '../../lib/toolMemory';
import { probeRaster, type RasterInfo, type UnknownMedia } from '../../lib/stockProbe';
import { probeVector, type VectorInfo } from '../../lib/vectorProbe';
import { stockReport, type CheckState, type PlatformFit, type StockReport } from '../../lib/stockCheck';
import { toast } from '../../state/ui';

interface Checked {
  id: string;
  name: string;
  size: number;
  report: StockReport;
}

/** Every container a contributor is likely to drag in, photo lane and vector lane. */
const CHECK_ACCEPT = '.jpg,.jpeg,.png,.webp,.tif,.tiff,.gif,.bmp,.avif,.heic,.heif,.psd,.eps,.ai,.svg,.pdf';
/** Alamy publishes the largest ceiling of the eight platforms, so nothing bigger is gradeable. */
const CHECK_MAX = 600 * 1024 * 1024;
const CHECK_STACK = 200;

const STATE_ICON: Record<CheckState, 'check_circle' | 'circle-dot' | 'circle-x' | 'circle-help'> = {
  pass: 'check_circle',
  warn: 'circle-dot',
  fail: 'circle-x',
  unknown: 'circle-help',
};

/**
 * Header bytes only: a 60 MB TIFF costs the same here as a thumbnail, and nothing
 * is decoded, repaired or normalised on the way, so the verdict describes the file
 * the contributor would actually upload.
 */
async function inspect(file: File): Promise<StockReport> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let info: RasterInfo | VectorInfo | UnknownMedia = await probeRaster(bytes);
  if (info.kind === 'unknown') info = probeVector(bytes, file.name) ?? info;
  return stockReport(info, bytes.length, file.name);
}

const verdictOf = (report: StockReport) =>
  !report.readable ? 'unknown' : report.blocked.length === report.fit.length ? 'fail' : report.ready.length ? 'pass' : report.fit.some((f) => f.state === 'warn') ? 'warn' : 'unknown';

const VERDICT_LABEL: Record<ReturnType<typeof verdictOf>, string> = {
  pass: 'ready',
  warn: 'flagged',
  fail: 'refused',
  unknown: 'unreadable',
};

/** The row word has to stay honest about why there is no verdict. */
const verdictLabel = (report: StockReport) =>
  verdictOf(report) === 'unknown' ? (report.readable ? 'to review' : 'unreadable') : VERDICT_LABEL[verdictOf(report)];

const STATE_WORD: Record<CheckState, string> = {
  pass: 'takes this file',
  warn: 'flags one thing',
  fail: 'refuses it',
  unknown: 'leaves it to a reviewer',
};

export default function TechnicalCheckerPage() {
  const [items, setItems] = useToolState<Checked[]>('checker:files', []);
  const [selected, setSelected] = useToolState<string>('checker:selected', '');
  const [open, setOpen] = useState<PlatformId | ''>('');
  const [scanning, setScanning] = useState<{ done: number; total: number } | null>(null);

  const current = items.find((item) => item.id === selected) ?? items.find((item) => item.id === items[0]?.id) ?? null;
  const fitById = useMemo(() => {
    const map = new Map<PlatformId, PlatformFit>();
    for (const row of current?.report.fit ?? []) map.set(row.id, row);
    return map;
  }, [current]);

  /** How many of the loaded files each platform would accept as they stand. */
  const folder = useMemo(() => PLATFORMS.map((platform) => {
    let ready = 0;
    let flagged = 0;
    for (const item of items) {
      const row = item.report.fit.find((f) => f.id === platform.id);
      if (row?.state === 'pass') ready += 1;
      else if (row?.state === 'warn') flagged += 1;
    }
    return { id: platform.id, name: platform.name, ready, flagged, total: items.length };
  }), [items]);

  const add = async (incoming: File[]) => {
    const room = CHECK_STACK - items.length;
    const usable = incoming.filter((file) => file.size <= CHECK_MAX);
    const tooBig = incoming.length - usable.length;
    if (tooBig) toast.error(`${tooBig} file${tooBig === 1 ? '' : 's'} skipped: over ${formatBytes(CHECK_MAX)}.`);
    if (!usable.length) return;
    if (usable.length > room) toast.error(`The stack holds ${CHECK_STACK} files, so the last ${usable.length - room} were skipped.`);
    const batch = usable.slice(0, Math.max(0, room));
    if (!batch.length) return;
    setScanning({ done: 0, total: batch.length });
    const results: Checked[] = [];
    for (let index = 0; index < batch.length; index += 1) {
      const file = batch[index];
      try {
        results.push({ id: `${file.name}-${file.size}`, name: file.name, size: file.size, report: await inspect(file) });
      } catch {
        toast.error(`${file.name} could not be opened.`);
      }
      setScanning({ done: index + 1, total: batch.length });
    }
    setScanning(null);
    if (!results.length) return;
    setItems((previous) => {
      const seen = new Set(previous.map((item) => item.id));
      const fresh = results.filter((item) => !seen.has(item.id));
      return [...previous, ...fresh];
    });
    setSelected(results[0].id);
    setOpen('');
  };

  const remove = (id: string) => {
    setItems((previous) => previous.filter((item) => item.id !== id));
    if (selected === id) setSelected('');
  };

  const clear = () => {
    setItems([]);
    setSelected('');
    setOpen('');
  };

  const counts = current?.report.checks.reduce<Record<CheckState, number>>(
    (tally, row) => ({ ...tally, [row.state]: tally[row.state] + 1 }),
    { pass: 0, warn: 0, fail: 0, unknown: 0 },
  );

  return (
    <div className="fade-in checker-page">
      <PageHead icon="gauge" title="Technical Checker" />

      <div className="tool-columns swap">
        <div className="stack">
          {items.length > 1 && (
            <Card flush>
              <CardHead
                title="As loaded"
                icon="globe"
                actions={<Badge tone="plain">{items.length} files</Badge>}
              />
              <div className="card-body">
                <div className="fit-grid">
                  {folder.map((row) => (
                    <span
                      key={row.id}
                      className={`fit-tile is-static ${row.ready === row.total ? 'is-pass' : row.ready ? 'is-warn' : row.flagged ? 'is-unknown' : 'is-fail'}`}
                      title={`${row.ready} of ${row.total} files are clean for ${row.name}${row.flagged ? `, ${row.flagged} flagged` : ''}`}
                    >
                      <PlatformLogo id={row.id} size={15} />
                      <b>{row.ready}/{row.total}</b>
                    </span>
                  ))}
                </div>
              </div>
            </Card>
          )}

          <Card flush>
            <CardHead
              title="Files"
              icon="image"
              actions={scanning
                ? <Badge tone="accent">{`Reading ${scanning.done}/${scanning.total}`}</Badge>
                : items.length ? <Badge tone="plain">{items.length}</Badge> : undefined}
            />
            <div className="card-body col" style={{ gap: 12 }}>
              <Dropzone
                accept={CHECK_ACCEPT}
                multiple
                compact
                icon="gauge"
                title={items.length ? 'Add files' : 'Drop files to check'}
                hint="JPG, PNG, WebP, TIFF, PSD, EPS, SVG, AI or PDF"
                disabled={Boolean(scanning)}
                onFiles={(files) => void add(files)}
              />

              {items.length > 0 && (
                <div className="batch-list" aria-live="polite">
                  {items.map((item) => {
                    const verdict = verdictOf(item.report);
                    return (
                      <div
                        key={item.id}
                        className={`batch-row checker-row${current?.id === item.id ? ' is-open' : ''}`}
                        role="button"
                        tabIndex={0}
                        onClick={() => { setSelected(item.id); setOpen(''); }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setSelected(item.id);
                            setOpen('');
                          }
                        }}
                      >
                        <span className={`batch-dot is-${verdict === 'pass' ? 'done' : verdict === 'fail' ? 'failed' : verdict === 'warn' ? 'warn' : 'unknown'}`} aria-hidden="true" />
                        <div className="batch-meta">
                          <span className="batch-name truncate" title={item.report.headline}>{item.name}</span>
                          <span className="tiny muted">{formatBytes(item.size)} · {verdictLabel(item.report)} · {item.report.readable ? `${item.report.ready.length} of ${item.report.fit.length} platforms` : 'not an image or a vector file'}</span>
                        </div>
                        <Button size="sm" variant="quiet" icon="x" aria-label={`Remove ${item.name}`} title="Remove" onClick={(event) => { event.stopPropagation(); remove(item.id); }} />
                      </div>
                    );
                  })}
                </div>
              )}

              {items.length > 0 && (
                <div className="row wrap" style={{ gap: 8 }}>
                  <span className="spacer" />
                  <Button size="sm" variant="quiet" icon="trash" disabled={Boolean(scanning)} onClick={clear}>Clear</Button>
                </div>
              )}
            </div>
          </Card>
        </div>

        <div className="stack">
          {!current ? (
            <Card flush>
              <div className="card-body">
                <p className="small muted">
                  Nothing is uploaded or decoded. Sizes, colours, profiles and paths are read from the file header,
                  then measured against the rules each platform publishes.
                </p>
              </div>
            </Card>
          ) : (
            <>
              <Card flush>
                <CardHead
                  title={current.name}
                  icon="file"
                  actions={<Badge tone={current.report.readable ? current.report.blocked.length === current.report.fit.length ? 'danger' : current.report.ready.length ? 'ok' : 'warn' : 'plain'}>
                    {current.report.readable ? `${current.report.ready.length} ready` : 'no platform reads this'}
                  </Badge>}
                />
                <div className="card-body col" style={{ gap: 14 }}>
                  <div className="fit-grid">
                    {current.report.fit.map((row) => (
                      <button
                        key={row.id}
                        type="button"
                        className={`fit-tile is-${row.state}${open === row.id ? ' is-open' : ''}`}
                        aria-pressed={open === row.id}
                        title={row.reasons.length ? row.reasons.join(' / ') : row.notes.length ? row.notes[0] : `${row.name} takes this file`}
                        onClick={() => setOpen(open === row.id ? '' : row.id)}
                      >
                        <PlatformLogo id={row.id} size={15} />
                        <Icon name={STATE_ICON[row.state]} size={13} />
                      </button>
                    ))}
                  </div>

                  {open && fitById.get(open) && (
                    <div className="fit-detail">
                      <div className="row" style={{ gap: 6 }}>
                        <PlatformLogo id={open} size={14} />
                        <span className={`tiny state-${fitById.get(open)!.state}`}>{STATE_WORD[fitById.get(open)!.state]}</span>
                      </div>
                      {fitById.get(open)!.reasons.map((reason) => (
                        <p key={reason} className="fit-line is-reason"><Icon name="circle-x" size={12} />{reason}</p>
                      ))}
                      {fitById.get(open)!.notes.map((note) => (
                        <p key={note} className="fit-line is-note"><Icon name="info" size={12} />{note}</p>
                      ))}
                      {!fitById.get(open)!.reasons.length && !fitById.get(open)!.notes.length && (
                        <p className="fit-line is-note"><Icon name="check_circle" size={12} />Nothing in the header argues against this platform.</p>
                      )}
                    </div>
                  )}

                  {counts && (counts.fail || counts.warn || counts.unknown) > 0 && (
                    <div className="checker-tally">
                      {counts.fail > 0 && <span className="tally-chip is-fail"><Icon name="circle-x" size={11} />{counts.fail} to fix</span>}
                      {counts.warn > 0 && <span className="tally-chip is-warn"><Icon name="circle-dot" size={11} />{counts.warn} to review</span>}
                      {counts.unknown > 0 && <span className="tally-chip is-unknown"><Icon name="circle-help" size={11} />{counts.unknown} not readable</span>}
                    </div>
                  )}
                </div>
              </Card>

              <Card flush>
                <CardHead title="File header" icon="list" />
                <div className="card-body check-list">
                  {current.report.checks.map((row) => (
                    <div key={row.id} className={`check-item is-${row.state}`}>
                      <div className="check-line" title={row.platforms.length ? `Applies to ${row.platforms.length} platform${row.platforms.length === 1 ? '' : 's'}` : undefined}>
                        <Icon name={STATE_ICON[row.state]} size={14} />
                        <span className="check-label">{row.label}</span>
                        <span className="spacer" />
                        <b className="check-value">{row.value}</b>
                      </div>
                      {row.state !== 'pass' && <p className="check-why">{row.rule}</p>}
                    </div>
                  ))}
                </div>
              </Card>

              <Card flush>
                <CardHead title="A reviewer still decides" icon="info" />
                <div className="card-body col" style={{ gap: 8 }}>
                  {current.report.caveats.map((caveat) => (
                    <p key={caveat} className="fit-line is-note"><Icon name="dot" size={11} />{caveat}</p>
                  ))}
                </div>
              </Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
