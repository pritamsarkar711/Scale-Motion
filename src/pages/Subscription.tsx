import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../components/Icons';
import { Badge, Button, Card, CardHead, Field, Notice, PageHead, TextInput } from '../components/ui';
import { useSession } from '../state/session';
import { openExternal } from '../lib/platform';
import {
  activate2fa,
  cloudLicensing,
  disable2fa,
  enroll2fa,
  listDevices,
  PLAN_META,
  twoFactorStatus,
  type DeviceRow,
  type Enrolment,
  type ScalmoPlanCode,
  type TwoFactorStatus,
} from '../lib/scalmo';
import { deviceId, deviceLabel } from '../lib/device';
import { toast } from '../state/ui';

const WHATSAPP = '8801887799071';

function waLink(message: string): string {
  return `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(message)}`;
}

const PLANS: { code: ScalmoPlanCode; features: string[]; tone?: 'best' }[] = [
  { code: 'FR', features: ['8 renders at 1080p', 'Every tool unlocked', 'Free models included', 'No watermark, ever'] },
  { code: 'ST', features: ['4K renders, unlimited', '12-image batches', 'Every free model', 'One PC, one phone'] },
  {
    code: 'PR',
    features: ['8K and every tool', '48-image batches, sequences', 'Premium neural packs', 'Priority catalogue updates', 'One PC, one phone'],
    tone: 'best',
  },
  { code: 'LF', features: ['Everything in Pro', 'No renewal to remember', 'One PC, one phone', 'Same key on both'] },
];

const TRIAL_MESSAGE = 'Hi, I want the Scalmo trial unlocked.';

async function copy(value: string, label: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.ok(`${label} copied`);
  } catch {
    toast.error('The clipboard is not available here.');
  }
}

