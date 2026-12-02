import { useEffect } from 'react';
import { Field, IconButton } from './ui';
import { Icon } from './Icons';
import { useOutputFolder } from '../state/outputFolder';
import { toast } from '../state/ui';

export function OutputFolderField({ label = 'Save to', compact = false }: { label?: string; compact?: boolean }) {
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

  const row = (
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
  );
  if (compact) {
    return (
      <div className="col" style={{ gap: 4 }}>
        {row}
        {error && <span className="tiny" style={{ color: 'var(--danger)' }}>{error}</span>}
      </div>
    );
  }
  return (
    <Field label={label}>
      {row}
      {error && <span className="tiny" style={{ color: 'var(--danger)' }}>{error}</span>}
    </Field>
  );
}
