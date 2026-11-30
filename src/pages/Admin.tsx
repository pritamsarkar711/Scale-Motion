import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../components/Icons';
import { Badge, Button, Card, CardHead, Field, Modal, Notice, PageHead, Segmented, Select, TextArea, TextInput } from '../components/ui';
import { BrandLogo } from '../components/brand/BrandLogo';
import { useSession } from '../state/session';
import {
  adminAssignPlan,
  adminListAccounts,
  adminListKeys,
  adminModerationLog,
  adminRemove,
  adminReset2fa,
  adminSetKeyRevocation,
  adminSuspend,
  adminUnsuspend,
  mintKey,
  type AdminAccountRow,
  type AdminKeyRow,
  type MintedKey,
  type ModerationEntry,
} from '../lib/scalmo';
import { openExternal } from '../lib/platform';
import { FULL_MODEL_PROVIDERS, deleteFullModel, listFullModels, saveFullModel, type FullModel } from '../lib/fullModels';
import { toast } from '../state/ui';

type Tab = 'keys' | 'accounts' | 'models' | 'log';

const PLAN_OPTIONS = [
  { value: 'trial', label: 'Trial · 7 days Starter' },
  { value: 'starter', label: 'Starter · ৳99 / month' },
  { value: 'pro', label: 'Pro · ৳249 / month' },
  { value: 'lifetime', label: 'Lifetime · admin only' },
] as const;

const DAY_DEFAULTS: Record<string, string> = { trial: '7', starter: '30', pro: '30', lifetime: '' };

function planBadge(code: string | null) {
  if (code === 'LF') return <Badge tone="pro">Lifetime</Badge>;
  if (code === 'PR') return <Badge tone="pro">Pro</Badge>;
  if (code === 'ST') return <Badge tone="accent">Starter</Badge>;
  return <Badge tone="free">Free</Badge>;
}

function shortDate(value: string | null): string {
  if (!value) return 'None';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { dateStyle: 'medium' });
}