export default function SubscriptionPage() {
  const navigate = useNavigate();
  const plan = useSession((s) => s.plan);
  const planCode = useSession((s) => s.planCode);
  const planName = useSession((s) => s.planName);
  const planExpires = useSession((s) => s.planExpires);
  const admin = useSession((s) => s.admin);
  const mode = useSession((s) => s.mode);
  const user = useSession((s) => s.user);
  const needsCode = useSession((s) => s.needsCode);
  const offline = useSession((s) => s.offline);
  const license = useSession((s) => s.license);
  const activateLicense = useSession((s) => s.activateLicense);
  const refreshPlan = useSession((s) => s.refreshPlan);
  const bindDevice = useSession((s) => s.bindDevice);
  const unbindDevice = useSession((s) => s.unbindDevice);

  const [key, setKey] = useState('');
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [twoFactor, setTwoFactor] = useState<TwoFactorStatus | null>(null);
  const [deviceBusy, setDeviceBusy] = useState<string | null>(null);

  const cloud = cloudLicensing() && mode === 'cloud' && Boolean(user);
  const thisPc = deviceId();

  const loadDesk = useCallback(async () => {
    if (!cloud) return;
    try {
      const [rows, status] = await Promise.all([listDevices(), twoFactorStatus()]);
      setDevices(rows);
      setTwoFactor(status);
    } catch {
      /* the status cards simply stay empty until the desk answers */
    }
  }, [cloud]);

  useEffect(() => {
    void loadDesk();
  }, [loadDesk]);

  async function activate() {
    setBusy(true);
    const result = await activateLicense(key, force);
    setBusy(false);
    setMessage({ ok: result.ok, text: result.message });
    if (result.ok) {
      setKey('');
      setForce(false);
      toast.ok(result.message);
      await loadDesk();
    }
  }

  const windowsSlot = devices.find((d) => d.platform === 'windows');
  const current = planCode ? PLAN_META[planCode] : null;

  return (
    <div className="fade-in content-narrow">
      <PageHead
        icon="diamond"
        title="Plan"
        sub="Scalmo sells the licence: one key, one Windows PC, one Android phone. Premium models, unlimited renders and the vector generators come with Starter and above."
        badge={
          plan === 'pro' ? (
            <Badge tone="pro" icon="diamond">
              {planName}
            </Badge>
          ) : (
            <Badge tone="free">{planName}</Badge>
          )
        }
        actions={
          <>
            {admin && (
              <Button icon="key" onClick={() => navigate('/app/admin')}>
                Admin desk
              </Button>
            )}
            <Button icon="refresh" onClick={() => void refreshPlan().then(loadDesk)}>
              Refresh
            </Button>
          </>
        }
      />

      {needsCode && (
        <Notice tone="warn" icon="lock" style={{ marginBottom: 16 }}>
          Two-factor verification is waiting. Enter the code from your authenticator to unlock this session.
        </Notice>
      )}
      {offline && (
        <Notice tone="warn" icon="cloud" style={{ marginBottom: 16 }}>
          The licence desk could not be reached. This PC is running on its last verified licence until the desk answers again.
        </Notice>
      )}

      <Card flush style={{ marginBottom: 16 }}>
        <CardHead
          title="Current licence"
          icon="key"
          actions={<Badge tone={cloud ? 'ok' : 'plain'}>{cloud ? 'Scalmo cloud' : mode === 'local' ? 'Offline account' : 'Not signed in'}</Badge>}
        />
        <div className="card-body">
          <div className="grid grid-3" style={{ gap: 14 }}>
            <div className="col" style={{ gap: 3 }}>
              <span className="label">Plan</span>
              <span className="strong">{current ? current.name : 'Trial'}</span>
              <span className="tiny muted">{current ? current.blurb : 'Sign in to read the licence on this account.'}</span>
            </div>
            <div className="col" style={{ gap: 3 }}>
              <span className="label">Valid until</span>
              <span className="strong">
                {planExpires ? new Date(planExpires).toLocaleDateString(undefined, { dateStyle: 'medium' }) : plan === 'pro' ? 'No expiry' : '—'}
              </span>
              <span className="tiny muted">{planExpires ? 'Renews when the seller issues the next key.' : 'Lifetime keys never expire.'}</span>
            </div>
            <div className="col" style={{ gap: 3 }}>
              <span className="label">Windows slot</span>
              <span className="strong" style={{ fontFamily: 'var(--mono)', fontSize: 13 }}>
                {windowsSlot ? windowsSlot.device_id : 'free'}
              </span>
              <span className="tiny muted">
                {windowsSlot?.device_id === thisPc ? 'This PC holds the slot.' : windowsSlot ? 'Bound to another PC.' : 'No PC bound yet.'}
              </span>
            </div>
          </div>

          {license?.payload.email && (
            <div className="row wrap" style={{ gap: 8, marginTop: 14 }}>
              <Badge tone="plain" icon="check">
                Offline licence · {license.payload.email}
              </Badge>
              {license.payload.exp && <Badge tone="plain">Until {license.payload.exp}</Badge>}
            </div>
          )}
        </div>
      </Card>

      <div className="grid grid-2" style={{ marginBottom: 16 }}>
        <Card>
          <div className="col" style={{ gap: 12 }}>
            <div className="row-between">
              <div className="col" style={{ gap: 2 }}>
                <span className="label">Activate a key</span>
                <h2 style={{ fontSize: 18 }}>Paste what the seller sent</h2>
              </div>
              <Badge tone="plain">SCALMO-XXXX-XXXX-XXXX</Badge>
            </div>
            <Field
              label="Licence key"
              hint={
                cloud
                  ? 'A SCALMO-… key is checked on the desk, claimed by this account and bound to this PC in one step. A signed SM1.… key works offline.'
                  : 'Sign in to a cloud account first. Scalmo keys are claimed by an account, not by a machine.'
              }
            >
              <TextInput
                id="licence-input"
                icon="key"
                placeholder="SCALMO-0000-0000-0000"
                value={key}
                onChange={(event) => setKey(event.target.value.toUpperCase())}
                disabled={!cloud || busy}
                style={{ fontFamily: 'var(--mono)', letterSpacing: '0.04em' }}
              />
            </Field>
            <label className="row" style={{ gap: 8, alignItems: 'center', cursor: cloud ? 'pointer' : 'default' }}>
              <input type="checkbox" checked={force} onChange={(event) => setForce(event.target.checked)} disabled={!cloud} />
              <span className="small muted">Use this PC instead, even if another PC holds the slot</span>
            </label>
            {message && (
              <Notice tone={message.ok ? 'ok' : 'danger'} icon={message.ok ? 'check_circle' : 'x'}>
                {message.text}
              </Notice>
            )}
            <div className="row wrap" style={{ gap: 8 }}>
              <Button variant="primary" icon="diamond" loading={busy} disabled={!cloud || !key.trim()} onClick={() => void activate()}>
                Activate
              </Button>
              {!cloud && (
                <Button variant="quiet" icon="user" onClick={() => navigate('/auth')}>
                  Sign in
                </Button>
              )}
              <Button variant="quiet" icon="message" onClick={() => void openExternal(waLink('Hi, I need a Scalmo licence key.'))}>
                Ask on WhatsApp
              </Button>
            </div>
            <span className="tiny muted">Payment is bKash or Nagad, settled in the same chat: 01887 799071.</span>
          </div>
        </Card>

        <Card>
          <div className="col" style={{ gap: 12 }}>
            <div className="row-between">
              <div className="col" style={{ gap: 2 }}>
                <span className="label">This PC</span>
                <h2 style={{ fontSize: 18 }}>Device and security</h2>
              </div>
              <Badge tone="plain" icon="monitor">
                {deviceLabel()}
              </Badge>
            </div>
            <div className="col" style={{ gap: 4 }}>
              <span className="tiny muted">Device id</span>
              <div className="row" style={{ gap: 8 }}>
                <code style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>{thisPc}</code>
                <button type="button" className="icon-btn" aria-label="Copy device id" onClick={() => void copy(thisPc, 'Device id')}>
                  <Icon name="copy" size={14} />
                </button>
              </div>
            </div>
            <div className="row wrap" style={{ gap: 8 }}>
              <Button
                icon="link"
                loading={deviceBusy === 'bind'}
                disabled={!cloud}
                onClick={async () => {
                  setDeviceBusy('bind');
                  const result = await bindDevice(false);
                  setDeviceBusy(null);
                  result.ok ? toast.ok(result.message) : toast.error(result.message);
                  await loadDesk();
                }}
              >
                Bind this PC
              </Button>
              <Button
                variant="quiet"
                icon="unlock"
                loading={deviceBusy === 'unbind'}
                disabled={!cloud}
                onClick={async () => {
                  setDeviceBusy('unbind');
                  const result = await unbindDevice();
                  setDeviceBusy(null);
                  result.ok ? toast.info(result.message) : toast.error(result.message);
                  await loadDesk();
                }}
              >
                Release slot
              </Button>
            </div>

            <div className="rows" style={{ border: '1px solid var(--line)', borderRadius: 3 }}>
              {devices.length === 0 && (
                <div className="row-item">
                  <Icon name="monitor" size={16} />
                  <div className="row-main">
                    <span className="row-title">No bound devices</span>
                    <span className="row-sub">Activating a key binds this PC automatically.</span>
                  </div>
                </div>
              )}
              {devices.map((device) => (
                <div className="row-item" key={`${device.platform}-${device.device_id}`}>
                  <Icon name={device.platform === 'windows' ? 'monitor' : 'crop'} size={16} />
                  <div className="row-main">
                    <span className="row-title">
                      {device.device_name || device.platform} {device.device_id === thisPc && <span className="tiny muted">· this PC</span>}
                    </span>
                    <span className="row-sub" style={{ fontFamily: 'var(--mono)' }}>
                      {device.platform} · {device.device_id}
                    </span>
                  </div>
                  <span className="tiny muted">{new Date(device.bound_at).toLocaleDateString()}</span>
                </div>
              ))}
            </div>
          </div>
        </Card>
      </div>

      <div className="grid grid-2" style={{ marginBottom: 16 }}>
        {PLANS.map(({ code, features, tone }) => {
          const meta = PLAN_META[code];
          const isCurrent = planCode === code || (planCode === null && code === 'FR');
          return (
            <Card key={code} style={tone === 'best' ? { borderColor: 'var(--line-strong)' } : undefined}>
              <div className="col" style={{ gap: 12 }}>
                <div className="row-between">
                  <div className="col" style={{ gap: 2 }}>
                    <span className="label">{meta.name}</span>
                    <h2 style={{ fontSize: 20 }}>{meta.blurb}</h2>
                  </div>
                  {tone === 'best' ? (
                    <Badge tone="pro" icon="diamond">
                      Best
                    </Badge>
                  ) : isCurrent ? (
                    <Badge tone="ok" icon="check">
                      Current
                    </Badge>
                  ) : null}
                </div>
                <div className="row" style={{ gap: 6, alignItems: 'baseline' }}>
                  <span className="stat-value" style={{ fontSize: 26 }}>
                    {meta.price}
                  </span>
                  <span className="tiny muted">{meta.cadence}</span>
                </div>
                <div className="col" style={{ gap: 7 }}>
                  {features.map((feature) => (
                    <div className="row" key={feature} style={{ gap: 8, alignItems: 'flex-start' }}>
                      <Icon name="check" size={14} style={{ color: 'var(--muted)', marginTop: 3 }} />
                      <span className="small">{feature}</span>
                    </div>
                  ))}
                </div>
                {code === 'FR' ? (
                  <Button icon="message" block onClick={() => void openExternal(waLink(TRIAL_MESSAGE))}>
                    Ask for the trial
                  </Button>
                ) : (
                  <Button
                    variant={tone === 'best' ? 'primary' : undefined}
                    icon="external"
                    block
                    onClick={() =>
                      void openExternal(
                        waLink(`Hi, I want Scalmo ${meta.name} (${meta.price} / ${meta.cadence}). Please send a license key.`),
                      )
                    }
                  >
                    {`Get ${meta.name}`}
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <TwoFactorCard
        cloud={cloud}
        status={twoFactor}
        onChanged={loadDesk}
        email={user?.email ?? ''}
      />

    </div>
  );
}

function TwoFactorCard({
  cloud,
  status,
  onChanged,
  email,
}: {
  cloud: boolean;
  status: TwoFactorStatus | null;
  onChanged: () => Promise<void>;
  email: string;
}) {
  const [password, setPassword] = useState('');
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [disableCode, setDisableCode] = useState('');
  const [disablePassword, setDisablePassword] = useState('');
  const [disabling, setDisabling] = useState(false);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const result = await enroll2fa(password, 'Scale Motion');
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setEnrolment(result);
      setPassword('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The setup could not start.');
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const result = await activate2fa(code);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      toast.ok(result.message);
      setEnrolment(null);
      setCode('');
      await onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That code did not match.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card flush>
      <CardHead
        title="Two-factor"
        icon="lock"
        actions={<Badge tone={status?.enabled ? 'ok' : 'plain'}>{status?.enabled ? 'On' : status?.pending ? 'Pending' : 'Off'}</Badge>}
      />
      <div className="card-body">
        <div className="col" style={{ gap: 12 }}>
          {!cloud && <span className="small muted">Sign in to a cloud account to manage two-factor protection.</span>}

          {cloud && status?.enabled && (
            <>
              <p className="small muted" style={{ margin: 0 }}>
                An authenticator is attached{status.friendly_name ? ` (${status.friendly_name})` : ''}. Every new session has to pass a code
                before the plan unlocks. Keep the recovery note: if the phone is lost, the owner clears it from the admin desk.
              </p>
              <div className="grid grid-2" style={{ gap: 10 }}>
                <Field label="Current code">
                  <TextInput
                    icon="key"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="000000"
                    value={disableCode}
                    onChange={(event) => setDisableCode(event.target.value.replace(/\D/g, ''))}
                  />
                </Field>
                <Field label="Password">
                  <TextInput
                    type="password"
                    icon="lock"
                    placeholder="Confirm it is you"
                    value={disablePassword}
                    onChange={(event) => setDisablePassword(event.target.value)}
                  />
                </Field>
              </div>
              <Button
                variant="quiet"
                icon="unlock"
                loading={disabling}
                disabled={disableCode.length !== 6 || !disablePassword}
                onClick={async () => {
                  setDisabling(true);
                  setError(null);
                  try {
                    const result = await disable2fa(disableCode, disablePassword);
                    if (!result.ok) setError(result.message);
                    else {
                      toast.info(result.message);
                      setDisableCode('');
                      setDisablePassword('');
                      await onChanged();
                    }
                  } catch (caught) {
                    setError(caught instanceof Error ? caught.message : 'Two-factor could not be turned off.');
                  } finally {
                    setDisabling(false);
                  }
                }}
              >
                Turn off two-factor
              </Button>
            </>
          )}

          {cloud && !status?.enabled && !enrolment && (
            <>
              <p className="small muted" style={{ margin: 0 }}>
                Attach Google Authenticator, Aegis or any TOTP app. Codes protect the licence desk even if the password leaks. Confirm with your
                account password to begin.
              </p>
              <div className="row" style={{ gap: 8, alignItems: 'flex-end' }}>
                <Field label="Account password" style={{ flex: 1 }}>
                  <TextInput
                    type="password"
                    icon="lock"
                    placeholder={email}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </Field>
                <Button icon="lock" loading={busy} disabled={!password} onClick={() => void start()}>
                  Start setup
                </Button>
              </div>
            </>
          )}

          {enrolment && (
            <>
              <Notice tone="ok" icon="info">
                Add this secret to your authenticator, then confirm with the next code.
              </Notice>
              <div className="col" style={{ gap: 6 }}>
                <span className="label">Secret</span>
                <div className="row" style={{ gap: 8 }}>
                  <code style={{ fontFamily: 'var(--mono)', fontSize: 13, letterSpacing: '0.08em' }}>{enrolment.secret}</code>
                  <button type="button" className="icon-btn" aria-label="Copy secret" onClick={() => void copy(enrolment.secret, 'Secret')}>
                    <Icon name="copy" size={14} />
                  </button>
                </div>
                <span className="tiny muted break-all" style={{ wordBreak: 'break-all' }}>
                  {enrolment.uri}
                </span>
              </div>
              <div className="row" style={{ gap: 8, alignItems: 'flex-end' }}>
                <Field label="Six-digit code" style={{ flex: 1 }}>
                  <TextInput
                    icon="key"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="000000"
                    value={code}
                    onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
                  />
                </Field>
                <Button variant="primary" icon="check" loading={busy} disabled={code.length !== 6} onClick={() => void confirm()}>
                  Confirm
                </Button>
              </div>
            </>
          )}

          {status?.note && <Notice tone="warn" icon="info">{status.note}</Notice>}
          {error && (
            <Notice tone="danger" icon="x">
              {error}
            </Notice>
          )}
        </div>
      </div>
    </Card>
  );
}
