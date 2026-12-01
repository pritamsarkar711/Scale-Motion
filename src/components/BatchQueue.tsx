import { Badge, Button, Card, CardHead, Dropzone, Progress } from './ui';
import { formatBytes } from '../lib/platform';
import type { IconName } from './Icons';

export type BatchState = 'queued' | 'working' | 'done' | 'failed';

export interface BatchItemView {
  id: string;
  name: string;
  size: number;
  state: BatchState;
  progress: number;
  note?: string;
  outputSize?: number;
  savedTo?: string;
}

export interface BatchQueueProps {
  title: string;
  icon: IconName;
  accept: string;
  items: BatchItemView[];
  busy: boolean;
  onFiles: (files: File[]) => void;
  onRun: () => void;
  onClear: () => void;
  onRemove: (id: string) => void;
  onSave: (id: string) => void;
  onSaveAll?: () => void;
  runLabel?: string;
  doneLabel?: string;
  hint?: string;
  /** Noun used by the drop zone copy, e.g. "videos". */
  itemNoun?: string;
  max?: number;
  disabled?: boolean;
}

const STATE_LABEL: Record<BatchState, string> = {
  queued: 'Queued',
  working: 'Working',
  done: 'Done',
  failed: 'Failed',
};

/**
 * Shared batch tray for raster tools. It deliberately stores only File and
 * Blob handles, never decoded bitmaps: the worker decodes one image at a time
 * and closes it before the next item starts.
 */
export function BatchQueue({
  title,
  icon,
  accept,
  items,
  busy,
  onFiles,
  onRun,
  onClear,
  onRemove,
  onSave,
  onSaveAll,
  runLabel = 'Process batch',
  doneLabel,
  hint,
  itemNoun = 'images',
  max = 50,
  disabled,
}: BatchQueueProps) {
  const done = items.filter((item) => item.state === 'done').length;
  const failed = items.filter((item) => item.state === 'failed').length;
  const queued = items.filter((item) => item.state === 'queued').length;

  return (
    <Card flush>
      <CardHead
        title={title}
        icon={icon}
        actions={
          <Badge tone={done ? 'ok' : 'plain'}>
            {done}/{items.length}
          </Badge>
        }
      />
      <div className="card-body col" style={{ gap: 12 }}>
        <Dropzone
          accept={accept}
          title={items.length ? `Add ${itemNoun}` : `Drop ${itemNoun}`}
          hint={`Up to ${max} files`}
          icon="layers"
          multiple
          compact
          disabled={busy || disabled}
          onFiles={onFiles}
        />

        {items.length > 0 && (
          <div className="batch-list" aria-live="polite">
            {items.map((item) => (
              <div key={item.id} className={`batch-row is-${item.state}`}>
                <span className={`batch-dot is-${item.state}`} aria-hidden="true" />
                <div className="batch-meta">
                  <span className="batch-name truncate" title={item.name}>{item.name}</span>
                  {item.state === 'working' ? (
                    <Progress value={item.progress} label={item.note || 'Working'} />
                  ) : (
                    <span className="tiny muted">
                      {item.state === 'done'
                        ? `${STATE_LABEL.done} · ${formatBytes(item.outputSize ?? item.size)}`
                        : item.state === 'failed'
                          ? item.note || 'Failed'
                          : `${STATE_LABEL.queued} · ${formatBytes(item.size)}`}
                    </span>
                  )}
                </div>
                {item.state === 'done' ? (
                  <Button size="sm" variant="quiet" icon="download" aria-label={`Save ${item.name}`} title={item.savedTo ? `Saved to ${item.savedTo}` : 'Save this file'} onClick={() => onSave(item.id)} />
                ) : (
                  <Button
                    size="sm"
                    variant="quiet"
                    icon="x"
                    aria-label={`Remove ${item.name}`}
                    title="Remove"
                    disabled={busy}
                    onClick={() => onRemove(item.id)}
                  />
                )}
              </div>
            ))}
          </div>
        )}

        {items.length > 0 && (
          <div className="row wrap" style={{ gap: 8 }}>
            <Button
              variant="primary"
              icon="play"
              loading={busy}
              disabled={busy || disabled || queued + failed === 0}
              onClick={onRun}
            >
              {busy ? 'Processing…' : `${runLabel}${queued + failed ? ` · ${queued + failed}` : ''}`}
            </Button>
            {onSaveAll && done > 0 && (
              <Button variant="default" icon="download" disabled={busy} onClick={onSaveAll}>
                {doneLabel ?? `Save all · ${done}`}
              </Button>
            )}
            <span className="spacer" />
            {failed > 0 && <span className="tiny" style={{ color: 'var(--danger)' }}>{failed} failed</span>}
            <Button size="sm" variant="quiet" icon="trash" disabled={busy} onClick={onClear}>
              Clear
            </Button>
          </div>
        )}

        {hint && <p className="tiny muted" style={{ margin: 0 }}>{hint}</p>}
      </div>
    </Card>
  );
}