export default function AdminPage() {
  const navigate = useNavigate();
  const admin = useSession((s) => s.admin);
  const cloud = useSession((s) => s.mode) === 'cloud';
  const [tab, setTab] = useState<Tab>('keys');
  const [keys, setKeys] = useState<AdminKeyRow[]>([]);
  const [accounts, setAccounts] = useState<AdminAccountRow[]>([]);
  const [log, setLog] = useState<ModerationEntry[]>([]);
  const [models, setModels] = useState<FullModel[]>([]);
  const [modelDraft, setModelDraft] = useState<FullModel | null>(null);
  const [modelKey, setModelKey] = useState('');
  const [modelBusy, setModelBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [plan, setPlan] = useState<string>('pro');
  const [days, setDays] = useState<string>('30');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [note, setNote] = useState('');
  const [minted, setMinted] = useState<MintedKey | null>(null);
  const [activated, setActivated] = useState<{ email: string; plan: string; message: string } | null>(null);
  const [method, setMethod] = useState<'payment' | 'key' | 'whatsapp'>('payment');
  const [minting, setMinting] = useState(false);

  const [action, setAction] = useState<{ kind: 'suspend' | 'remove' | 'reset' | 'assign'; account: AdminAccountRow } | null>(null);
  const [assignPlan, setAssignPlan] = useState('pro');
  const [assignDays, setAssignDays] = useState('30');
  const [actionDays, setActionDays] = useState('7');
  const [actionReason, setActionReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setAppliedQuery(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const load = useCallback(async () => {
    if (!admin) return;
    setBusy(true);
    setError(null);
    try {
      const [keysRows, accountRows, logRows, modelRows] = await Promise.all([
        adminListKeys(appliedQuery, 120),
        adminListAccounts(appliedQuery, 120),
        adminModerationLog(30),
        listFullModels(true).catch(() => [] as FullModel[]),
      ]);
      setKeys(keysRows);
      setAccounts(accountRows);
      setLog(logRows);
      setModels(modelRows);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The desk did not answer.');
    } finally {
      setBusy(false);
    }
  }, [admin, appliedQuery]);

  useEffect(() => {
    void load();
  }, [load]);

  // Keys get claimed and accounts suspended in other tabs, refresh when the desk regains focus.
  useEffect(() => {
    if (!admin) return;
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [admin, load]);

  const totals = useMemo(() => {
    const active = accounts.filter((a) => a.plan && a.plan !== 'FR' && !a.suspended).length;
    const claimed = keys.filter((k) => k.claimed).length;
    const cancelled = keys.filter((k) => k.revoked).length;
    return { active, claimed, cancelled };
  }, [accounts, keys]);

  if (!admin) {
    return (
      <div className="fade-in content-narrow">
        <PageHead icon="key" title="Admin desk" badge={<Badge tone="pro">Owner</Badge>} />
        <Notice tone="warn" icon="lock">
          This page is for the Scalmo owner. <button type="button" className="link" onClick={() => navigate('/app')}>Back to the studio</button>.
        </Notice>
      </div>
    );
  }

  async function mint() {
    setMinting(true);
    setError(null);
    try {
      const result = await mintKey({
        plan: plan as 'trial' | 'starter' | 'pro' | 'lifetime',
        buyerEmail: buyerEmail.trim(),
        whatsapp: whatsapp.replace(/\D/g, ''),
        days: days.trim() && Number(days) > 0 ? Number(days) : null,
        note,
      });
      setMinted(result);
      toast.ok(`Key minted · ${result.plan_name}`);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The key could not be minted.');
    } finally {
      setMinting(false);
    }
  }

  async function activateAccount() {
    const email = buyerEmail.trim().toLowerCase();
    if (!email) {
      setError('Enter the buyer email first.');
      return;
    }
    setMinting(true);
    setError(null);
    setMinted(null);
    try {
      const result = await adminAssignPlan(email, plan, Number(days) > 0 ? Number(days) : 30, note || `Activated by ${method === 'payment' ? 'direct payment' : 'WhatsApp'}`);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setActivated({ email, plan, message: result.message });
      toast.ok(result.message);
      await load();
      if (method === 'whatsapp') {
        const digits = whatsapp.replace(/\D/g, '') || '880187799071';
        await openExternal(
          `https://wa.me/${digits}?text=${encodeURIComponent(
            `Your Scalmo ${PLAN_OPTIONS.find((entry) => entry.value === plan)?.label ?? plan} is active. Sign in with ${email}.`,
          )}`,
        );
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The account could not be activated.');
    } finally {
      setMinting(false);
    }
  }

  async function runAction() {
    if (!action) return;
    setActionBusy(true);
    setError(null);
    try {
      const result =
        action.kind === 'suspend'
          ? await adminSuspend(action.account.email, Number(actionDays) || 7, actionReason || 'Suspicious activity')
          : action.kind === 'reset'
            ? await adminReset2fa(action.account.email, actionReason || 'Lost authenticator')
            : action.kind === 'assign'
              ? await adminAssignPlan(action.account.email, assignPlan, Number(assignDays) || 30, actionReason)
              : await adminRemove(action.account.email, actionReason || 'Suspicious activity');
      if (!result.ok) {
        setError(result.message);
        return;
      }
      toast.ok(result.message);
      setAction(null);
      setActionReason('');
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The action did not complete.');
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <div className="fade-in content-wide">
      <PageHead
        icon="key"
        title="Admin desk"
        badge={<Badge tone="pro" icon="diamond">Owner</Badge>}
        actions={
          <Button icon="refresh" loading={busy} onClick={() => void load()}>
            Refresh
          </Button>
        }
      />

      {!cloud && <Notice tone="warn" icon="cloud" style={{ marginBottom: 16 }}>The admin desk needs a cloud sign-in.</Notice>}
      {error && (
        <Notice tone="danger" icon="x" style={{ marginBottom: 16 }}>
          {error}
        </Notice>
      )}

      <div className="row wrap" style={{ gap: 8, marginBottom: 16 }}>
        {(['keys', 'accounts', 'models', 'log'] as Tab[]).map((value) => (
          <Button
            key={value}
            variant={tab === value ? 'primary' : 'quiet'}
            icon={value === 'keys' ? 'key' : value === 'accounts' ? 'user' : value === 'models' ? 'model' : 'list'}
            onClick={() => setTab(value)}
          >
            {value === 'keys'
              ? `Keys · ${keys.length}${appliedQuery ? ' shown' : ''}`
              : value === 'accounts'
                ? `Accounts · ${accounts.length}${appliedQuery ? ' shown' : ''}`
                : value === 'models'
                  ? `Scalemo Pro · ${models.length}`
                  : 'Moderation log'}
          </Button>
        ))}
        <div className="grow" />
        {tab !== 'log' && tab !== 'models' && (
          <TextInput
            icon="search"
            placeholder={tab === 'keys' ? 'Key, email or WhatsApp' : 'Email or key'}
            aria-label="Search the admin desk"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            style={{ width: 260 }}
          />
        )}
      </div>

      {tab === 'models' && (
        <Card flush style={{ marginBottom: 16 }}>
          <CardHead
            title="Scalemo Pro"
            icon="model"
            actions={
              <Button
                size="sm"
                icon="plus"
                onClick={() =>
                  setModelDraft({
                    id: '',
                    name: '',
                    provider: 'openrouter',
                    upstream: '',
                    vision: false,
                    enabled: true,
                    sort: (models[models.length - 1]?.sort ?? 0) + 10,
                  })
                }
              >
                Add model
              </Button>
            }
          />
          <div className="card-body col" style={{ gap: 8 }}>
            <span className="tiny muted">Keys are stored in the server database, never in this app bundle. The model picks the newest enabled entry.</span>
            {models.length === 0 && <span className="small muted">No Scalemo Pro is registered.</span>}
            {models.map((model) => (
              <div className="admin-model-row" key={model.id}>
                <div className="row-main">
                  <span className="row-title">{model.name}</span>
                  <span className="row-sub">{model.provider} · {model.upstream}</span>
                </div>
                <Badge tone={model.enabled ? 'ok' : 'plain'}>{model.enabled ? 'On' : 'Off'}</Badge>
                {model.vision && <Badge tone="plain">Vision</Badge>}
                <Badge tone={model.key_set ? 'ok' : 'warn'}>{model.key_set ? 'Key set' : 'No key'}</Badge>
                <Button size="sm" variant="quiet" icon="pen" onClick={() => { setModelDraft(model); setModelKey(''); }}>
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="quiet"
                  icon="trash"
                  disabled={modelBusy}
                  onClick={async () => {
                    setModelBusy(true);
                    setError(null);
                    try {
                      await deleteFullModel(model.id);
                      await load();
                      toast.info(`${model.name} removed`);
                    } catch (caught) {
                      setError(caught instanceof Error ? caught.message : 'The model could not be removed.');
                    } finally {
                      setModelBusy(false);
                    }
                  }}
                >
                  Remove
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {tab === 'keys' && (
        <>
          <Card flush style={{ marginBottom: 16 }}>
            <CardHead
              title="Activate account"
              icon="user"
              actions={<Badge tone="plain">{appliedQuery ? 'Filtered view' : `${totals.claimed} claimed · ${totals.cancelled} cancelled`}</Badge>}
            />
            <div className="card-body col" style={{ gap: 12 }}>
              <Segmented
                value={method}
                onChange={(value) => {
                  setMethod(value);
                  setMinted(null);
                  setActivated(null);
                  setError(null);
                }}
                options={[
                  { value: 'payment', label: 'Direct payment' },
                  { value: 'key', label: 'Licence key' },
                  { value: 'whatsapp', label: 'WhatsApp' },
                ]}
                block
              />

              <div className="grid grid-2" style={{ gap: 12 }}>
                <Field label="Plan">
                  <Select
                    value={plan}
                    onChange={(value) => {
                      setPlan(value);
                      setDays(DAY_DEFAULTS[value] ?? '');
                    }}
                    options={[...PLAN_OPTIONS]}
                  />
                </Field>
                <Field label="Days">
                  <TextInput
                    icon="calendar"
                    inputMode="numeric"
                    placeholder="30"
                    value={days}
                    onChange={(event) => setDays(event.target.value.replace(/\D/g, ''))}
                  />
                </Field>
                <Field label="Buyer email">
                  <TextInput
                    icon="mail"
                    placeholder="buyer@example.com"
                    value={buyerEmail}
                    onChange={(event) => setBuyerEmail(event.target.value)}
                  />
                </Field>
                <Field label="WhatsApp">
                  <TextInput
                    icon="message"
                    placeholder="8801XXXXXXXXX"
                    value={whatsapp}
                    onChange={(event) => setWhatsapp(event.target.value)}
                  />
                </Field>
              </div>
              <Field label="Note">
                <TextInput icon="tag" placeholder="bKash ৳249, 30 days" value={note} onChange={(event) => setNote(event.target.value)} />
              </Field>

              <div className="row wrap" style={{ gap: 8 }}>
                <Button
                  variant="primary"
                  icon={method === 'key' ? 'key' : method === 'whatsapp' ? 'message' : 'check'}
                  loading={minting}
                  disabled={method !== 'key' && !buyerEmail.trim()}
                  onClick={() => (method === 'key' ? void mint() : void activateAccount())}
                >
                  {method === 'key' ? 'Generate key' : method === 'whatsapp' ? 'Activate & message' : 'Activate plan'}
                </Button>
                {method === 'key' && <span className="tiny muted">The user pastes the key under Plan.</span>}
              </div>

              {minted && method === 'key' && (
                <Notice
                  tone="ok"
                  icon="check_circle"
                  action={
                    <Button
                      variant="quiet"
                      icon="copy"
                      onClick={() => {
                        void navigator.clipboard.writeText(minted.license_key).then(
                          () => toast.ok('Key copied'),
                          () => toast.error('The clipboard is not available here.'),
                        );
                      }}
                    >
                      Copy
                    </Button>
                  }
                >
                  <div className="col" style={{ gap: 4 }}>
                    <strong style={{ fontFamily: 'var(--mono)', letterSpacing: '0.04em' }}>{minted.license_key}</strong>
                    <span className="tiny muted">
                      {minted.plan_name} · {minted.duration_label} · {minted.expires_on ? `until ${shortDate(minted.expires_on)}` : 'open ended'}
                    </span>
                  </div>
                </Notice>
              )}

              {minted && method === 'key' && (
                <div className="row" style={{ gap: 8 }}>
                  <Button
                    onClick={() =>
                      void openExternal(
                        `https://wa.me/${whatsapp.replace(/\D/g, '') || '880187799071'}?text=${encodeURIComponent(
                          `Your Scalmo ${minted.plan_name} key:\n\n${minted.license_key}\n\nOpen Scalmo, sign in, paste it under Plan.`,
                        )}`,
                      )
                    }
                  >
                    <span className="row" style={{ gap: 7 }}>
                      <BrandLogo slug="whatsapp" size={15} />
                      Send on WhatsApp
                    </span>
                  </Button>
                </div>
              )}

              {activated && method !== 'key' && (
                <Notice tone="ok" icon="check_circle">
                  {activated.email} · {activated.plan.toUpperCase()} active
                </Notice>
              )}
            </div>
          </Card>

          <Card flush>
            <CardHead title="Issued keys" icon="list" actions={<Badge tone="plain">{keys.length} shown</Badge>} />
            <div className="rows">
              {keys.length === 0 && (
                <div className="row-item">
                  <Icon name="key" size={16} />
                  <div className="row-main">
                    <span className="row-title">No keys yet</span>
                    <span className="row-sub">Mint the first one above.</span>
                  </div>
                </div>
              )}
              {keys.map((row) => (
                <div className="row-item" key={row.id}>
                  <div className="row-main" style={{ minWidth: 0 }}>
                    <span className="row-title" style={{ fontFamily: 'var(--mono)', fontSize: 12.5 }}>{row.key}</span>
                    <span className="row-sub">
                      {row.buyer_email || row.claimed_email || 'no buyer'} · issued {shortDate(row.issued_on)} ·{' '}
                      {row.duration_label || 'open ended'}
                      {row.windows_device !== '-' && ` · PC ${row.windows_device}`}
                      {row.android_device !== '-' && ` · phone ${row.android_device}`}
                    </span>
                  </div>
                  {planBadge(row.plan_code)}
                  {row.revoked ? (
                    <Badge tone="danger">Cancelled</Badge>
                  ) : row.expired ? (
                    <Badge tone="warn">Expired</Badge>
                  ) : row.claimed ? (
                    <Badge tone="ok">In use</Badge>
                  ) : (
                    <Badge tone="plain">Unclaimed</Badge>
                  )}
                  <Button
                    variant="quiet"
                    icon={row.revoked ? 'refresh' : 'trash'}
                    onClick={async () => {
                      try {
                        const result = await adminSetKeyRevocation(
                          row.id,
                          !row.revoked,
                          row.revoked ? 'Restored by owner' : 'Cancelled by owner',
                        );
                        if (!result.ok) {
                          setError(result.message);
                          return;
                        }
                        toast.info(result.message);
                        await load();
                      } catch (caught) {
                        setError(caught instanceof Error ? caught.message : 'The key could not be updated.');
                      }
                    }}
                  >
                    {row.revoked ? 'Restore' : 'Cancel'}
                  </Button>
                </div>
              ))}
            </div>
          </Card>
        </>
      )}

      {tab === 'accounts' && (
        <Card flush>
          <CardHead
            title="Accounts"
            icon="user"
            actions={<Badge tone="plain">{totals.active} on a paid plan</Badge>}
          />
          <div className="rows">
            {accounts.length === 0 && (
              <div className="row-item">
                <Icon name="user" size={16} />
                <div className="row-main">
                  <span className="row-title">No accounts</span>
                  <span className="row-sub">Nobody has signed up yet.</span>
                </div>
              </div>
            )}
            {accounts.map((row) => (
              <div className="row-item" key={row.user_id}>
                <div className="row-main" style={{ minWidth: 0 }}>
                  <span className="row-title truncate">{row.email}</span>
                  <span className="row-sub">
                    {row.devices} device{row.devices === 1 ? '' : 's'} · joined {shortDate(row.joined_on)} · last seen {shortDate(row.last_seen)}
                    {row.strikes > 0 && ` · ${row.strikes} strike(s)`}
                    {row.key && ` · ${row.key}`}
                  </span>
                </div>
                {planBadge(row.plan)}
                <Badge tone={row.two_factor ? 'ok' : 'plain'}>{row.two_factor ? '2FA' : row.two_factor_pending ? '2FA pending' : 'No 2FA'}</Badge>
                {row.suspended && <Badge tone="danger">Until {row.suspended_until}</Badge>}
                {row.suspended ? (
                  <Button
                    variant="quiet"
                    icon="unlock"
                    onClick={async () => {
                      try {
                        const result = await adminUnsuspend(row.email);
                        result.ok ? toast.ok(result.message) : setError(result.message);
                        await load();
                      } catch (caught) {
                        setError(caught instanceof Error ? caught.message : 'The account could not be released.');
                      }
                    }}
                  >
                    Release
                  </Button>
                ) : (
                  <Button variant="quiet" icon="lock" onClick={() => { setAction({ kind: 'suspend', account: row }); setActionDays('7'); }}>
                    Hold
                  </Button>
                )}
                <Button variant="quiet" icon="diamond" onClick={() => { setAction({ kind: 'assign', account: row }); setAssignPlan(row.plan === 'ST' ? 'starter' : row.plan === 'PR' ? 'pro' : 'free'); setAssignDays('30'); }}>
                  Plan
                </Button>
                <Button variant="quiet" icon="rotate" onClick={() => setAction({ kind: 'reset', account: row })}>
                  Reset 2FA
                </Button>
                <Button variant="quiet" icon="trash" onClick={() => setAction({ kind: 'remove', account: row })}>
                  Remove
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {tab === 'log' && (
        <Card flush>
          <CardHead title="Moderation log" icon="activity" actions={<Badge tone="plain">{log.length} entries</Badge>} />
          <div className="rows">
            {log.length === 0 && (
              <div className="row-item">
                <Icon name="activity" size={16} />
                <div className="row-main">
                  <span className="row-title">Nothing logged yet</span>
                  <span className="row-sub">Key minting, holds and removals appear here.</span>
                </div>
              </div>
            )}
            {log.map((entry) => (
              <div className="row-item" key={`${entry.at}-${entry.action}-${entry.email}`}>
                <Icon name={entry.action === 'key_minted' ? 'key' : entry.action === 'suspend' ? 'lock' : entry.action === 'remove' ? 'trash' : 'activity'} size={16} />
                <div className="row-main">
                  <span className="row-title">{entry.action.replace(/_/g, ' ')}</span>
                  <span className="row-sub">{entry.email || 'No email'} · {entry.reason || 'no reason'}</span>
                </div>
                <span className="tiny muted">{entry.at}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Modal
        open={Boolean(modelDraft)}
        onClose={() => { setModelDraft(null); setModelKey(''); }}
        title={modelDraft?.id ? 'Edit Scalemo Pro' : 'Add Scalemo Pro'}
        icon="model"
        footer={
          <>
            <Button variant="quiet" onClick={() => setModelDraft(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              icon="check"
              loading={modelBusy}
              disabled={!modelDraft?.name.trim() || !modelDraft?.upstream.trim()}
              onClick={async () => {
                if (!modelDraft) return;
                setModelBusy(true);
                setError(null);
                try {
                  const name = modelDraft.name.trim();
                  const id = modelDraft.id || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `model-${Date.now()}`;
                  await saveFullModel({ ...modelDraft, id, name, upstream: modelDraft.upstream.trim() }, modelKey);
                  setModelDraft(null);
                  setModelKey('');
                  await load();
                  toast.ok(`${name} saved`);
                } catch (caught) {
                  setError(caught instanceof Error ? caught.message : 'The Scalemo Pro could not be saved.');
                } finally {
                  setModelBusy(false);
                }
              }}
            >
              Save
            </Button>
          </>
        }
      >
        {modelDraft && (
          <div className="col" style={{ gap: 12 }}>
            <Field label="Name">
              <TextInput value={modelDraft.name} onChange={(event) => setModelDraft({ ...modelDraft, name: event.target.value })} placeholder="MiniMax 3.1 Flash" />
            </Field>
            <Field label="Provider">
              <Select
                value={modelDraft.provider}
                onChange={(value) => setModelDraft({ ...modelDraft, provider: value as FullModel['provider'] })}
                options={FULL_MODEL_PROVIDERS}
              />
            </Field>
            <Field label="Upstream model">
              <TextInput value={modelDraft.upstream} onChange={(event) => setModelDraft({ ...modelDraft, upstream: event.target.value })} placeholder="minimax/minimax-3.1-flash" spellCheck={false} />
            </Field>
            <Field label="Provider API key" hint={modelDraft.key_set ? `A key is saved (${modelDraft.key_hint}). Leave blank to keep it.` : 'Paste the provider key. It is stored server-side only.'}>
              <TextInput
                type="password"
                value={modelKey}
                onChange={(event) => setModelKey(event.target.value)}
                placeholder={modelDraft.key_set ? 'Saved · leave blank to keep' : 'sk-...'}
                autoComplete="new-password"
                spellCheck={false}
              />
            </Field>
            <Field label="Sort order">
              <TextInput inputMode="numeric" value={String(modelDraft.sort)} onChange={(event) => setModelDraft({ ...modelDraft, sort: Number(event.target.value.replace(/\D/g, '')) || 100 })} />
            </Field>
            <div className="row wrap" style={{ gap: 8 }}>
              <Button size="sm" variant={modelDraft.enabled ? 'primary' : 'default'} icon={modelDraft.enabled ? 'check' : 'minus'} onClick={() => setModelDraft({ ...modelDraft, enabled: !modelDraft.enabled })}>
                {modelDraft.enabled ? 'Enabled' : 'Disabled'}
              </Button>
              <Button size="sm" variant={modelDraft.vision ? 'primary' : 'default'} icon="eye" onClick={() => setModelDraft({ ...modelDraft, vision: !modelDraft.vision })}>
                {modelDraft.vision ? 'Reads images' : 'Text only'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(action)}
        onClose={() => setAction(null)}
        title={action?.kind === 'suspend' ? 'Put the account on hold' : action?.kind === 'reset' ? 'Reset two-factor' : action?.kind === 'assign' ? 'Set subscription' : 'Remove the account'}
        icon={action?.kind === 'remove' ? 'trash' : action?.kind === 'suspend' ? 'lock' : action?.kind === 'assign' ? 'diamond' : 'rotate'}
        footer={
          <>
            <Button variant="quiet" onClick={() => setAction(null)}>
              Cancel
            </Button>
            <Button variant={action?.kind === 'remove' ? 'danger' : 'primary'} icon="check" loading={actionBusy} onClick={() => void runAction()}>
              Confirm
            </Button>
          </>
        }
      >
        <div className="col" style={{ gap: 12 }}>
          <span className="small">{action?.account.email}</span>
          {action?.kind === 'suspend' && (
            <Field label="Days" hint="Signs the account out everywhere.">
              <TextInput icon="calendar" inputMode="numeric" value={actionDays} onChange={(event) => setActionDays(event.target.value.replace(/\D/g, ''))} />
            </Field>
          )}
          {action?.kind === 'assign' && (
            <>
              <Field label="Plan" hint="Activates the plan immediately, without a key.">
                <Select value={assignPlan} onChange={setAssignPlan} options={[{ value: 'free', label: 'Free' }, { value: 'starter', label: 'Starter' }, { value: 'pro', label: 'Pro' }, { value: 'lifetime', label: 'Lifetime · admin only' }]} />
              </Field>
              {assignPlan !== 'free' && assignPlan !== 'lifetime' && (
                <Field label="Days">
                  <TextInput icon="calendar" inputMode="numeric" value={assignDays} onChange={(event) => setAssignDays(event.target.value.replace(/\D/g, ''))} />
                </Field>
              )}
            </>
          )}
          <Field label="Reason" >
            <TextArea rows={3} value={actionReason} onChange={(event) => setActionReason(event.target.value)} placeholder="Chargeback, key resale, abuse…" />
          </Field>
          {action?.kind === 'remove' && (
            <Notice tone="danger" icon="x">
              This deletes the sign-in and cancels the keys it claimed. It cannot be undone.
            </Notice>
          )}
        </div>
      </Modal>
    </div>
  );
}
