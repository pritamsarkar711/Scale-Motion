import { useState } from 'react';
import { Icon } from '../components/Icons';
import { Badge, Button, Card, CardHead, Field, Notice, PageHead, TextInput } from '../components/ui';
import { useSession } from '../state/session';
import { licenseConfigured } from '../lib/license';
import { openExternal } from '../lib/platform';
import { toast } from '../state/ui';

const UPGRADE_URL = (import.meta.env.VITE_UPGRADE_URL as string | undefined)?.trim() || '';

const FREE_FEATURES = [
  'All built-in resamplers',
  'Free AI models: Swin2SR x2, ISNet, U2Net, Silueta',
  'HTML → PNG, JPG, EPS and MP4',
  '3 motion renders per day',
  '12 backgrounds per day',
  'Gemini, NVIDIA and OpenRouter free models',
];

const PRO_FEATURES = [
  'Everything in Free',
  'Real-ESRGAN and Real-CUGAN GPU engines',
  'Swin2SR x4 and BiRefNet HR models',
  'Unlimited motion and background renders',
  'EPS, SVG and AI vector generators',
  'DeepSeek, GLM and Qwen premium models',
  'Priority model catalogue updates',
];

export default function SubscriptionPage() {
  const plan = useSession((s) => s.plan);
  const license = useSession((s) => s.license);
  const activateLicense = useSession((s) => s.activateLicense);
  const deactivateLicense = useSession((s) => s.deactivateLicense);
  const refreshPlan = useSession((s) => s.refreshPlan);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  return (
    <div className="fade-in content-narrow">
      <PageHead
        icon="diamond"
        title="Plan"
        sub="Pro unlocks the premium models, unlimited renders and the vector generators."
        badge={plan === 'pro' ? <Badge tone="pro" icon="diamond">Pro active</Badge> : <Badge tone="free">Free</Badge>}
        actions={
          <Button icon="refresh" onClick={() => void refreshPlan()}>
            Refresh plan
          </Button>
        }
      />

      <div className="grid grid-2" style={{ marginBottom: 16 }}>
        <Card>
          <div className="col" style={{ gap: 12 }}>
            <div className="row-between">
              <div className="col" style={{ gap: 2 }}>
                <span className="label">Free</span>
                <h2>Studio basics</h2>
              </div>
              <span className="stat-value">$0</span>
            </div>
            <div className="col" style={{ gap: 7 }}>
              {FREE_FEATURES.map((feature) => (
                <div className="row" key={feature} style={{ gap: 8, alignItems: 'flex-start' }}>
                  <Icon name="check" size={14} style={{ color: 'var(--muted)', marginTop: 3 }} />
                  <span className="small">{feature}</span>
                </div>
              ))}
            </div>
            <Button disabled={plan === 'free'} icon={plan === 'free' ? 'check' : undefined} block>
              {plan === 'free' ? 'Current plan' : 'Included with Pro'}
            </Button>
          </div>
        </Card>

        <Card style={{ borderColor: 'var(--line-strong)' }}>
          <div className="col" style={{ gap: 12 }}>
            <div className="row-between">
              <div className="col" style={{ gap: 2 }}>
                <span className="label">Pro</span>
                <h2>Full studio</h2>
              </div>
              <Badge tone="pro" icon="diamond">Recommended</Badge>
            </div>
            <div className="col" style={{ gap: 7 }}>
              {PRO_FEATURES.map((feature) => (
                <div className="row" key={feature} style={{ gap: 8, alignItems: 'flex-start' }}>
                  <Icon name="check" size={14} style={{ color: 'var(--ok)', marginTop: 3 }} />
                  <span className="small">{feature}</span>
                </div>
              ))}
            </div>
            {plan === 'pro' ? (
              <Button variant="primary" icon="check" block disabled>
                Pro is active
              </Button>
            ) : UPGRADE_URL ? (
              <Button variant="primary" icon="arrow-up-right" block onClick={() => void openExternal(UPGRADE_URL)}>
                Upgrade to Pro
              </Button>
            ) : (
              <Button variant="primary" icon="key" block onClick={() => document.getElementById('licence-input')?.focus()} >
                Activate a licence
              </Button>
            )}
            <span className="tiny muted">
              Checkout is opened in your browser. Your plan is verified on the server and synced to this device.
            </span>
          </div>
        </Card>
      </div>

      <Card flush style={{ marginBottom: 16 }}>
        <CardHead title="Licence activation" icon="key" actions={<Badge tone="plain">Offline</Badge>} />
        <div className="card-body">
          <div className="col" style={{ gap: 12 }}>
            <Field
              label="Licence key"
              hint={
                licenseConfigured
                  ? 'Paste the key from your purchase email. It is verified with an Ed25519 signature on this device.'
                  : 'This build has no licence public key configured, so offline keys cannot be verified. Use a cloud account or set VITE_LICENSE_PUBLIC_KEY when building.'
              }
            >
              <TextInput
                id="licence-input"
                icon="key"
                placeholder="SM1.…"
                value={key}
                onChange={(event) => setKey(event.target.value)}
                disabled={plan === 'pro' || !licenseConfigured}
              />
            </Field>
            {message && <Notice tone={message.ok ? 'ok' : 'danger'} icon={message.ok ? 'check_circle' : 'circle-x'}>{message.text}</Notice>}
            <div className="row wrap" style={{ gap: 8 }}>
              <Button
                variant="primary"
                icon="diamond"
                loading={busy}
                disabled={!key.trim() || plan === 'pro' || !licenseConfigured}
                onClick={async () => {
                  setBusy(true);
                  const result = await activateLicense(key);
                  setBusy(false);
                  setMessage({ ok: result.ok, text: result.message });
                  if (result.ok) {
                    toast.ok(result.message);
                    setKey('');
                  }
                }}
              >
                Activate
              </Button>
              {license && (
                <Button
                  variant="quiet"
                  icon="trash"
                  onClick={async () => {
                    await deactivateLicense();
                    toast.info('Licence removed from this device');
                    setMessage({ ok: true, text: 'Licence removed. The plan is back to Free.' });
                  }}
                >
                  Deactivate
                </Button>
              )}
              {license?.payload.email && <span className="tiny muted">Licensed to {license.payload.email}</span>}
              {license?.payload.exp && <span className="tiny muted">Valid until {license.payload.exp}</span>}
            </div>
          </div>
        </div>
      </Card>

      <div className="grid grid-2">
        <Card>
          <div className="col" style={{ gap: 8 }}>
            <span className="strong" style={{ fontSize: 13 }}>How billing works</span>
            <p className="small muted">
              Cloud plans are stored on your account and checked when the app starts. If you cancel, the app returns to Free at the end of
              the billing period. Offline licences are signed keys that expire on the date they carry.
            </p>
          </div>
        </Card>
        <Card>
          <div className="col" style={{ gap: 8 }}>
            <span className="strong" style={{ fontSize: 13 }}>Used on more than one machine?</span>
            <p className="small muted">
              Sign in with the same account to use Pro on every machine, or activate the same offline key on up to three devices.
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
}
