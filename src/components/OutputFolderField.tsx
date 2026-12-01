import { useEffect } from 'react';
import { Field, IconButton } from './ui';
import { Icon } from './Icons';
import { useOutputFolder } from '../state/outputFolder';
import { toast } from '../state/ui';

export function OutputFolderField({ label = 'Save to' }: { label?: string }) {
  const folder = useOutputFolder((s) => s.folder);
  const supported = useOutputFolder((s) => s.supported);
  const error = useOutputFolder((s) => s.error);
  const init = useOutputFolder((s) => s.init);
  const choose = useOutputFolder((s) => s.choose);
  const clear = useOutputFolder((s) => s.clear);

  useEffect(() => {
    void init();
  }, [init]);

  const pick = async () => {
    const next = await choose();
    if (!next && supported) toast.info('Finish choosing the folder in the new window.');
  };

  return (
    <Field label={label}>
      <div className="folder-row">
        <button
          type="button"
          className="folder-select"
          onClick={() => void pick()}
          disabled={!supported}
          title={supported ? 'Choose where rendered files are saved' : 'Folder selection is unavailable in this browser'}
        >
          <Icon name="folder" size={17} />
          <span className="strong truncate">{folder?.name ?? (supported ? 'Choose Folder' : 'Downloads')}</span>
          <Icon name="chevron-right" size={14} />
        </button>
        {folder && (
          <IconButton
            size="sm"
            variant="quiet"
            icon="x"
            label="Clear output folder"
            onClick={() => void clear()}
          />
        )}
      </div>
      {error && <span className="tiny" style={{ color: 'var(--danger)' }}>{error}</span>}
    </Field>
  );
}
