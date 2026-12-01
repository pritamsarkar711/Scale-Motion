import { Button, Card, CardHead, PageHead, Progress } from '../../components/ui';
import { Icon } from '../../components/Icons';
import { formatBytes } from '../../lib/platform';
import { CONVERT_TARGETS, useConverterSession, type ConvertTarget } from '../../state/converterSession';

export default function ImageConverterPage() {
  const files = useConverterSession((s) => s.files);
  const target = useConverterSession((s) => s.target);
  const busy = useConverterSession((s) => s.busy);
  const progress = useConverterSession((s) => s.progress);
  const results = useConverterSession((s) => s.results);
  const setTarget = useConverterSession((s) => s.setTarget);
  const add = useConverterSession((s) => s.add);
  const remove = useConverterSession((s) => s.remove);
  const clear = useConverterSession((s) => s.clear);
  const convert = useConverterSession((s) => s.convert);
  const save = useConverterSession((s) => s.save);
  const totalBefore = results.reduce((sum, item) => sum + item.original, 0);
  const totalAfter = results.reduce((sum, item) => sum + item.size, 0);

  return (
    <div className="fade-in upscale-page">
      <PageHead
        icon="refresh"
        title="Image Converter"
        actions={
          files.length ? (
            <Button size="sm" variant="quiet" icon="x" disabled={busy} onClick={clear}>
              Clear
            </Button>
          ) : undefined
        }
      />

      <div className="stack">
        <Card flush>
          <CardHead
            title="Images"
            icon="image"
            actions={<span className="small muted">{files.length} selected</span>}
          />
          <div className="card-body col" style={{ gap: 10 }}>
            <label
              className="drop-zone"
              style={{ cursor: 'pointer' }}
              onDragOver={(event) => { event.preventDefault(); }}
              onDrop={(event) => { event.preventDefault(); add(event.dataTransfer.files); }}
            >
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                multiple
                hidden
                onChange={(event) => {
                  if (event.target.files) add(event.target.files);
                  event.target.value = '';
                }}
              />
              <span className="drop-zone-icon"><Icon name="image" size={22} /></span>
              <span className="strong">Choose images</span>
              <span className="small muted">or drop them here</span>
            </label>
            {files.length > 0 && (
              <div className="rows">
                {files.map((file) => (
                  <div className="row-item" key={`${file.name}-${file.size}`}>
                    <span className="row-icon"><span className="small strong">{file.name.split('.').pop()?.toUpperCase()}</span></span>
                    <div className="row-main">
                      <span className="row-title truncate">{file.name}</span>
                      <span className="row-sub">{formatBytes(file.size)}</span>
                    </div>
                    <Button size="sm" variant="quiet" icon="x" disabled={busy} onClick={() => remove(file)}>
                      Remove
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>

        <Card flush>
          <CardHead title="Output" icon="sliders" />
          <div className="card-body col" style={{ gap: 12 }}>
            <div className="format-picker" role="group" aria-label="Output format">
              {CONVERT_TARGETS.map((entry) => (
                <button
                  key={entry.value}
                  type="button"
                  className={`format-option${target === entry.value ? ' is-active' : ''}`}
                  aria-pressed={target === entry.value}
                  disabled={busy}
                  onClick={() => setTarget(entry.value as ConvertTarget)}
                >
                  <Icon name={entry.icon} size={17} />
                  <span>{entry.label}</span>
                </button>
              ))}
            </div>
            {busy && <Progress value={progress} label={`Converting ${Math.round(progress)}%`} />}
            <Button variant="primary" icon="refresh" block loading={busy} disabled={!files.length} onClick={() => void convert()}>
              Convert {files.length > 1 ? `${files.length} images` : 'image'}
            </Button>
          </div>
        </Card>

        {results.length > 0 && (
          <Card flush>
            <CardHead
              title="Converted"
              icon="download"
              actions={<span className="small muted">{formatBytes(totalBefore)} → {formatBytes(totalAfter)}</span>}
            />
            <div className="rows">
              {results.map((item) => (
                <div className="row-item" key={item.name}>
                  <div className="row-main">
                    <span className="row-title truncate">{item.name}</span>
                    <span className="row-sub">{item.width}×{item.height} · {formatBytes(item.size)}</span>
                  </div>
                  <Button size="sm" icon="download" onClick={() => void save(item)}>
                    Save
                  </Button>
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
