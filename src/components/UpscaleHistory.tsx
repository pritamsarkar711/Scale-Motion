import { Button, Card, CardHead } from './ui';
import { Icon } from './Icons';
import { formatBytes } from '../lib/platform';
import { useUpscaleHistory } from '../state/upscaleHistory';

function relativeTime(timestamp: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 60) return 'now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

export function UpscaleHistory() {
  const items = useUpscaleHistory((s) => s.items);
  const clear = useUpscaleHistory((s) => s.clear);
  if (!items.length) return null;

  return (
    <Card flush>
      <CardHead
        title="History"
        icon="clock"
        actions={
          <Button size="sm" variant="quiet" icon="trash" onClick={clear} title="Clear history">
            Clear
          </Button>
        }
      />
      <div className="card-body">
        <div className="history-list">
          {items.map((item) => {
            const kindLabel = item.kind === 'image' ? 'Image' : 'Video';
            return (
              <div className="history-row" key={item.id}>
                <span className="history-thumb">
                  {item.thumbnail ? (
                    <img src={item.thumbnail} alt={item.sourceName} />
                  ) : (
                    <Icon name={item.kind === 'image' ? 'image' : 'video-upscale'} size={18} />
                  )}
                  <span className="history-kind" aria-hidden="true">
                    <Icon name={item.kind === 'image' ? 'image' : 'video-upscale'} size={11} />
                  </span>
                </span>
                <span className="history-body">
                  <span className="history-name truncate">{item.name}</span>
                  <span className="tiny muted truncate">
                    {kindLabel} · {item.modelName} · {formatBytes(item.size)}
                  </span>
                </span>
                <span className="history-time tiny muted">{relativeTime(item.createdAt)}</span>
              </div>
            );
          })}
        </div>
      </div>
    </Card>
  );
}
