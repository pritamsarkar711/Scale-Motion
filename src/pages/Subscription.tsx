import { useCallback, useEffect, useState } from 'react';
import * as QRCode from 'qrcode/lib/browser';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../components/Icons';
import { Badge, Button, Card, CardHead, Field, Notice, PageHead, TextInput } from '../components/ui';
import { BrandLogo } from '../components/brand/BrandLogo';
import { LicenseCountdown } from '../components/LicenseCountdown';
import { SocialLogo } from '../components/SocialLogo';
import { useSession } from '../state/session';
import { openExternal } from '../lib/platform';
import { WHATSAPP_NUMBER } from '../lib/links';
import { PLAN_CARDS } from '../lib/plans';
import {
  activate2fa,
  cloudLicensing,
  disable2fa,
  enroll2fa,
  PLAN_META,
  setWhatsapp,
  twoFactorStatus,
  type Enrolment,
  type TwoFactorStatus,
} from '../lib/scalmo';
import { toast } from '../state/ui';

function waLink(message: string): string {
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
}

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
  const user = useSession((s) => s.user);
  const needsCode = useSession((s) => s.needsCode);
  const offline = useSession((s) => s.offline);
  const activateLicense = useSession((s) => s.activateLicense);
  const refreshPlan = useSession((s) => s.refreshPlan);
  const savedWhatsapp = useSession((s) => s.whatsapp);
  const whatsappVerified = useSession((s) => s.whatsappVerified);

  const [key, setKey] = useState('');
  const [whatsapp, setWhatsappNumber] = useState(savedWhatsapp ?? '');
  const [whatsappBusy, setWhatsappBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [twoFactor, setTwoFactor] = useState<TwoFactorStatus | null>(null);

  const cloud = cloudLicensing() && Boolean(user);

  const loadDesk = useCallback(async () => {
    if (!cloud) return;
    try {
      const status = await twoFactorStatus();
      setTwoFactor(status);
    } catch {
      /* the status cards simply stay empty until the desk answers */
    }
  }, [cloud]);

  useEffect(() => {
    void loadDesk();
  }, [loadDesk]);

  useEffect(() => {
    setWhatsappNumber(savedWhatsapp ?? '');
  }, [savedWhatsapp]);

  async function saveWhatsapp() {
    setWhatsappBusy(true);
    try {
      const result = await setWhatsapp(whatsapp);
      toast.ok(result.verified ? 'WhatsApp already verified' : 'WhatsApp saved');
      await refreshPlan();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The number could not be saved.');
    } finally {
      setWhatsappBusy(false);
    }
  }

  async function activate() {
    setBusy(true);
    const result = await activateLicense(key);
    setBusy(false);
    setMessage({ ok: result.ok, text: result.message });
    if (result.ok) {
      setKey('');
      toast.ok(result.message);
      await loadDesk();
    }
  }

  const current = planCode ? PLAN_META[planCode] : null;

  return (
    <div className="fade-in content-wide">
      <PageHead
        icon="diamond"
        title="Plan"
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
          actions={<Badge tone={cloud ? 'ok' : 'plain'}>{cloud ? 'Scalmo cloud' : 'Not signed in'}</Badge>}
        />
        <div className="card-body">
          <div className="grid grid-3" style={{ gap: 14 }}>
            <div className="col" style={{ gap: 3 }}>
              <span className="label">Plan</span>
              <span className="strong">{current ? current.name : 'Free'}</span>
            </div>
            <div className="col" style={{ gap: 3 }}>
              <span className="label">Valid until</span>
              <span className="strong">
                {planExpires ? new Date(planExpires).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : plan === 'pro' ? 'Lifetime' : 'None'}
              </span>
            </div>
            <div className="col" style={{ gap: 3 }}>
              <span className="label">Remaining</span>
              <span className="strong">
                <LicenseCountdown expires={planExpires} lifetime={planCode === 'LF' || (plan === 'pro' && !planExpires)} />
              </span>
            </div>
          </div>

          <div className="whatsapp-verify">
            <Field label="WhatsApp" htmlFor="licence-whatsapp">
              <TextInput
                id="licence-whatsapp"
                icon="message"
                placeholder="8801XXXXXXXXX"
                value={whatsapp}
                onChange={(event) => setWhatsappNumber(event.target.value)}
                disabled={!cloud || whatsappBusy}
              />
            </Field>
            <Button size="sm" variant="quiet" icon="check" loading={whatsappBusy} disabled={!cloud || !whatsapp.trim()} onClick={() => void saveWhatsapp()}>
              Save
            </Button>
            {whatsappVerified && <Badge tone="ok" icon="check_circle">Verified</Badge>}
          </div>
        </div>
      </Card>

      <Card style={{ marginBottom: 16 }}>
        <div className="licence-activate">
          <Field label="Licence key" htmlFor="licence-input">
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
          <Button variant="primary" icon="diamond" loading={busy} disabled={!cloud || !key.trim()} onClick={() => void activate()}>
            Activate
          </Button>
          {!cloud && (
            <Button variant="quiet" icon="user" onClick={() => navigate('/auth')}>
              Sign in
            </Button>
          )}
          <Button variant="quiet" onClick={() => void openExternal(waLink('Hi, I need a Scalmo licence key.'))}>
            <span className="row" style={{ gap: 7 }}>
              <BrandLogo slug="whatsapp" size={15} />
              WhatsApp
            </span>
          </Button>
        </div>
        {message && (
          <Notice tone={message.ok ? 'ok' : 'danger'} icon={message.ok ? 'check_circle' : 'x'} style={{ marginTop: 12 }}>
            {message.text}
          </Notice>
        )}
      </Card>

      <Card flush style={{ marginBottom: 16 }}>
        <div className="card-body">
          <div className="web-plan-grid">
            {PLAN_CARDS.map((entry) => {
              const isCurrent = planCode === entry.code || (planCode === null && entry.code === 'FR');
              return (
                <article key={entry.code} className={entry.best ? 'web-plan is-best' : 'web-plan'}>
                  <div className="web-plan-head">
                    <h3>{entry.name}</h3>
                    {isCurrent ? <Badge tone="ok" icon="check">Current</Badge> : entry.best ? <Badge tone="pro" icon="diamond">Best</Badge> : null}
                  </div>
                  <div className="web-plan-price">
                    <strong>{entry.price}</strong>
                    <span>{entry.cadence}</span>
                  </div>
                  <ul className="web-plan-list">
                    {entry.features.map((item) => (
                      <li key={item}><Icon name="check" size={13} />{item}</li>
                    ))}
                    {entry.missing?.map((item) => (
                      <li className="is-missing" key={item}><Icon name="minus" size={13} />{item}</li>
                    ))}
                  </ul>
                  {entry.code === 'FR' ? (
                    <Button size="sm" block disabled>{isCurrent ? 'Included' : 'Free'}</Button>
                  ) : (
                    <Button
                      size="sm"
                      block
                      variant={entry.best ? 'primary' : 'default'}
                      onClick={() =>
                        void openExternal(
                          waLink(`Hi, I want Scalmo ${entry.name} (${entry.price} per month). Please send a licence key.`),
                        )
                      }
                    >
                      <SocialLogo id="whatsapp" size={14} />
                      Message on WhatsApp
                    </Button>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      </Card>

      <TwoFactorCard cloud={cloud} status={twoFactor} onChanged={loadDesk} />

    </div>
  );
}

function TwoFactorCard({
  cloud,
  status,
  onChanged,
}: {
  cloud: boolean;
  status: TwoFactorStatus | null;
  onChanged: () => Promise<void>;
}) {
  const [password, setPassword] = useState('');
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [disableCode, setDisableCode] = useState('');
  const [disablePassword, setDisablePassword] = useState('');
  const [disabling, setDisabling] = useState(false);

  useEffect(() => {
    if (!enrolment) {
      setQr(null);
      return;
    }
    let live = true;
    void QRCode.toDataURL(enrolment.uri, {
      width: 220,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#14231e', light: '#ffffff' },
    }).then((url) => {
      if (live) setQr(url);
    }).catch(() => {
      if (live) setQr(null);
    });
    return () => { live = false; };
  }, [enrolment]);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const result = await enroll2fa(password, 'Scalmo');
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
        title="Two-step verification"
        icon="lock"
        actions={<Badge tone={status?.enabled ? 'ok' : 'plain'}>{status?.enabled ? 'On' : status?.pending ? 'Pending' : 'Off'}</Badge>}
      />
      <div className="card-body">
        <div className="col" style={{ gap: 12 }}>
          {!cloud && <span className="small muted">Sign in to manage two-factor.</span>}

          {cloud && status?.enabled && (
            <>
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
              <div className="row" style={{ gap: 8, alignItems: 'flex-end' }}>
                <Field label="Account password" style={{ flex: 1 }}>
                  <TextInput
                    type="password"
                    icon="lock"
                    placeholder="Password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </Field>
                <Button icon="lock" loading={busy} disabled={!password} onClick={() => void start()}>
                  Enable
                </Button>
              </div>
            </>
          )}

          {enrolment && (
            <>
              <div className="two-step-grid">
                <div className="two-step-qr">
                  {qr ? <img src={qr} alt="Two-step verification QR code" width={220} height={220} /> : <span className="tiny muted">Preparing QR code</span>}
                </div>
                <ol className="two-step-steps">
                  <li>Open Google Authenticator.</li>
                  <li>Scan this QR code.</li>
                  <li>Enter the six digit code below.</li>
                </ol>
              </div>
              <div className="col" style={{ gap: 6 }}>
                <span className="label">Manual setup key</span>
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
                  Activate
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
