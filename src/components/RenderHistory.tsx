import { Button, Card, CardHead } from './ui';
import { Icon } from './Icons';
import { describeRender, renderBlob, saveRender, useRenderHistory, type RenderHistoryEntry } from '../state/renderHistory';

function relativeTime(timestamp: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 60) return 'now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

function FormatIcon({ entry }: { entry: RenderHistoryEntry }) {
  if (entry.format === 'mp4') return <Icon name="film_frame" size={18} />;
  if (entry.format === 'zip') return <Icon name="layers" size={18} />;
  if (entry.format === 'eps') return <Icon name="file-eps" size={18} />;
  if (entry.format === 'svg') return <Icon name="file-svg" size={18} />;
  return <Icon name="image" size={18} />;
}

export function RenderHistory({ limit = 24 }: { limit?: number }) {
  const items = useRenderHistory((s) => s.items);
  const clear = useRenderHistory((s) => s.clear);
  if (!items.length) return null;

  return (
    <Card flush>
      <CardHead
        title="History"
        icon="clock"
        actions={
          <Button size="sm" variant="quiet" icon="trash" onClick={clear} title="Clear render history">
            Clear
          </Button>
        }
      />
      <div className="card-body">
        <div className="history-list">
          {items.slice(0, limit).map((item) => {
            const hasBlob = Boolean(renderBlob(item.id));
            return (
              <div className="history-row" key={item.id}>
                <span className="history-thumb">
                  {item.thumbnail ? <img src={item.thumbnail} alt={item.name} /> : <FormatIcon entry={item} />}
                  <span className="history-kind" aria-hidden="true">
                    <FormatIcon entry={item} />
                  </span>
                </span>
                <span className="history-body">
                  <span className="history-name truncate">{item.name}</span>
                  <span className="tiny muted truncate">
                    {describeRender(item)}
                    {item.savedTo ? ` · ${item.savedTo}` : ''}
                  </span>
                </span>
                <span className="history-time tiny muted">{relativeTime(item.createdAt)}</span>
                <Button
                  size="sm"
                  variant="quiet"
                  icon="download"
                  disabled={!hasBlob}
                  title={hasBlob ? 'Save this file' : 'Render it again to save'}
                  onClick={() => void saveRender(item)}
                >
                  Save
                </Button>
              </div>
            );
          })}
        </div>
      </div>
    </Card>
  );
}
