import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../components/Icons';
import { Badge, Button, Card, CardHead, Field, Modal, Notice, PageHead, Select, Switch, TextInput } from '../components/ui';
import { BrandLogo } from '../components/brand/BrandLogo';
import { LicenseCountdown } from '../components/LicenseCountdown';
import { ScalemoModelMark } from '../components/ScalemoModelMark';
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
  adminVerifyWhatsapp,
  mintKey,
  type AdminAccountRow,
  type AdminKeyRow,
  type MintedKey,
  type ModerationEntry,
} from '../lib/scalmo';
import { openExternal } from '../lib/platform';
import { WHATSAPP_NUMBER } from '../lib/links';
import {
  FULL_MODEL_PROVIDERS,
  deleteFullModel,
  listFullModels,
  saveFullModel,
  upstreamLabel,
  type FullModel,
} from '../lib/fullModels';
import { toast } from '../state/ui';

type Tab = 'licences' | 'accounts' | 'models' | 'log';
type DurationUnit = 'days' | 'hours';

const PLAN_OPTIONS = [
  { value: 'starter', label: 'Starter · ৳99 / month' },
  { value: 'pro', label: 'Pro · ৳249 / month' },
  { value: 'lifetime', label: 'Lifetime' },
] as const;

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

function normaliseNumber(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return `880${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith('1')) return `880${digits}`;
  return digits;
}

function durationValue(days: number | null, hours: number | null): { value: string; unit: DurationUnit } {
  if (hours && !days) return { value: String(hours), unit: 'hours' };
  return { value: String(days ?? 30), unit: 'days' };
}

export default function AdminPage() {
  const navigate = useNavigate();
  const admin = useSession((s) => s.admin);
  const cloud = Boolean(useSession((s) => s.user));
  const [tab, setTab] = useState<Tab>('licences');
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

  // Issue licence
  const [plan, setPlan] = useState<string>('pro');
  const [duration, setDuration] = useState('30');
  const [unit, setUnit] = useState<DurationUnit>('days');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [verified, setVerified] = useState(false);
  const [minted, setMinted] = useState<MintedKey | null>(null);
  const [minting, setMinting] = useState(false);

  // Manage account
  const [managed, setManaged] = useState<AdminAccountRow | null>(null);
  const [managePlan, setManagePlan] = useState('starter');
  const [manageDuration, setManageDuration] = useState('30');
  const [manageUnit, setManageUnit] = useState<DurationUnit>('days');
  const [manageWhatsapp, setManageWhatsapp] = useState('');
  const [manageVerified, setManageVerified] = useState(false);
  const [manageBusy, setManageBusy] = useState(false);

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
        adminListKeys(appliedQuery, 200),
        adminListAccounts(appliedQuery, 200),
        adminModerationLog(40),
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

  useEffect(() => {
    if (!admin) return;
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [admin, load]);

  const totals = useMemo(() => {
    const active = accounts.filter((a) => a.plan && a.plan !== 'FR' && !a.suspended).length;
    const verifiedCount = accounts.filter((a) => a.whatsapp_verified).length;
    const open = keys.filter((k) => !k.revoked && !k.expired).length;
    return { active, verifiedCount, open };
  }, [accounts, keys]);

  if (!admin) {
    return (
      <div className="fade-in content-narrow">
        <PageHead icon="key" title="Admin desk" badge={<Badge tone="pro">Owner</Badge>} />
        <Notice tone="warn" icon="lock">
          Owner account only. <button type="button" className="link" onClick={() => navigate('/app')}>Back to the studio</button>.
        </Notice>
      </div>
    );
  }

  const durationNumber = () => {
    const value = Number(duration);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  };

  async function mint() {
    if (!buyerEmail.trim()) return setError('Enter the buyer email.');
    if (!whatsapp.trim()) return setError('Enter the buyer WhatsApp number.');
    if (!verified) return setError('Confirm the email and WhatsApp number first.');
    const amount = durationNumber();
    if (plan !== 'lifetime' && amount <= 0) return setError('Choose a duration greater than zero.');
    setMinting(true);
    setError(null);
    try {
      const result = await mintKey({
        plan: plan as 'starter' | 'pro' | 'lifetime',
        buyerEmail: buyerEmail.trim().toLowerCase(),
        whatsapp: normaliseNumber(whatsapp),
        days: plan === 'lifetime' ? null : unit === 'days' ? amount : 0,
        hours: plan === 'lifetime' ? null : unit === 'hours' ? amount : 0,
        verified: true,
      });
      setMinted(result);
      toast.ok(`${result.plan_name} key issued`);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The key could not be issued.');
    } finally {
      setMinting(false);
    }
  }

  function openManage(row: AdminAccountRow) {
    setManaged(row);
    setManagePlan(row.plan === 'PR' ? 'pro' : row.plan === 'ST' ? 'starter' : row.plan === 'LF' ? 'lifetime' : 'starter');
    const next = durationValue(null, null);
    setManageDuration(next.value);
    setManageUnit(next.unit);
    setManageWhatsapp(row.whatsapp ?? '');
    setManageVerified(Boolean(row.whatsapp_verified));
    setError(null);
  }

  async function saveManaged(activate: boolean) {
    if (!managed) return;
    setManageBusy(true);
    setError(null);
    try {
      if (manageWhatsapp.trim() || manageVerified) {
        const check = await adminVerifyWhatsapp(managed.email, manageWhatsapp.trim() || null, manageVerified);
        if (!check.ok) throw new Error(check.message);
      }
      if (activate) {
        const amount = Math.max(0, Math.floor(Number(manageDuration) || 0));
        if (managePlan !== 'lifetime' && amount <= 0) throw new Error('Choose a duration greater than zero.');
        if (managePlan !== 'lifetime' && managePlan !== 'free' && !manageVerified) {
          throw new Error('Verify the WhatsApp number before activating this plan.');
        }
        const result = await adminAssignPlan(
          managed.email,
          managePlan,
          managePlan === 'lifetime' ? 0 : manageUnit === 'days' ? amount : 0,
          managePlan === 'free' ? 'Deactivated by owner' : `Activated by owner · WhatsApp verified`,
          managePlan === 'lifetime' ? 0 : manageUnit === 'hours' ? amount : 0,
        );
        if (!result.ok) throw new Error(result.message);
        toast.ok(result.message);
      } else {
        toast.ok('Account details saved');
      }
      setManaged(null);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The account could not be updated.');
    } finally {
      setManageBusy(false);
    }
  }

  async function accountAction(kind: 'free' | 'hold' | 'release' | 'reset' | 'remove') {
    if (!managed) return;
    setManageBusy(true);
    setError(null);
    try {
      const result =
        kind === 'free'
          ? await adminAssignPlan(managed.email, 'free', 0, 'Deactivated by owner')
          : kind === 'hold'
            ? await adminSuspend(managed.email, 7, 'Owner hold')
            : kind === 'release'
              ? await adminUnsuspend(managed.email)
              : kind === 'reset'
                ? await adminReset2fa(managed.email, 'Owner reset')
                : await adminRemove(managed.email, 'Removed by owner');
      if (!result.ok) throw new Error(result.message);
      toast.ok(result.message);
      setManaged(null);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The action did not complete.');
    } finally {
      setManageBusy(false);
    }
  }

  return (
    <div className="fade-in content-wide">
      <PageHead
        icon="key"
        title="Admin desk"
        badge={<Badge tone="pro" icon="diamond">Owner</Badge>}
        actions={<Button icon="refresh" loading={busy} onClick={() => void load()}>Refresh</Button>}
      />

      {!cloud && <Notice tone="warn" icon="cloud" style={{ marginBottom: 16 }}>Sign in to reach the desk.</Notice>}
      {error && (
        <Notice tone="danger" icon="x" style={{ marginBottom: 16 }}>
          {error}
        </Notice>
      )}

      <div className="admin-tabs">
        {(['licences', 'accounts', 'models', 'log'] as Tab[]).map((value) => (
          <Button
            key={value}
            variant={tab === value ? 'primary' : 'quiet'}
            icon={value === 'licences' ? 'key' : value === 'accounts' ? 'user' : value === 'models' ? 'model' : 'list'}
            onClick={() => setTab(value)}
          >
            {value === 'licences'
              ? `Licences · ${totals.open}`
              : value === 'accounts'
                ? `Accounts · ${accounts.length}`
                : value === 'models'
                  ? `Scalemo models · ${models.length}`
                  : 'Log'}
          </Button>
        ))}
        <div className="grow" />
        {tab !== 'log' && tab !== 'models' && (
          <TextInput
            icon="search"
            placeholder={tab === 'licences' ? 'Key, email or WhatsApp' : 'Email or WhatsApp'}
            aria-label="Search the admin desk"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            style={{ width: 250 }}
          />
        )}
      </div>

      {tab === 'licences' && (
        <>
          <Card flush style={{ marginBottom: 16 }}>
            <CardHead title="Issue a licence" icon="key" actions={<Badge tone="plain">{totals.verifiedCount} WhatsApp verified</Badge>} />
            <div className="card-body col" style={{ gap: 12 }}>
              <div className="grid grid-2" style={{ gap: 12 }}>
                <Field label="Buyer email">
                  <TextInput
                    icon="mail"
                    type="email"
                    placeholder="buyer@example.com"
                    value={buyerEmail}
                    onChange={(event) => {
                      setBuyerEmail(event.target.value);
                      setMinted(null);
                    }}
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
                <Field label="Plan">
                  <Select
                    value={plan}
                    onChange={(value) => setPlan(value)}
                    options={[...PLAN_OPTIONS]}
                  />
                </Field>
                <Field label="Duration">
                  <div className="row" style={{ gap: 8 }}>
                    <TextInput
                      inputMode="numeric"
                      value={duration}
                      disabled={plan === 'lifetime'}
                      onChange={(event) => setDuration(event.target.value.replace(/\D/g, ''))}
                      placeholder="30"
                      aria-label="Duration amount"
                    />
                    <Select
                      value={unit}
                      onChange={(value) => setUnit(value as DurationUnit)}
                      disabled={plan === 'lifetime'}
                      options={[
                        { value: 'days', label: 'Days' },
                        { value: 'hours', label: 'Hours' },
                      ]}
                    />
                  </div>
                </Field>
              </div>

              <div className="verify-row">
                <Switch
                  checked={verified}
                  onChange={setVerified}
                  label="Buyer email and WhatsApp verified"
                />
                <Button
                  size="sm"
                  variant="quiet"
                  onClick={() =>
                    void openExternal(
                      `https://wa.me/${normaliseNumber(whatsapp) || WHATSAPP_NUMBER}?text=${encodeURIComponent(
                        `Scalmo licence check for ${buyerEmail.trim() || 'the buyer'}.`,
                      )}`,
                    )
                  }
                >
                  <span className="row" style={{ gap: 7 }}><BrandLogo slug="whatsapp" size={14} />Open chat</span>
                </Button>
              </div>

              <div className="row wrap" style={{ gap: 8 }}>
                <Button variant="primary" icon="key" loading={minting} disabled={!verified} onClick={() => void mint()}>
                  Issue key
                </Button>
                {plan === 'lifetime' ? (
                  <span className="tiny muted">Lifetime does not expire.</span>
                ) : (
                  <span className="tiny muted">Starts when the buyer activates it.</span>
                )}
              </div>

              {minted && (
                <div className="licence-result">
                  <div className="row-between">
                    <span className="small strong">{minted.license_key}</span>
                    <Button
                      size="sm"
                      variant="quiet"
                      icon="copy"
                      onClick={() =>
                        void navigator.clipboard.writeText(minted.license_key).then(
                          () => toast.ok('Key copied'),
                          () => toast.error('Clipboard unavailable.'),
                        )
                      }
                    >
                      Copy
                    </Button>
                  </div>
                  <span className="tiny muted">
                    {minted.buyer_email} · {minted.duration_label} · {minted.plan_name}
                  </span>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <Button
                      size="sm"
                      onClick={() =>
                        void openExternal(
                          `https://wa.me/${normaliseNumber(whatsapp) || WHATSAPP_NUMBER}?text=${encodeURIComponent(
                            `Your Scalmo ${minted.plan_name} licence\n\n${minted.license_key}\n\nSign in with ${minted.buyer_email}, open Plan and activate it.`,
                          )}`,
                        )
                      }
                    >
                      <span className="row" style={{ gap: 7 }}><BrandLogo slug="whatsapp" size={14} />Send key</span>
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </Card>

          <Card flush>
            <CardHead title="Issued licences" icon="list" actions={<Badge tone="plain">{keys.length} shown</Badge>} />
            <div className="rows">
              {keys.length === 0 && (
                <div className="row-item">
                  <Icon name="key" size={16} />
                  <div className="row-main">
                    <span className="row-title">No licences yet</span>
                    <span className="row-sub">Issue the first key above.</span>
                  </div>
                </div>
              )}
              {keys.map((row) => (
                <div className="row-item admin-licence-row" key={row.id}>
                  <div className="row-main" style={{ minWidth: 0 }}>
                    <span className="row-title mono key-line">{row.key}</span>
                    <span className="row-sub">
                      {row.claimed_email || row.buyer_email || 'No buyer'} · {row.duration_label || 'Open ended'}
                      {row.expires_at_exact && ` · ${shortDate(row.expires_at_exact)}`}
                    </span>
                    <span className="row-sub">
                      {row.whatsapp ? `WhatsApp +${row.whatsapp}` : 'No WhatsApp'}
                      {row.whatsapp_verified && <> · <Icon name="check_circle" size={11} /> verified</>}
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
                    <Badge tone="plain">Ready</Badge>
                  )}
                  <Button
                    size="sm"
                    variant="quiet"
                    icon={row.revoked ? 'refresh' : 'trash'}
                    onClick={async () => {
                      try {
                        const result = await adminSetKeyRevocation(row.id, !row.revoked, row.revoked ? 'Restored by owner' : 'Cancelled by owner');
                        if (!result.ok) return setError(result.message);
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
          <CardHead title="Accounts" icon="user" actions={<Badge tone="plain">{totals.active} active</Badge>} />
          <div className="rows">
            {accounts.length === 0 && (
              <div className="row-item">
                <Icon name="user" size={16} />
                <div className="row-main">
                  <span className="row-title">No accounts</span>
                  <span className="row-sub">No sign-ups yet.</span>
                </div>
              </div>
            )}
            {accounts.map((row) => (
              <div className="row-item admin-account-row" key={row.user_id}>
                <div className="row-main" style={{ minWidth: 0 }}>
                  <span className="row-title truncate">{row.email}</span>
                  <span className="row-sub">
                    {row.whatsapp ? `+${row.whatsapp}` : 'No WhatsApp'}
                    {row.whatsapp_verified ? ' · verified' : ' · unverified'}
                    {` · joined ${shortDate(row.joined_on)}`}
                  </span>
                </div>
                {planBadge(row.plan)}
                <span className="tiny muted admin-countdown">
                  {row.plan === 'LF' ? 'Lifetime' : row.expires_at ? <LicenseCountdown expires={row.expires_at} compact /> : row.plan === 'FR' ? '—' : 'No expiry'}
                </span>
                {row.suspended && <Badge tone="danger">On hold</Badge>}
                <Button size="sm" variant="quiet" icon="settings" onClick={() => openManage(row)}>Manage</Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {tab === 'models' && (
        <Card flush>
          <CardHead
            title="Scalemo models"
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
                    vision: true,
                    enabled: true,
                    sort: (models[models.length - 1]?.sort ?? 0) + 1,
                  })
                }
              >
                Add model
              </Button>
            }
          />
          <div className="card-body col" style={{ gap: 8 }}>
            {models.length === 0 && <span className="small muted">No models configured.</span>}
            {models.map((model) => (
              <div className="admin-model-row" key={model.id}>
                <ScalemoModelMark model={model} size={22} />
                <div className="row-main" style={{ minWidth: 0 }}>
                  <span className="row-title">{model.name}</span>
                  <span className="row-sub truncate">{upstreamLabel(model.upstream)} · {model.upstream}</span>
                </div>
                <Badge tone={model.enabled ? 'ok' : 'plain'}>{model.enabled ? 'On' : 'Off'}</Badge>
                {model.vision && <Badge tone="plain">Vision</Badge>}
                <Badge tone={model.key_set ? 'ok' : 'warn'}>{model.key_set ? 'Key' : 'No key'}</Badge>
                <Button size="sm" variant="quiet" icon="pen" onClick={() => { setModelDraft(model); setModelKey(''); }}>
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="quiet"
                  icon="trash"
                  disabled={modelBusy}
                  onClick={async () => {
                    if (!window.confirm(`Remove ${model.name}?`)) return;
                    setModelBusy(true);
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

      {tab === 'log' && (
        <Card flush>
          <CardHead title="Activity" icon="activity" actions={<Badge tone="plain">{log.length} entries</Badge>} />
          <div className="rows">
            {log.length === 0 && (
              <div className="row-item">
                <Icon name="activity" size={16} />
                <div className="row-main"><span className="row-title">Nothing logged yet</span></div>
              </div>
            )}
            {log.map((entry) => (
              <div className="row-item" key={`${entry.at}-${entry.action}-${entry.email}`}>
                <Icon
                  name={entry.action === 'key_minted' ? 'key' : entry.action === 'suspend' ? 'lock' : entry.action === 'remove' ? 'trash' : 'activity'}
                  size={16}
                />
                <div className="row-main">
                  <span className="row-title">{entry.action.replace(/_/g, ' ')}</span>
                  <span className="row-sub truncate">
                    {entry.email || 'unknown'} · {entry.reason || '—'}
                  </span>
                </div>
                <span className="tiny muted nowrap">{shortDate(entry.at)}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Modal
        open={Boolean(managed)}
        onClose={() => setManaged(null)}
        title={managed?.email ?? 'Account'}
        icon="user"
        width={620}
        footer={
          <>
            <Button variant="quiet" onClick={() => setManaged(null)}>Close</Button>
            <Button variant="quiet" onClick={() => void saveManaged(false)} disabled={manageBusy}>Save number</Button>
            <Button variant="primary" icon="check" loading={manageBusy} onClick={() => void saveManaged(true)}>
              Activate plan
            </Button>
          </>
        }
      >
        {managed && (
          <div className="col" style={{ gap: 14 }}>
            <div className="row wrap" style={{ gap: 8 }}>
              {planBadge(managed.plan)}
              {managed.expires_at && <span className="small"><LicenseCountdown expires={managed.expires_at} compact /></span>}
              {managed.suspended && <Badge tone="danger">On hold</Badge>}
            </div>

            <div className="grid grid-2" style={{ gap: 12 }}>
              <Field label="Plan">
                <Select
                  value={managePlan}
                  onChange={(value) => setManagePlan(value)}
                  options={[
                    { value: 'starter', label: 'Starter' },
                    { value: 'pro', label: 'Pro' },
                    { value: 'lifetime', label: 'Lifetime' },
                    { value: 'free', label: 'Free' },
                  ]}
                />
              </Field>
              <Field label="Duration">
                <div className="row" style={{ gap: 8 }}>
                  <TextInput
                    inputMode="numeric"
                    value={manageDuration}
                    disabled={managePlan === 'lifetime' || managePlan === 'free'}
                    onChange={(event) => setManageDuration(event.target.value.replace(/\D/g, ''))}
                  />
                  <Select
                    value={manageUnit}
                    onChange={(value) => setManageUnit(value as DurationUnit)}
                    disabled={managePlan === 'lifetime' || managePlan === 'free'}
                    options={[{ value: 'days', label: 'Days' }, { value: 'hours', label: 'Hours' }]}
                  />
                </div>
              </Field>
            </div>

            <Field label="WhatsApp">
              <TextInput
                icon="message"
                value={manageWhatsapp}
                placeholder="8801XXXXXXXXX"
                onChange={(event) => {
                  setManageWhatsapp(event.target.value);
                  setManageVerified(false);
                }}
              />
            </Field>
            <div className="verify-row">
              <Switch checked={manageVerified} onChange={setManageVerified} label="Email and WhatsApp verified" />
              <Button
                size="sm"
                variant="quiet"
                onClick={() =>
                  void openExternal(
                    `https://wa.me/${normaliseNumber(manageWhatsapp) || WHATSAPP_NUMBER}?text=${encodeURIComponent(
                      `Scalmo licence check for ${managed.email}.`,
                    )}`,
                  )
                }
              >
                <span className="row" style={{ gap: 7 }}><BrandLogo slug="whatsapp" size={14} />WhatsApp</span>
              </Button>
            </div>

            <div className="row wrap" style={{ gap: 8 }}>
              <Button size="sm" variant="quiet" icon="diamond" loading={manageBusy} onClick={() => void accountAction('free')}>
                Deactivate
              </Button>
              {managed.suspended ? (
                <Button size="sm" variant="quiet" icon="unlock" loading={manageBusy} onClick={() => void accountAction('release')}>
                  Release hold
                </Button>
              ) : (
                <Button size="sm" variant="quiet" icon="lock" loading={manageBusy} onClick={() => void accountAction('hold')}>
                  Hold 7 days
                </Button>
              )}
              <Button size="sm" variant="quiet" icon="rotate" loading={manageBusy} onClick={() => void accountAction('reset')}>
                Reset 2FA
              </Button>
              <Button
                size="sm"
                variant="danger"
                icon="trash"
                loading={manageBusy}
                onClick={() => {
                  if (window.confirm(`Remove ${managed.email}?`)) void accountAction('remove');
                }}
              >
                Remove
              </Button>
            </div>

            <div className="tiny muted">
              {managed.key ? `Key ${managed.key}` : 'No licence key'}
              {managed.activated_at ? ` · started ${shortDate(managed.activated_at)}` : ''}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(modelDraft)}
        onClose={() => { setModelDraft(null); setModelKey(''); }}
        title={modelDraft?.id ? `Edit ${modelDraft.name}` : 'Add model'}
        icon="model"
        width={620}
        footer={
          <>
            <Button variant="quiet" onClick={() => { setModelDraft(null); setModelKey(''); }}>Close</Button>
            <Button
              variant="primary"
              icon="check"
              loading={modelBusy}
              onClick={async () => {
                if (!modelDraft) return;
                if (!modelDraft.id.trim() || !modelDraft.name.trim() || !modelDraft.upstream.trim()) {
                  setError('Name, id and upstream model are required.');
                  return;
                }
                setModelBusy(true);
                setError(null);
                try {
                  await saveFullModel({ ...modelDraft, id: modelDraft.id.trim(), name: modelDraft.name.trim(), upstream: modelDraft.upstream.trim() }, modelKey);
                  toast.ok('Model saved');
                  setModelDraft(null);
                  setModelKey('');
                  await load();
                } catch (caught) {
                  setError(caught instanceof Error ? caught.message : 'The model could not be saved.');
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
            <div className="grid grid-2" style={{ gap: 12 }}>
              <Field label="Name">
                <TextInput
                  value={modelDraft.name}
                  onChange={(event) => setModelDraft({ ...modelDraft, name: event.target.value })}
                  placeholder="Scalemo Flash"
                />
              </Field>
              <Field label="Model id">
                <TextInput
                  value={modelDraft.id}
                  disabled={Boolean(modelDraft.key_set) || models.some((entry) => entry.id === modelDraft.id)}
                  onChange={(event) => setModelDraft({ ...modelDraft, id: event.target.value })}
                  placeholder="scalmo-flash"
                  spellCheck={false}
                />
              </Field>
              <Field label="Provider">
                <Select
                  value={modelDraft.provider}
                  onChange={(value) => setModelDraft({ ...modelDraft, provider: value as FullModel['provider'] })}
                  options={FULL_MODEL_PROVIDERS.map((entry) => ({ value: entry.value, label: entry.label }))}
                />
              </Field>
              <Field label="Upstream model">
                <TextInput
                  value={modelDraft.upstream}
                  onChange={(event) => setModelDraft({ ...modelDraft, upstream: event.target.value })}
                  placeholder="deepseek/deepseek-v4.1-flash"
                  spellCheck={false}
                />
              </Field>
            </div>
            <Field label="Provider key">
              <TextInput
                type="password"
                value={modelKey}
                onChange={(event) => setModelKey(event.target.value)}
                placeholder={modelDraft.key_set ? 'Saved · leave blank to keep' : 'Paste key'}
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
            <div className="row wrap" style={{ gap: 18 }}>
              <Switch checked={modelDraft.vision} onChange={(value) => setModelDraft({ ...modelDraft, vision: value })} label="Vision" />
              <Switch checked={modelDraft.enabled} onChange={(value) => setModelDraft({ ...modelDraft, enabled: value })} label="Enabled" />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
