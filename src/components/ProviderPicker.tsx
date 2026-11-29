import { Badge } from './ui';
import { Icon } from './Icons';
import { BrandLogo } from './brand/BrandLogo';
import type { ProviderConfig } from '../lib/providers';

interface ProviderPickerProps {
  providers: ProviderConfig[];
  value: string;
  onChange: (id: string) => void;
  isLocked?: (provider: ProviderConfig) => boolean;
}

/** Dropdown that keeps the vendor mark visible before every provider name. */
export function ProviderPicker({ providers, value, onChange, isLocked }: ProviderPickerProps) {
  const active = providers.find((provider) => provider.id === value) ?? providers[0];
  if (!active) return null;

  return (
    <details className="provider-picker">
      <summary className="provider-picker-button">
        <BrandLogo slug={active.brand} title={active.name} size={17} />
        <span className="provider-picker-name">{active.name}</span>
        {isLocked?.(active) && <Badge tone="pro">Pro</Badge>}
        <Icon name="chevron-down" size={13} className="provider-chevron" />
      </summary>
      <div className="provider-menu" role="listbox" aria-label="Provider">
        {providers.map((provider) => (
          <button
            type="button"
            key={provider.id}
            role="option"
            aria-selected={provider.id === active.id}
            className={`provider-menu-item${provider.id === active.id ? ' is-active' : ''}`}
            onClick={(event) => {
              onChange(provider.id);
              event.currentTarget.closest('details')?.removeAttribute('open');
            }}
          >
            <BrandLogo slug={provider.brand} title={provider.name} size={16} />
            <span className="grow">{provider.name}</span>
            {provider.local && <span className="tiny muted">Local</span>}
            {isLocked?.(provider) && <Badge tone="pro">Pro</Badge>}
          </button>
        ))}
      </div>
    </details>
  );
}
