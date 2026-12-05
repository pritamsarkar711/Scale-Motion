import { Badge, Button, Card, CardHead, Dropzone, PageHead, Switch } from '../../components/ui';
import { OutputFolderField } from '../../components/OutputFolderField';
import { RunPanel, useTask } from '../../components/toolkit';
import { buildPsd, psdSupported, type PsdSource } from '../../engine/psd';
import { ctx2d, decodeImage, makeCanvas, slugName } from '../../engine/image';
import { releaseCanvas } from '../../engine/performance';
import { formatBytes, saveBlob } from '../../lib/platform';
import { saveBlobToFolder } from '../../lib/outputFolder';
import { currentOutputFolder } from '../../state/outputFolder';
import { useToolState } from '../../lib/toolMemory';
import { toast } from '../../state/ui';

interface StackFile {
  id: string;
  name: string;
  size: number;
  file: File;
  /** Preview of the same file, released when the row leaves the stack. */
  url: string;
}

const PSD_ACCEPT = '.png,.jpg,.jpeg,image/png,image/jpeg';
/** Every layer is kept whole, so the stack is capped instead of the bytes. */
const PSD_MAX = 20;

export default function PngToPsdPage() {
  const [stack, setStack] = useToolState<StackFile[]>('psd:files', []);
  const [merged, setMerged] = useToolState<boolean>('psd:flatten', false);
  const task = useTask('png-to-psd');

  // The stack survives navigation on purpose, so a preview URL is released when its
  // row is removed or cleared, never on unmount.
  const add = (incoming: File[]) => {
    const accepted = incoming.filter((file) => psdSupported(file.type) || /\.(png|jpe?g)$/i.test(file.name));
    const refused = incoming.length - accepted.length;
    if (refused) toast.error(`${refused} file${refused === 1 ? '' : 's'} skipped: PNG and JPG only.`);
    if (!accepted.length) return;
    setStack((current) => {
      const seen = new Set(current.map((item) => item.id));
      const fresh = accepted.filter((file) => !seen.has(`${file.name}-${file.size}`));
      const room = PSD_MAX - current.length;
      if (room <= 0) {
        toast.error(`The stack holds ${PSD_MAX} images. Save or clear some first.`);
        return current;
      }
      if (fresh.length > room) toast.error(`Only the first ${room} of ${fresh.length} images fit in the stack.`);
      return [
        ...current,
        ...fresh.slice(0, Math.max(0, room)).map<StackFile>((file) => ({
          id: `${file.name}-${file.size}`,
          name: file.name,
          size: file.size,
          file,
          url: URL.createObjectURL(file),
        })),
      ];
    });
  };

  const remove = (id: string) => {
    setStack((current) => {
      const gone = current.find((item) => item.id === id);
      if (gone) URL.revokeObjectURL(gone.url);
      return current.filter((item) => item.id !== id);
    });
  };

  const clear = () => {
    task.cancel();
    for (const item of stack) URL.revokeObjectURL(item.url);
    setStack([]);
  };

  const convert = () => {
    if (!stack.length) return;
    void task.run(async (report, signal) => {
      const sources: PsdSource[] = [];
      const made: HTMLCanvasElement[] = [];
      try {
        for (let index = 0; index < stack.length; index++) {
          if (signal.aborted) return;
          report(Math.round(((index + 1) / stack.length) * 70), 'Reading images');
          const image = await decodeImage(stack[index].file, stack[index].name);
          const canvas = makeCanvas(image.width, image.height);
          ctx2d(canvas).drawImage(image.bitmap, 0, 0);
          image.bitmap.close();
          made.push(canvas);
          sources.push({ name: stack[index].name, canvas });
        }
        report(80, 'Writing PSD');
        const blob = await buildPsd(sources, { flatten: merged });
        if (signal.aborted) return;
        report(92, 'Saving');
        const name = slugName(stack[0].name, 'psd', 'psd');
        const folder = currentOutputFolder();
        const written: { canceled?: boolean; name?: string } = folder
          ? { name: (await saveBlobToFolder(folder, blob, name)).name }
          : await saveBlob(blob, name, [{ name: 'PSD', extensions: ['psd'] }]);
        if (!written.canceled) toast.ok(`Saved ${written.name ?? name}`);
        report(100, 'Done');
      } finally {
        releaseCanvas(...made);
      }
    });
  };

  return (
    <div className="fade-in upscale-page">
      <PageHead icon="layers" title="PNG to PSD" />

      <div className="tool-columns swap">
        <div className="stack">
          <Card flush>
            <CardHead
              title="Images"
              icon="image"
              actions={stack.length ? <Badge tone="ok">{stack.length}</Badge> : undefined}
            />
            <div className="card-body col" style={{ gap: 12 }}>
              <Dropzone
                accept={PSD_ACCEPT}
                multiple
                compact
                icon="layers"
                title={stack.length ? 'Add images' : 'Drop images'}
                hint={`PNG or JPG · up to ${PSD_MAX}`}
                disabled={task.state.busy}
                onFiles={add}
              />

              {stack.length > 0 && (
                <div className="batch-list" aria-live="polite">
                  {stack.map((item, index) => (
                    <div key={item.id} className="batch-row is-queued">
                      <span className="batch-dot is-queued" aria-hidden="true" />
                      <img className="batch-thumb" src={item.url} alt="" loading="lazy" />
                      <div className="batch-meta">
                        <span className="batch-name truncate" title={item.name}>{item.name}</span>
                        <span className="tiny muted">{index + 1}. {formatBytes(item.size)}</span>
                      </div>
                      <Button
                        size="sm"
                        variant="quiet"
                        icon="x"
                        aria-label={`Remove ${item.name}`}
                        title="Remove"
                        disabled={task.state.busy}
                        onClick={() => remove(item.id)}
                      />
                    </div>
                  ))}
                </div>
              )}

              {stack.length > 1 && !merged && (
                <div className="tiny muted">First image is the bottom layer.</div>
              )}

              {stack.length > 0 && (
                <div className="row wrap" style={{ gap: 8 }}>
                  <span className="spacer" />
                  <Button size="sm" variant="quiet" icon="trash" disabled={task.state.busy} onClick={clear}>
                    Clear
                  </Button>
                </div>
              )}
            </div>
          </Card>
        </div>

        <div className="stack">
          <Card flush>
            <CardHead title="Output" icon="sliders" />
            <div className="card-body col" style={{ gap: 12 }}>
              <Switch
                checked={merged}
                onChange={setMerged}
                icon="layers"
                label={merged ? 'Flatten into one' : 'Layers per file'}
                disabled={task.state.busy}
              />
              <OutputFolderField compact />
              <RunPanel
                tool="png-to-psd"
                busy={task.state.busy}
                progress={task.state.progress}
                stage={task.state.stage}
                detail={task.state.detail}
                error={task.state.error}
                warnings={task.state.warnings}
                onRun={convert}
                onCancel={task.cancel}
                label="Convert"
                icon="download"
                disabled={!stack.length}
              />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
