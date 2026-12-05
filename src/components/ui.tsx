import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import clsx from 'clsx';
import { Icon, type IconName } from './Icons';
import { scrollBehavior } from '../lib/motion';
import { useUi } from '../state/ui';

/** Lets a Field label a Select/TextInput/Segmented without hand-written ids. */
const FieldLabelContext = createContext<string | undefined>(undefined);

/* ----------------------------------------------------------------- buttons */

type Variant = 'default' | 'primary' | 'accent' | 'quiet' | 'danger';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: 'sm' | 'md' | 'lg';
  icon?: IconName;
  iconRight?: IconName;
  loading?: boolean;
  block?: boolean;
}

export function Button({
  variant = 'default',
  size = 'md',
  icon,
  iconRight,
  loading,
  block,
  className,
  children,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      className={clsx(
        'btn',
        variant !== 'default' && `btn-${variant}`,
        size !== 'md' && `btn-${size}`,
        block && 'btn-block',
        className,
      )}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? (
        <Spinner size={size === 'sm' ? 13 : 15} />
      ) : icon ? (
        <Icon name={icon} size={size === 'sm' ? 15 : size === 'lg' ? 19 : 17} />
      ) : null}
      {children}
      {iconRight && !loading ? (
        <Icon name={iconRight} size={size === 'sm' ? 15 : size === 'lg' ? 19 : 17} />
      ) : null}
    </button>
  );
}

