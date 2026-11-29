import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../components/Icons';
import { BrandLogo } from '../components/brand/BrandLogo';
import {
  Badge,
  Button,
  Card,
  CardHead,
  Field,
  KV,
  Modal,
  Notice,
  PageHead,
  Range,
  Segmented,
  Select,
  Switch,
  TextInput,
} from '../components/ui';
import { useSession } from '../state/session';
import { useSettings, useUsage, type ProviderId } from '../state/settings';
import { PROVIDERS, testProvider, type ProviderModel } from '../lib/providers';
import { getAppInfo, openExternal, isDesktop } from '../lib/platform';
import { toast } from '../state/ui';
import { releaseAll } from '../engine/onnx';
import { useVault } from '../engine/vault';

export default function SettingsPage() {
  const session = useSession();
  const settings = useSettings();
  const resetUsage = useUsage((s) => s.reset);
  const [info, setInfo] = useState<{ version: string; electron: string; chrome: string; platform: string; modelsRoot: string } | null>(null);
  const [testing, setTesting] = useState<ProviderId | null>(null);
  const [discovered, setDiscovered] = useState<Partial<Record<ProviderId, ProviderModel[]>>>({});
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [nextPassword, setNextPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);

  useEffect(() => {
    void getAppInfo().then((value) =>
      setInfo({
        version: value.version,
        electron: value.electron,
        chrome: value.chrome,
        platform: value.platform,
        modelsRoot: value.modelsRoot,
      }),
    );
  }, []);

  return (
    <div className="fade-in">
      <PageHead icon="settings" title="Settings" sub="Account, AI providers and studio preferences." />

      <div className="split">
        <div className="stack">
          <Card flush>
            <CardHead title="Account" icon="user" actions={<Badge tone={session.plan === 'pro' ? 'pro' : 'free'}>{session.planName}</Badge>} />
            <div className="card-body">
              <div className="row" style={{ gap: 12, marginBottom: 12 }}>
                <span className="avatar" style={{ width: 44, height: 44, fontSize: 15, background: 'var(--surface-3)', color: 'var(--ink)', borderColor: 'var(--line-strong)' }}>
                  {(session.user?.name || 'SM').slice(0, 2).toUpperCase()}
                </span>
                <div className="col grow" style={{ gap: 2 }}>
                  <span className="strong">{session.user?.name}</span>
                  <span className="small muted truncate">{session.user?.email}</span>
                </div>
                <Badge tone="plain">{session.mode === 'cloud' ? 'Cloud' : 'Offline'}</Badge>
              </div>
              <div className="kv"><span className="kv-key">Member since</span><span className="kv-val">{session.user?.createdAt ? new Date(session.user.createdAt).toLocaleDateString() : '—'}</span></div>
              <div className="kv"><span className="kv-key">Plan</span><span className="kv-val">{session.planName}{session.planExpires ? ` · until ${new Date(session.planExpires).toLocaleDateString()}` : ''}{session.admin ? ' · owner' : ''}</span></div>
              <div className="kv"><span className="kv-key">Licence key</span><span className="kv-val">{session.license ? 'Signed key active' : session.planCode && session.planCode !== 'FR' ? `Claimed by ${session.user?.email}` : 'None'}</span></div>
              <div className="row wrap" style={{ gap: 8, marginTop: 12 }}>
                <Button size="sm" icon="key" onClick={() => setPasswordOpen(true)}>
                  Change password
                </Button>
                <Link to="/app/subscription" className="btn btn-sm">
                  <Icon name="diamond" size={15} /> Manage plan
                </Link>
                <Button size="sm" variant="danger" icon="logout" onClick={() => void session.signOut()}>
                  Sign out
                </Button>
              </div>
            </div>
          </Card>

          <div className="col" style={{ gap: 10 }}>
            <div className="row-between">
              <h2>AI providers</h2>
              <span className="tiny muted">Keys stay on this device</span>
            </div>
            {PROVIDERS.map((provider) => {
              const credentials = settings.providers[provider.id];
              const locked = provider.proOnly && session.plan !== 'pro';
              const models = discovered[provider.id] ?? provider.curated;
              const tested = credentials.status;
              return (
                <Card key={provider.id}>
                  <div className="col" style={{ gap: 12 }}>
                    <div className="row-between wrap" style={{ gap: 8 }}>
                      <div className="row" style={{ gap: 9 }}>
                        <span className="model-logo"><BrandLogo slug={provider.brand} size={17} /></span>
                        <div className="col" style={{ gap: 0 }}>
                          <span className="strong" style={{ fontSize: 13 }}>{provider.name}</span>
                          <span className="tiny muted">
                            {provider.freeTier ? 'Free tier available' : 'Paid API'} · {provider.proOnly ? 'Pro plan' : 'All plans'}
                          </span>
                        </div>
                      </div>
                      <div className="row" style={{ gap: 6 }}>
                        {locked && <Badge tone="pro">Pro</Badge>}
                        {tested === 'ok' && <Badge tone="ok" icon="check">Connected</Badge>}
                        {tested === 'error' && <Badge tone="danger">Key error</Badge>}
                        <button type="button" className="btn btn-sm btn-quiet" onClick={() => void openExternal(provider.docsUrl)}>
                          <Icon name="external" size={14} /> Get key
                        </button>
                      </div>
                    </div>

                    {locked ? (
                      <Notice tone="warn" icon="lock">
                        {provider.name} models are part of Pro. <Link to="/app/subscription">Upgrade</Link> to unlock, or use Gemini, NVIDIA or
                        OpenRouter free models today.
                      </Notice>
                    ) : (
                      <>
                        <div className="grid grid-2" style={{ gap: 10 }}>
                          <Field label="API key" htmlFor={`key-${provider.id}`}>
                            <TextInput
                              id={`key-${provider.id}`}
                              type="password"
                              icon="key"
                              placeholder={provider.keyHint}
                              value={credentials.apiKey}
                              autoComplete="off"
                              onChange={(event) => settings.setProvider(provider.id, { apiKey: event.target.value, status: undefined })}
                            />
                          </Field>
                          <Field label="Model" htmlFor={`model-${provider.id}`}>
                            <Select
                              value={credentials.model}
                              onChange={(value) => settings.setProvider(provider.id, { model: value })}
                              options={models.map((model) => ({
                                value: model.id,
                                label: `${model.name}${model.vision ? ' · vision' : ''}`,
                                group: model.tier === 'free' ? 'Free' : 'Pro',
                              }))}
                            />
                          </Field>
                        </div>
                        <div className="row wrap" style={{ gap: 8 }}>
                          <Button
                            size="sm"
                            icon="gauge"
                            loading={testing === provider.id}
                            disabled={!credentials.apiKey.trim()}
                            onClick={async () => {
                              setTesting(provider.id);
                              const result = await testProvider(provider, credentials.apiKey, credentials.model);
                              setTesting(null);
                              settings.setProvider(provider.id, {
                                status: result.ok ? 'ok' : 'error',
                                statusMessage: result.message,
                                testedAt: new Date().toISOString(),
                              });
                              if (result.models?.length) setDiscovered((prev) => ({ ...prev, [provider.id]: result.models ?? [] }));
                              if (result.ok) toast.ok(result.message);
                              else toast.error(result.message);
                            }}
                          >
                            Test key
                          </Button>
                          <Button
                            size="sm"
                            variant="quiet"
                            icon="refresh"
                            disabled={!credentials.apiKey.trim()}
                            onClick={async () => {
                              const result = await testProvider(provider, credentials.apiKey, credentials.model);
                              if (result.models?.length) {
                                setDiscovered((prev) => ({ ...prev, [provider.id]: result.models ?? [] }));
                                toast.ok(`${result.models.length} models discovered`);
                              } else {
                                toast.error(result.message);
                              }
                            }}
                          >
                            Discover models
                          </Button>
                          <Button
                            size="sm"
                            variant="quiet"
                            icon="trash"
                            disabled={!credentials.apiKey && !credentials.testedAt}
                            onClick={() => {
                              settings.clearProvider(provider.id);
                              setDiscovered((prev) => ({ ...prev, [provider.id]: undefined }));
                            }}
                          >
                            Remove key
                          </Button>
                          {credentials.statusMessage && (
                            <span className="tiny" style={{ color: credentials.status === 'error' ? 'var(--danger)' : 'var(--ok)' }}>
                              {credentials.statusMessage}
                            </span>
                          )}
                          {!credentials.apiKey && (
                            <span className="tiny muted">Free models work without a key through the offline writer.</span>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        </div>

        <div className="stack">
          <Card flush>
            <CardHead title="Studio preferences" icon="sliders" />
            <div className="card-body col" style={{ gap: 14 }}>
              <Field label="Save exports" hint={isDesktop ? 'The desktop app always asks where to save.' : 'Browser downloads go to your Downloads folder.'}>
                <Segmented
                  value={settings.defaultExportDir}
                  onChange={(value) => settings.setPreference('defaultExportDir', value)}
                  options={[
                    { value: 'ask', label: 'Ask each time' },
                    { value: 'downloads', label: 'Downloads' },
                  ]}
                  block
                />
              </Field>
              <Range
                label="JPEG quality"
                min={70}
                max={100}
                value={settings.jpegQuality}
                format={(value) => `${value}%`}
                onChange={(value) => settings.setPreference('jpegQuality', value)}
                hint="Applies to HTML → JPG and photo exports."
              />
              <Switch
                checked={settings.analyticsOptOut}
                onChange={(value) => settings.setPreference('analyticsOptOut', value)}
                label="Local-only telemetry"
                hint="Scale Motion never sends analytics. Keep this on."
              />
              <div className="row wrap" style={{ gap: 8 }}>
                <Button size="sm" variant="quiet" icon="refresh" onClick={() => resetUsage()}>
                  Reset daily counters
                </Button>
                <Button
                  size="sm"
                  variant="quiet"
                  icon="cpu"
                  onClick={async () => {
                    await releaseAll();
                    toast.info('Inference sessions released');
                  }}
                >
                  Free model memory
                </Button>
              </div>
            </div>
          </Card>

          <Card flush>
            <CardHead title="About" icon="info" />
            <div className="card-body">
              <KV k="Version" v={info?.version ?? '1.0.0'} />
              <KV k="Platform" v={info?.platform ?? 'web'} />
              <KV k="Electron" v={info?.electron ?? '—'} />
              <KV k="Chromium" v={info?.chrome ?? '—'} />
              <KV k="Models folder" v={info?.modelsRoot ?? '—'} />
              <KV k="Licence" v="Proprietary — all rights reserved" />
              <div className="row wrap" style={{ gap: 8, marginTop: 10 }}>
                <Button size="sm" variant="quiet" icon="file-text" onClick={() => window.location.assign('./LICENSE.txt')}>
                  Licence text
                </Button>
                <Button size="sm" variant="quiet" icon="github" onClick={() => void openExternal('https://github.com/pritamsarkar711')}>
                  Publisher
                </Button>
              </div>
            </div>
          </Card>

          <Card>
            <div className="col" style={{ gap: 8 }}>
              <div className="row" style={{ gap: 8 }}>
                <Icon name="hard-drive" size={16} />
                <span className="strong" style={{ fontSize: 13 }}>Storage</span>
              </div>
              <span className="tiny muted">
                {Object.keys(useVault.getState().installed).length} models installed. Removing a model frees its weights; your exports are
                never touched.
              </span>
              <Link to="/app/models" className="btn btn-sm" style={{ alignSelf: 'flex-start' }}>
                Manage models
              </Link>
            </div>
          </Card>
        </div>
      </div>

      <Modal
        open={passwordOpen}
        onClose={() => setPasswordOpen(false)}
        title="Change password"
        icon="lock"
        footer={
          <>
            <Button variant="quiet" onClick={() => setPasswordOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              onClick={async () => {
                const result = await session.changePassword(currentPassword, nextPassword);
                if (result.ok) {
                  toast.ok(result.message);
                  setPasswordOpen(false);
                  setCurrentPassword('');
                  setNextPassword('');
                  setPasswordError(null);
                } else setPasswordError(result.message);
              }}
            >
              Update password
            </Button>
          </>
        }
      >
        <div className="col" style={{ gap: 12 }}>
          <Field label="Current password">
            <TextInput type="password" icon="lock" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" />
          </Field>
          <Field label="New password" hint="At least 8 characters.">
            <TextInput type="password" icon="key" value={nextPassword} onChange={(e) => setNextPassword(e.target.value)} autoComplete="new-password" />
          </Field>
          {passwordError && <Notice tone="danger" icon="circle-x">{passwordError}</Notice>}
          {session.mode === 'cloud' && <Notice icon="info">Cloud accounts update the password on Supabase immediately.</Notice>}
        </div>
      </Modal>
    </div>
  );
}
