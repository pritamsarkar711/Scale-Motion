import { Card, CardHead, PageHead } from '../../components/ui';
import { Icon } from '../../components/Icons';
import { QualityControl } from '../../components/toolkit';
import { formatBytes } from '../../lib/platform';
import { BatchQueue, type BatchItemView } from '../../components/BatchQueue';
import {
  CONVERT_ACCEPT,
  CONVERT_MAX,
  CONVERT_TARGETS,
  useConverterSession,
  type ConvertTarget,
} from '../../state/converterSession';

export default function ImageConverterPage() {
  const items = useConverterSession((s) => s.items);
  const target = useConverterSession((s) => s.target);
  const busy = useConverterSession((s) => s.busy);
  const progress = useConverterSession((s) => s.progress);
  const setTarget = useConverterSession((s) => s.setTarget);
  const add = useConverterSession((s) => s.add);
  const remove = useConverterSession((s) => s.remove);
  const clear = useConverterSession((s) => s.clear);
  const convert = useConverterSession((s) => s.convert);
  const save = useConverterSession((s) => s.save);
  const saveAll = useConverterSession((s) => s.saveAll);
  const converted = items.filter((item) => item.out);
  const totalBefore = converted.reduce((sum, item) => sum + (item.out?.original ?? 0), 0);
  const totalAfter = converted.reduce((sum, item) => sum + (item.out?.size ?? 0), 0);
  const views: BatchItemView[] = items.map((item) => ({
    id: item.id,
    name: item.name,
    size: item.size,
    file: item.file,
    state: item.state,
    progress: item.state === 'working' ? progress : 0,
    note: item.note,
    outputSize: item.out?.size,
    savedTo: item.out?.savedTo,
  }));

  return (
    <div className="fade-in upscale-page">
      <PageHead
        icon="refresh"
        title="Image Converter"
        actions={
          converted.length ? (
            <span className="small muted">{formatBytes(totalBefore)} → {formatBytes(totalAfter)}</span>
          ) : undefined
        }
      />

      <div className="tool-columns swap">
        <div className="stack">
        <BatchQueue
          title="Images"
          icon="image"
          accept={CONVERT_ACCEPT}
          items={views}
          busy={busy}
          itemNoun="images"
          max={CONVERT_MAX}
          onFiles={add}
          onRun={() => void convert()}
          onClear={clear}
          onRemove={remove}
          onSave={(id) => void save(id)}
          onSaveAll={() => void saveAll()}
          runLabel="Convert"
        />

        </div>

        <div className="stack">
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
            {/* JPG has no alpha channel at all, so this is a property of the format
                rather than a guess about a particular file. */}
            {target === 'jpeg' && <span className="small muted">JPG cannot hold transparency; the background becomes white.</span>}
            {target !== 'png' && <QualityControl label="Quality" />}
          </div>
        </Card>
        </div>
      </div>
    </div>
  );
}
