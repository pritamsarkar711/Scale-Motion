import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../components/Icons';
import { Badge, Button, Card, CardHead, Field, Modal, Notice, PageHead, Select, TextArea, TextInput } from '../components/ui';
import { BrandLogo } from '../components/brand/BrandLogo';
import { useSession } from '../state/session';
import {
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
import { toast } from '../state/ui';

type Tab = 'keys' | 'accounts' | 'log';

const PLAN_OPTIONS = [
  { value: 'trial', label: 'Free · 5 daily runs' },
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
  const [minting, setMinting] = useState(false);

  const [action, setAction] = useState<{ kind: 'suspend' | 'remove' | 'reset'; account: AdminAccountRow } | null>(null);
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
      const [keysRows, accountRows, logRows] = await Promise.all([
        adminListKeys(appliedQuery, 120),
        adminListAccounts(appliedQuery, 120),
        adminModerationLog(30),
      ]);
      setKeys(keysRows);
      setAccounts(accountRows);
      setLog(logRows);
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
        {(['keys', 'accounts', 'log'] as Tab[]).map((value) => (
          <Button
            key={value}
            variant={tab === value ? 'primary' : 'quiet'}
            icon={value === 'keys' ? 'key' : value === 'accounts' ? 'user' : 'list'}
            onClick={() => setTab(value)}
          >
            {value === 'keys'
              ? `Keys · ${keys.length}${appliedQuery ? ' shown' : ''}`
              : value === 'accounts'
                ? `Accounts · ${accounts.length}${appliedQuery ? ' shown' : ''}`
                : 'Moderation log'}
          </Button>
        ))}
        <div className="grow" />
        {tab !== 'log' && (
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

      {tab === 'keys' && (
        <>
          <Card flush style={{ marginBottom: 16 }}>
            <CardHead
              title="Mint a key"
              icon="plus"
              actions={
                <Badge tone="plain">
                  {appliedQuery ? 'Filtered view' : `${totals.claimed} claimed · ${totals.cancelled} cancelled`}
                </Badge>
              }
            />
            <div className="card-body">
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
                <Field label="Days" hint="Empty = never expires.">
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
              <Field label="Note" style={{ marginTop: 12 }}>
                <TextInput icon="tag" placeholder="bKash ৳249, 30 days" value={note} onChange={(event) => setNote(event.target.value)} />
              </Field>
              <div className="row" style={{ gap: 8, marginTop: 12 }}>
                <Button variant="primary" icon="key" loading={minting} onClick={() => void mint()}>
                  Mint key
                </Button>
              </div>

              {minted && (
                <div style={{ marginTop: 14 }}>
                  <Notice tone="ok" icon="check_circle" action={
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
                  }>
                    <div className="col" style={{ gap: 4 }}>
                      <strong style={{ fontFamily: 'var(--mono)', letterSpacing: '0.04em' }}>{minted.license_key}</strong>
                      <span className="tiny muted">
                        {minted.plan_name} · {minted.duration_label} · {minted.expires_on ? `until ${shortDate(minted.expires_on)}` : 'no expiry'}
                      </span>
                    </div>
                  </Notice>
                  <div className="row" style={{ gap: 8, marginTop: 10 }}>
                    <Button
                      onClick={() =>
                        void openExternal(
                          `https://wa.me/${whatsapp.replace(/\D/g, '') || '8801887799071'}?text=${encodeURIComponent(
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
                </div>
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
                      {row.duration_label || 'no expiry'}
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
        open={Boolean(action)}
        onClose={() => setAction(null)}
        title={action?.kind === 'suspend' ? 'Put the account on hold' : action?.kind === 'reset' ? 'Reset two-factor' : 'Remove the account'}
        icon={action?.kind === 'remove' ? 'trash' : action?.kind === 'suspend' ? 'lock' : 'rotate'}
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