export function IconButton({
  icon,
  label,
  size = 'md',
  variant = 'quiet',
  className,
  ...rest
}: Omit<ButtonProps, 'children' | 'icon'> & { icon: IconName; label: string }) {
  return (
    <Button
      variant={variant}
      size={size}
      className={clsx('btn-icon', className)}
      aria-label={label}
      title={label}
      {...rest}
    >
      <Icon name={icon} size={size === 'sm' ? 15 : 18} />
    </Button>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className="spin" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeOpacity="0.22" strokeWidth="2.4" />
      <path d="M20.5 12a8.5 8.5 0 0 0-8.5-8.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

/* ------------------------------------------------------------------- cards */

export function Card({
  children,
  className,
  flush,
  style,
}: {
  children: ReactNode;
  className?: string;
  flush?: boolean;
  style?: CSSProperties;
}) {
  return (
    <section className={clsx('card', className)} style={style}>
      {flush ? children : <div className="card-body">{children}</div>}
    </section>
  );
}

export function CardHead({
  title,
  icon,
  actions,
  children,
  labelHidden,
}: {
  title?: string;
  icon?: IconName;
  actions?: ReactNode;
  children?: ReactNode;
  /** Keep the icon and expose the title only to assistive technology. */
  labelHidden?: boolean;
}) {
  return (
    <div className="card-head" aria-label={labelHidden ? title : undefined} title={labelHidden ? title : undefined}>
      <div className="card-title">
        {icon && <Icon name={icon} size={16} />}
        {title && (labelHidden ? <span className="sr-only">{title}</span> : title)}
        {children}
      </div>
      {actions && <div className="row" style={{ gap: 6 }}>{actions}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ fields */

const FIELD_ICONS: Record<string, IconName> = {
  'Long edge': 'frame',
  Width: 'width',
  Height: 'height',
  'Canvas size': 'frame',
  Resolution: 'monitor',
  'Frame rate': 'gauge',
  Duration: 'clock',
  'JPEG quality': 'sliders',
  'Output size': 'expand',
  Background: 'palette',
  Backdrop: 'palette',
  Colour: 'palette',
  'Scale mode': 'expand',
  Factor: 'maximize',
  'Detail recovery': 'scan',
  'Output width': 'expand',
  'Trace resolution': 'monitor',
  Output: 'download',
  Size: 'expand',
  Aspect: 'crop',
  Palette: 'palette',
  Theme: 'palette',
  Design: 'pen',
  Density: 'sliders',
  Intensity: 'sliders',
  Model: 'cpu',
  Provider: 'globe',
  'API key': 'key',
  'Key (optional)': 'key',
  Caption: 'type',
  'Save to': 'download',
  Feather: 'waves',
  'Edge feather': 'waves',
  'Alpha threshold': 'sliders',
  'Temporal smoothing': 'waves',
  'Trace quality': 'sliders',
  'Licence key': 'key',
  Name: 'user',
  Email: 'mail',
  Password: 'lock',
  'Confirm password': 'lock',
};

export function Field({
  label,
  hint,
  error,
  action,
  children,
  htmlFor,
  style,
  icon,
  labelHidden,
}: {
  label?: string;
  icon?: IconName;
  hint?: ReactNode;
  error?: string;
  action?: ReactNode;
  children: ReactNode;
  htmlFor?: string;
  style?: CSSProperties;
  /** Show the field icon and keep the text label for screen readers. */
  labelHidden?: boolean;
}) {
  const autoId = useId();
  const labelId = label ? `${autoId}-label` : undefined;
  return (
    <div className="field" style={style}>
      {(label || action) && (
        <div className="field-label">
          <span className="field-label-main" title={labelHidden ? label : undefined}>
            {(icon || (label ? FIELD_ICONS[label] : undefined)) && (
              <Icon name={icon || FIELD_ICONS[label || ''] || 'dot'} size={13} />
            )}
            <label id={labelId} htmlFor={htmlFor} className={labelHidden ? 'sr-only' : undefined}>{label}</label>
          </span>
          {action}
        </div>
      )}
      <FieldLabelContext.Provider value={labelId}>{children}</FieldLabelContext.Provider>
      {error ? <span className="hint" style={{ color: 'var(--danger)' }}>{error}</span> : hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export interface TextInputProps extends InputHTMLAttributes<HTMLInputElement> {
  icon?: IconName;
  suffix?: ReactNode;
}

export function TextInput({ icon, suffix, className, ...rest }: TextInputProps) {
  const labelId = useContext(FieldLabelContext);
  const labelledBy =
    rest['aria-label'] || rest['aria-labelledby'] ? undefined : labelId;
  const inputProps = labelledBy ? { ...rest, 'aria-labelledby': labelledBy } : rest;
  if (!icon && !suffix) return <input className={clsx('input', className)} {...inputProps} />;
  return (
    <div className="input-affix">
      {icon && <Icon name={icon} size={16} />}
      <input className={clsx('input', className)} style={suffix ? { paddingRight: 34 } : undefined} {...inputProps} />
      {suffix && <div className="affix-action">{suffix}</div>}
    </div>
  );
}

export function TextArea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const labelId = useContext(FieldLabelContext);
  const labelledBy =
    rest['aria-label'] || rest['aria-labelledby'] ? undefined : labelId;
  return <textarea className={clsx('textarea', className)} {...rest} aria-labelledby={labelledBy ?? rest['aria-labelledby']} />;
}

export interface SelectOption {
  value: string;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  group?: string;
}

export function Select({
  value,
  onChange,
  options,
  disabled,
  id,
  ariaLabel,
  style,
}: {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  disabled?: boolean;
  id?: string;
  ariaLabel?: string;
  style?: React.CSSProperties;
}) {
  const fieldLabelId = useContext(FieldLabelContext);
  const groups = Array.from(new Set(options.map((o) => o.group).filter(Boolean))) as string[];
  const renderOption = (o: SelectOption) => (
    <option key={o.value} value={o.value} disabled={o.disabled}>
      {o.label}
    </option>
  );
  return (
    <div className="select-wrap" style={style}>
      <select
        id={id}
        className="select"
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-labelledby={!ariaLabel ? fieldLabelId : undefined}
        onChange={(e) => onChange(e.target.value)}
      >
        {groups.length ? (
          <>
            {options.filter((option) => !option.group).map(renderOption)}
            {groups.map((group) => (
              <optgroup key={group} label={group}>
                {options.filter((option) => option.group === group).map(renderOption)}
              </optgroup>
            ))}
          </>
        ) : (
          options.map(renderOption)
        )}
      </select>
      <Icon name="chevron-down" size={15} />
    </div>
  );
}

export interface IconSelectOption {
  value: string;
  label: string;
  icon?: IconName;
  /** Optional colour cluster shown instead of an icon. */
  swatch?: string[];
  note?: string;
  disabled?: boolean;
}

function OptionMark({ option }: { option: IconSelectOption }) {
  if (option.swatch?.length) {
    return (
      <span className="icon-select-swatch" aria-hidden="true">
        {option.swatch.slice(0, 5).map((colour, index) => (
          <span key={`${colour}-${index}`} style={{ background: colour }} />
        ))}
      </span>
    );
  }
  return option.icon ? <Icon name={option.icon} size={16} /> : <span className="icon-select-empty" aria-hidden="true" />;
}

/**
 * A compact, keyboard-complete dropdown for pickers whose options carry an
 * icon or a palette swatch. Native selects cannot render either, and the old
 * chip grids became unreadable once a tool grew past a dozen choices.
 */
export function IconSelect({
  value,
  onChange,
  options,
  disabled,
  id,
  ariaLabel,
  placeholder = 'Choose an option',
  style,
}: {
  value: string;
  onChange: (value: string) => void;
  options: IconSelectOption[];
  disabled?: boolean;
  id?: string;
  ariaLabel?: string;
  placeholder?: string;
  style?: CSSProperties;
}) {
  const fieldLabelId = useContext(FieldLabelContext);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  const close = (focusTrigger = true) => {
    setOpen(false);
    if (focusTrigger) trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    setActive(selectedIndex >= 0 ? selectedIndex : options.findIndex((option) => !option.disabled));
    const onPointer = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
    // selectedIndex/options are intentionally read when the menu opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      menu.current?.focus();
      menu.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, active]);

  const choose = (option: IconSelectOption) => {
    if (option.disabled) return;
    onChange(option.value);
    close();
  };

  const move = (direction: 1 | -1) => {
    if (!options.length) return;
    let index = active;
    for (let step = 0; step < options.length; step += 1) {
      index = (index + direction + options.length) % options.length;
      if (!options[index].disabled) {
        setActive(index);
        return;
      }
    }
  };

  return (
    <div className={clsx('icon-select', open && 'is-open')} style={style} ref={root}>
      <button
        type="button"
        id={id}
        ref={trigger}
        className="icon-select-trigger"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={ariaLabel}
        aria-labelledby={!ariaLabel ? fieldLabelId : undefined}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {selected ? <OptionMark option={selected} /> : <span className="icon-select-empty" aria-hidden="true" />}
        <span className="icon-select-value truncate">{selected?.label ?? placeholder}</span>
        <Icon name="chevron-down" size={15} className="icon-select-chevron" />
      </button>
      {open && (
        <div
          id={menuId}
          ref={menu}
          className="icon-select-menu"
          role="listbox"
          aria-label={ariaLabel ?? placeholder}
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              move(1);
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              move(-1);
            } else if (event.key === 'Home') {
              event.preventDefault();
              setActive(0);
            } else if (event.key === 'End') {
              event.preventDefault();
              setActive(options.length - 1);
            } else if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              const option = options[active];
              if (option) choose(option);
            } else if (event.key === 'Tab') {
              setOpen(false);
            }
          }}
        >
          {options.map((option, index) => {
            const isSelected = option.value === value;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                data-index={index}
                aria-selected={isSelected}
                disabled={option.disabled}
                className={clsx('icon-select-option', isSelected && 'is-selected', index === active && 'is-active')}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(option)}
              >
                <OptionMark option={option} />
                <span className="icon-select-option-copy">
                  <span className="icon-select-option-label truncate">{option.label}</span>
                  {option.note && <span className="icon-select-option-note truncate">{option.note}</span>}
                </span>
                {isSelected && <Icon name="check" size={14} className="icon-select-check" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  block,
  size,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; icon?: IconName; disabled?: boolean; title?: string }[];
  block?: boolean;
  size?: 'sm';
}) {
  const fieldLabelId = useContext(FieldLabelContext);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const live = options.filter((option) => !option.disabled);
  const selectedIsLive = live.some((option) => option.value === value);
  const tabbable = (option: { value: T; disabled?: boolean }) =>
    !option.disabled && (selectedIsLive ? option.value === value : option.value === live[0]?.value);

  useEffect(() => {
    const element = refs.current[value];
    const strip = element?.parentElement;
    // The strip wraps, so this only matters for hosts that pin it to a
    // scrollable rail; without the guard the first render yanks the page.
    if (!element || !strip || strip.scrollWidth <= strip.clientWidth) return;
    element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: scrollBehavior() });
  }, [value]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
    const backward = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
    if (!forward && !backward && event.key !== 'Home' && event.key !== 'End') return;
    if (live.length < 2) return;
    const from = live.findIndex((option) => option.value === value);
    const start = from >= 0 ? from : 0;
    const next =
      event.key === 'Home' ? 0
      : event.key === 'End' ? live.length - 1
      : forward ? (start + 1) % live.length
      : (start - 1 + live.length) % live.length;
    event.preventDefault();
    const picked = live[next];
    onChange(picked.value);
    refs.current[picked.value]?.focus();
  };

  return (
    <div
      className={clsx('segmented', block && 'segmented-block')}
      role="group"
      aria-labelledby={fieldLabelId}
      onKeyDown={onKeyDown}
    >
      {options.map((o) => (
        <button
          key={o.value}
          ref={(node) => {
            refs.current[o.value] = node;
          }}
          type="button"
          tabIndex={tabbable(o) ? 0 : -1}
          aria-pressed={value === o.value}
          disabled={o.disabled}
          title={o.title}
          onClick={() => onChange(o.value)}
          style={size === 'sm' ? { padding: '3px 8px', fontSize: 11.5 } : undefined}
        >
          {o.icon && <Icon name={o.icon} size={size === 'sm' ? 14 : 15} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  disabled,
  icon,
  labelHidden,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: string;
  hint?: string;
  disabled?: boolean;
  icon?: IconName;
  labelHidden?: boolean;
}) {
  const id = useId();
  return (
    <div className="row-between" style={{ alignItems: 'flex-start' }}>
      {label && (
        <div className="col" style={{ gap: 2 }}>
          <label htmlFor={id} className="small strong switch-label" style={{ cursor: 'pointer' }} title={labelHidden ? label : undefined}>
            {icon && <Icon name={icon} size={13} />}
            <span className={labelHidden ? 'sr-only' : undefined}>{label}</span>
          </label>
        </div>
      )}
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label || 'Toggle'}
        className="switch"
        disabled={disabled}
        onClick={() => onChange(!checked)}
      />
    </div>
  );
}

export function Range({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  format,
  hint,
  icon,
  labelHidden,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  hint?: string;
  icon?: IconName;
  labelHidden?: boolean;
}) {
  return (
    <Field
      label={label}
      icon={icon}
      labelHidden={labelHidden}
      action={<span className="small strong mono">{format ? format(value) : value}</span>}
      hint={hint}
    >
      <input
        className="range"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </Field>
  );
}

/* ----------------------------------------------------------------- badges */

export function Badge({
  children,
  tone = 'plain',
  icon,
}: {
  children: ReactNode;
  tone?: 'pro' | 'free' | 'ok' | 'warn' | 'accent' | 'danger' | 'plain';
  icon?: IconName;
}) {
  return (
    <span className={clsx('badge', `badge-${tone}`)}>
      {icon && <Icon name={icon} size={11} strokeWidth={1.7} />}
      {children}
    </span>
  );
}

export function Notice({
  children,
  tone = 'default',
  icon = 'info',
  action,
  style,
  role,
}: {
  children: ReactNode;
  tone?: 'default' | 'warn' | 'ok' | 'danger';
  icon?: IconName;
  action?: ReactNode;
  style?: CSSProperties;
  role?: 'status' | 'alert';
}) {
  return (
    <div className={clsx('notice', tone !== 'default' && `notice-${tone}`)} style={style} role={role}>
      <Icon name={icon} size={15} />
      <div className="grow small">{children}</div>
      {action}
    </div>
  );
}

export function Progress({ value, label }: { value: number; label?: string }) {
  const pct = Math.max(0, Math.min(100, Math.round(value)));
  // An empty label means the page wants the number alone. The accessible name
  // still has to say what the bar is.
  const caption = label?.trim() || 'Progress';
  return (
    <div className="col" style={{ gap: 5 }}>
      <div className="row-between">
        <span className="tiny muted truncate">{label?.trim() ? label : ''}</span>
        <span className="progress-value mono" aria-hidden="true">{pct}%</span>
      </div>
      <div
        className="progress"
        role="progressbar"
        aria-label={caption}
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuetext={`${pct}%`}
      >
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ modal */

/* Only the topmost dialog keeps its ancestor branch reachable: everything else on
   the page is marked inert, because aria-modal alone leaves background content in
   the accessibility tree for some readers. */
const openDialogs: HTMLElement[] = [];
let inertMarks: HTMLElement[] = [];

function clearInertMarks() {
  for (const el of inertMarks) {
    el.removeAttribute('aria-hidden');
    el.removeAttribute('inert');
  }
  inertMarks = [];
}

function markBackgroundInert(dialog: HTMLElement) {
  clearInertMarks();
  let node: HTMLElement | null = dialog;
  while (node && node !== document.body) {
    for (const sibling of Array.from(node.parentElement?.children ?? [])) {
      const el = sibling as HTMLElement;
      if (el === node || el.contains(dialog) || el.hasAttribute('aria-hidden')) continue;
      el.setAttribute('aria-hidden', 'true');
      el.setAttribute('inert', '');
      inertMarks.push(el);
    }
    node = node.parentElement;
  }
}

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  width,
  icon,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  icon?: IconName;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    const focusable = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((element) => !element.hidden && (element.offsetParent !== null || element.getClientRects().length > 0));
    (focusable()[0] ?? dialog)?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) {
        event.preventDefault();
        dialog?.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialog?.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialog?.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    if (dialog) {
      openDialogs.push(dialog);
      markBackgroundInert(dialog);
    }
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      const index = dialog ? openDialogs.indexOf(dialog) : -1;
      if (index >= 0) openDialogs.splice(index, 1);
      const top = openDialogs[openDialogs.length - 1];
      if (top) markBackgroundInert(top);
      else clearInertMarks();
      previous?.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="overlay" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialogRef}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={width ? { maxWidth: width } : undefined}
      >
        <div className="modal-head">
          <h2 id={titleId} className="row" style={{ gap: 9, fontSize: 15 }}>
            {icon && <Icon name={icon} size={18} />}
            {title}
          </h2>
          <IconButton icon="x" label="Close" size="sm" onClick={onClose} />
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- toasts */

export function Toasts() {
  const { toasts } = useUi();
  if (!toasts.length) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={clsx('toast', t.tone !== 'default' && `toast-${t.tone}`)}>
          <Icon name={t.tone === 'error' ? 'circle-x' : t.tone === 'ok' ? 'check_circle' : 'info'} size={15} />
          <span className="grow">{t.message}</span>
          {t.action && (
            <button type="button" className="toast-action" onClick={t.action.onClick}>
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- patterns */

/**
 * What a merged tool's entry page hands the workflow it mounts: one heading, one
 * icon and the switch that picks the workflow, so the pages keep their own bodies.
 */
export interface PageChrome {
  title: string;
  icon: IconName;
  switch?: ReactNode;
}

export function PageHead({
  icon,
  logo,
  title,
  sub,
  badge,
  actions,
}: {
  icon?: IconName;
  logo?: ReactNode;
  title: string;
  sub?: string;
  badge?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div className="page-head-main">
        <div className={clsx('page-icon', logo && 'has-logo')}>
          {logo ?? (icon ? <Icon name={icon} size={21} /> : null)}
        </div>
        <div className="page-head-copy">
          <h1 className="row" style={{ gap: 9 }}>
            {title}
            {badge}
          </h1>
          {sub && <p className="page-sub">{sub}</p>}
        </div>
      </div>
      {actions && <div className="row wrap" style={{ gap: 8 }}>{actions}</div>}
    </header>
  );
}

export function Stat({
  label,
  value,
  hint,
  icon,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: IconName;
}) {
  return (
    <div className="stat">
      <div className="row-between" style={{ alignItems: 'flex-start' }}>
        <span className="stat-label">{label}</span>
        {icon && <Icon name={icon} size={15} style={{ color: 'var(--muted)' }} />}
      </div>
      <div className="stat-value" style={{ marginTop: 6 }}>{value}</div>
      {hint && <div className="tiny muted" style={{ marginTop: 2 }}>{hint}</div>}
    </div>
  );
}

export function KV({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="kv">
      <span className="kv-key">{k}</span>
      <span className="kv-val truncate">{v}</span>
    </div>
  );
}

export function Empty({
  icon = 'folder',
  title,
  action,
}: {
  icon?: IconName;
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name={icon} size={20} />
      </div>
      <div className="strong small" style={{ color: 'var(--ink)' }}>{title}</div>
      {action && <div style={{ marginTop: 6 }}>{action}</div>}
    </div>
  );
}

/* --------------------------------------------------------------- dropzone */

interface DropzoneProps {
  accept?: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  title?: string;
  hint?: string;
  icon?: IconName;
  compact?: boolean;
  disabled?: boolean;
}

export function Dropzone({
  accept,
  multiple,
  onFiles,
  title = 'Drop a file',
  hint,
  icon = 'cloud-up',
  compact,
  disabled,
}: DropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const pick = () => inputRef.current?.click();

  return (
    <div
      className={clsx('dropzone', over && 'is-over', compact && 'dropzone-sm')}
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-label={title}
      aria-disabled={disabled || undefined}
      onClick={() => !disabled && pick()}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          pick();
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (disabled) return;
        const files = Array.from(e.dataTransfer.files || []);
        if (files.length) onFiles(multiple ? files : [files[0]]);
      }}
      style={disabled ? { opacity: 0.55, cursor: 'not-allowed' } : undefined}
    >
      <div className="dropzone-icon">
        <Icon name={icon} size={19} />
      </div>
      <div className="dropzone-title">{title}</div>
      {hint && <div className="dropzone-hint">{hint}</div>}
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          if (files.length) onFiles(files);
          e.target.value = '';
        }}
      />
    </div>
  );
}

/* ---------------------------------------------------------------- toolpage */

export function ToolLayout({ children, aside }: { children: ReactNode; aside: ReactNode }) {
  return (
    <div className="split">
      <div className="stack">{children}</div>
      <div className="stack">{aside}</div>
    </div>
  );
}

export function SectionLabel({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="row-between" style={{ marginBottom: 8 }}>
      <span className="label">{children}</span>
      {action}
    </div>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      size="sm"
      variant="quiet"
      icon={done ? 'check' : 'copy'}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          window.setTimeout(() => setDone(false), 1600);
        } catch {
          /* clipboard unavailable */
        }
      }}
    >
      {done ? 'Copied' : label}
    </Button>
  );
}

/* --------------------------------------------------------- local settings */

interface ToolbarCtx {
  busyLabel?: string;
}
const BusyContext = createContext<ToolbarCtx>({});
export const BusyProvider = BusyContext.Provider;
export const useBusy = () => useContext(BusyContext);
