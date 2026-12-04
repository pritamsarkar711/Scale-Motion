import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Icon } from '../components/Icons';
import { BrandLogo } from '../components/brand/BrandLogo';
import { PerformanceControls } from '../components/PerformanceControls';
import { UserAvatar } from '../components/UserAvatar';
import { avatarChoices } from '../lib/avatar';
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
  Progress,
  Range,
  Segmented,
  Select,
  Switch,
  TextInput,
} from '../components/ui';
import { useSession } from '../state/session';
import { useSettings, useUsage, type CustomProvider, type ProviderId } from '../state/settings';
import { PROVIDERS, friendlyProviderError, listProviderModels, providerBrand, testProvider, type ProviderModel } from '../lib/providers';
import { getAppInfo, openExternal, saveBlob } from '../lib/platform';
import { toast } from '../state/ui';
import { installModel, isModelReady, useVault } from '../engine/vault';
import { MODEL_BY_ID, type ModelSpec } from '../data/models';
import { NOTICES, NOTICE_GROUPS } from '../data/notices';
import { activate2fa, disable2fa, enroll2fa, twoFactorStatus, type Enrolment, type TwoFactorStatus } from '../lib/scalmo';

interface CustomDraft {
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  vision: boolean;
}

const EMPTY_DRAFT: CustomDraft = { name: '', baseUrl: 'https://', apiKey: '', model: '', vision: false };

export default function SettingsPage() {
  const navigate = useNavigate();
  const session = useSession();
  const settings = useSettings();
  const resetUsage = useUsage((s) => s.reset);
  const vaultProgress = useVault((s) => s.progress);
  const [installingModel, setInstallingModel] = useState<string | null>(null);
  const [installingPack, setInstallingPack] = useState(false);
  const localModels = useMemo(
    () =>
      ['swin2sr-lightweight-x2', 'isnet-general-use', 'birefnet-lite']
        .map((id) => MODEL_BY_ID[id])
        .filter((model): model is ModelSpec => Boolean(model)),
    [],
  );
  const readyLocal = localModels.filter((model) => isModelReady(model)).length;
  const [info, setInfo] = useState<{ version: string; electron: string; chrome: string; platform: string; modelsRoot: string } | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [discovering, setDiscovering] = useState<string | null>(null);
  const [discovered, setDiscovered] = useState<Record<string, ProviderModel[]>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileName, setProfileName] = useState(session.user?.name ?? '');
  const [profileEmail, setProfileEmail] = useState(session.user?.email ?? '');
  const [stockToken, setStockToken] = useState(settings.stock.apifyToken ?? '');
  const [profilePassword, setProfilePassword] = useState('');
  const [profileAvatar, setProfileAvatar] = useState(session.user?.avatar ?? '');
  const avatarOptions = useMemo(
    () => avatarChoices(session.user?.id || session.user?.email || 'scalmo', 50),
    [session.user?.id, session.user?.email],
  );
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSaved, setProfileSaved] = useState<string | null>(null);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [twoFactor, setTwoFactor] = useState<TwoFactorStatus | null>(null);
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [securityPassword, setSecurityPassword] = useState('');
  const [securityCode, setSecurityCode] = useState('');
  const [securityError, setSecurityError] = useState<string | null>(null);
  const [securityBusy, setSecurityBusy] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [nextPassword, setNextPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [noticesOpen, setNoticesOpen] = useState(false);
  const [editingCustom, setEditingCustom] = useState<CustomProvider | null>(null);
  const [draft, setDraft] = useState<CustomDraft>(EMPTY_DRAFT);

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

  useEffect(() => {
    if (!profileOpen) return;
    setProfileName(session.user?.name ?? '');
    setProfileEmail(session.user?.email ?? '');
    setProfilePassword('');
    setProfileAvatar(session.user?.avatar ?? '');
    setProfileError(null);
    setProfileSaved(null);
  }, [profileOpen, session.user?.name, session.user?.email]);

  const reloadTwoFactor = async () => {
    if (!session.user) {
      setTwoFactor(null);
      return;
    }
    try {
      setTwoFactor(await twoFactorStatus());
    } catch {
      setTwoFactor(null);
    }
  };

  useEffect(() => {
    void reloadTwoFactor();
  }, [session.user?.id]);

  const openSecurity = () => {
    setSecurityOpen(true);
    setSecurityCode('');
    setSecurityPassword('');
    setSecurityError(null);
    setEnrolment(null);
    setQr(null);
    void reloadTwoFactor();
  };

  const startEnrolment = async () => {
    if (!securityPassword.trim()) {
      setSecurityError('Enter your password.');
      return;
    }
    setSecurityBusy(true);
    setSecurityError(null);
    try {
      const result = await enroll2fa(securityPassword, 'Scale Motion');
      if (!result.ok) throw new Error(result.message || 'Enrolment could not start.');
      setEnrolment(result);
      const { default: QRCode } = await import('qrcode');
      setQr(await QRCode.toDataURL(result.uri, { margin: 1, width: 220, color: { dark: '#0e1113', light: '#ffffff' } }));
      await reloadTwoFactor();
    } catch (error) {
      setSecurityError(error instanceof Error ? error.message : 'Enrolment could not start.');
    } finally {
      setSecurityBusy(false);
    }
  };

  const confirmEnrolment = async () => {
    setSecurityBusy(true);
    setSecurityError(null);
    try {
      const result = await activate2fa(securityCode);
      if (!result.ok) throw new Error(result.message);
      toast.ok(result.message || 'Two-step verification enabled');
      setEnrolment(null);
      setQr(null);
      setSecurityCode('');
      setSecurityPassword('');
      await reloadTwoFactor();
    } catch (error) {
      setSecurityError(error instanceof Error ? error.message : 'That code did not match.');
    } finally {
      setSecurityBusy(false);
    }
  };

  const turnOffTwoFactor = async () => {
    setSecurityBusy(true);
    setSecurityError(null);
    try {
      const result = await disable2fa(securityCode, securityPassword);
      if (!result.ok) throw new Error(result.message);
      toast.ok(result.message || 'Two-step verification disabled');
      setSecurityCode('');
      setSecurityPassword('');
      await reloadTwoFactor();
    } catch (error) {
      setSecurityError(error instanceof Error ? error.message : 'Two-step verification could not be disabled.');
    } finally {
      setSecurityBusy(false);
    }
  };

  const openCustom = (provider?: CustomProvider) => {
    setEditingCustom(provider ?? null);
    setDraft(
      provider
        ? { name: provider.name, baseUrl: provider.baseUrl, apiKey: provider.apiKey, model: provider.model, vision: provider.vision }
        : EMPTY_DRAFT,
    );
    setCustomOpen(true);
  };

  const saveCustom = () => {
    const name = draft.name.trim();
    const baseUrl = draft.baseUrl.trim().replace(/\/+$/, '');
    const model = draft.model.trim();
    if (!name || !model || !/^https?:\/\/.+/i.test(baseUrl)) {
      toast.error('Name, endpoint and model are required.');
      return;
    }
    const payload = { name, baseUrl, apiKey: draft.apiKey.trim(), model, vision: draft.vision };
    if (editingCustom) settings.updateCustomProvider(editingCustom.id, payload);
    else settings.addCustomProvider(payload);
    setCustomOpen(false);
    setEditingCustom(null);
    toast.ok(`${name} saved`);
  };

  const saveStockToken = () => {
    const clean = stockToken.trim();
    settings.setStock({ apifyToken: clean, status: clean ? 'ok' : undefined });
    setStockToken(clean);
    toast.ok(clean ? 'Apify token saved' : 'Adobe Stock disconnected');
  };

  const pickAvatar = (file?: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setProfileError('Choose a JPG, PNG or WebP image.');
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const size = 192;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext('2d');
      if (!context) return;
      const edge = Math.min(image.width, image.height);
      context.drawImage(image, (image.width - edge) / 2, (image.height - edge) / 2, edge, edge, 0, 0, size, size);
      setProfileAvatar(canvas.toDataURL('image/jpeg', 0.9));
      URL.revokeObjectURL(url);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      setProfileError('That image could not be opened.');
    };
    image.src = url;
  };

  const installLocalModel = async (model: ModelSpec) => {
    setInstallingModel(model.id);
    try {
      const result = await installModel(model);
      if (!result.ok) toast.error(`${model.name}: ${result.error ?? 'download failed'}`);
      else toast.ok(`${model.name} ready`);
    } finally {
      setInstallingModel(null);
    }
  };

  const installLocalPack = async () => {
    setInstallingPack(true);
    const failures: string[] = [];
    try {
      for (const model of localModels) {
        if (isModelReady(model)) continue;
        setInstallingModel(model.id);
        const result = await installModel(model);
        if (!result.ok) failures.push(`${model.name}: ${result.error ?? 'download failed'}`);
      }
      if (failures.length) toast.error(`Some models did not install. ${failures.join(' · ')}`);
      else toast.ok('Local models ready');
    } finally {
      setInstallingModel(null);
      setInstallingPack(false);
    }
  };

  return (
    <div className="fade-in">
      <PageHead
        icon="settings"
        title="Settings"
        actions={
          <>
            <Link to="/app/subscription" className="btn btn-sm">
              <Icon name="diamond" size={15} /> Plan
            </Link>
            <Button size="sm" variant="quiet" icon="logout" onClick={() => void session.signOut().then(() => navigate('/auth', { replace: true }))}>
              Sign out
            </Button>
          </>
        }
      />

      <div className="settings-layout">
        <div className="stack">
          <Card flush>
            <div className="settings-account">
              <UserAvatar name={session.user?.name} avatar={session.user?.avatar} size={40} />
              <div className="col grow" style={{ gap: 1, minWidth: 0 }}>
                <span className="strong truncate">{session.user?.name}</span>
                <span className="small muted truncate">{session.user?.email}</span>
              </div>
              <Badge tone={session.plan === 'pro' ? 'pro' : 'free'}>{session.planName}</Badge>
              <Button size="sm" variant="quiet" icon="pen" onClick={() => setProfileOpen(true)}>
                Edit
              </Button>
            </div>
          </Card>

          <Card flush>
            <CardHead
              title="AI providers"
              icon="globe"
              actions={
                <Button size="sm" icon="plus" onClick={() => openCustom()}>
                  Add
                </Button>
              }
            />
            <div className="provider-list">
              {PROVIDERS.map((provider) => {
                const id = provider.id as ProviderId;
                const credentials = settings.providers[id];
                const locked = false;
                const listed = discovered[provider.id] ?? provider.curated;
                const models = listed;
                const open = expanded === provider.id;
                return (
                  <div className={`provider-row${open ? ' is-open' : ''}`} key={provider.id}>
                    <button
                      type="button"
                      className="provider-row-head"
                      aria-expanded={open}
                      onClick={() => setExpanded(open ? null : provider.id)}
                    >
                      <BrandLogo slug={provider.brand} title={provider.name} size={18} />
                      <span className="provider-row-name">{provider.name}</span>
                      {provider.local && <span className="tiny muted">Local</span>}
                      {locked && <Badge tone="pro">Pro</Badge>}
                      {credentials.status === 'ok' && <Badge tone="ok" icon="check">Ready</Badge>}
                      {credentials.status === 'error' && <Badge tone="danger">Key error</Badge>}
                      {credentials.apiKey && credentials.status !== 'ok' && <span className="tiny muted">Key set</span>}
                      <Icon name={open ? 'chevron-up' : 'chevron-down'} size={15} className="provider-row-chevron" />
                    </button>

                    {open && (
                      <div className="provider-row-body">
                        {locked ? (
                          <div className="row-between wrap" style={{ gap: 8 }}>
                            <span className="small muted">Pro</span>
                            <Link to="/app/subscription" className="btn btn-sm">
                              <Icon name="diamond" size={14} /> Upgrade
                            </Link>
                          </div>
                        ) : (
                          <>
                            <div className="grid grid-2 provider-fields">
                              <Field label={provider.keyOptional ? 'Key (optional)' : 'API key'}>
                                <TextInput
                                  type="password"
                                  icon="key"
                                  placeholder={provider.keyHint}
                                  value={credentials.apiKey}
                                  autoComplete="off"
                                  onChange={(event) =>
                                    settings.setProvider(id, { apiKey: event.target.value, status: undefined })
                                  }
                                />
                              </Field>
                              <Field label="Model">
                                <Select
                                  value={credentials.model}
                                  onChange={(value) => settings.setProvider(id, { model: value })}
                                  options={(() => {
                                    const rows = models.map((model) => ({
                                      value: model.id,
                                      label: model.name,
                                    }));
                                    if (!rows.some((row) => row.value === credentials.model)) {
                                      rows.unshift({
                                        value: credentials.model,
                                        label: `${credentials.model} (custom)`,
                                      });
                                    }
                                    return rows;
                                  })()}
                                />
                              </Field>
                            </div>
                            <div className="row wrap" style={{ gap: 6 }}>
                              <Button
                                size="sm"
                                icon="gauge"
                                loading={testing === provider.id}
                                disabled={!credentials.apiKey.trim() && !provider.keyOptional}
                                onClick={async () => {
                                  setTesting(provider.id);
                                  const result = await testProvider(provider, credentials.apiKey, credentials.model);
                                  setTesting(null);
                                  settings.setProvider(id, {
                                    status: result.ok ? 'ok' : 'error',
                                    statusMessage: result.message,
                                    testedAt: new Date().toISOString(),
                                  });
                                  if (result.models?.length) {
                                    setDiscovered((prev) => ({ ...prev, [provider.id]: result.models ?? [] }));
                                  }
                                  if (result.ok) toast.ok(result.message);
                                  else toast.error(result.message);
                                }}
                              >
                                Test
                              </Button>
                              <Button
                                size="sm"
                                variant="quiet"
                                icon="refresh"
                                loading={discovering === provider.id}
                                disabled={!credentials.apiKey.trim() && !provider.keyOptional}
                                onClick={async () => {
                                  setDiscovering(provider.id);
                                  try {
                                    const list = await listProviderModels(provider, credentials.apiKey);
                                    setDiscovered((prev) => ({ ...prev, [provider.id]: list }));
                                    toast.ok(`${list.length} model${list.length === 1 ? '' : 's'} listed`);
                                  } catch (error) {
                                    toast.error(friendlyProviderError(error, provider));
                                  } finally {
                                    setDiscovering(null);
                                  }
                                }}
                              >
                                Discover
                              </Button>
                              {provider.docsUrl && (
                                <Button size="sm" variant="quiet" icon="external" onClick={() => void openExternal(provider.docsUrl)}>
                                  Keys
                                </Button>
                              )}
                              <div className="spacer" />
                              <Button
                                size="sm"
                                variant="quiet"
                                icon="trash"
                                disabled={!credentials.apiKey && !credentials.testedAt}
                                onClick={() => {
                                  settings.clearProvider(id);
                                  setDiscovered((prev) => ({ ...prev, [provider.id]: [] }));
                                }}
                              >
                                Remove
                              </Button>
                            </div>
                            {credentials.statusMessage && (
                              <span
                                className="tiny provider-status"
                                style={{ color: credentials.status === 'error' ? 'var(--danger)' : 'var(--ok)' }}
                              >
                                {credentials.statusMessage}
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {settings.customProviders.map((provider) => (
                <div className="provider-row is-custom" key={provider.id}>
                  <div className="provider-row-head">
                    <BrandLogo slug={providerBrand(provider.name, provider.baseUrl)} title={provider.name} size={18} />
                    <span className="provider-row-name">{provider.name}</span>
                    <Badge tone="plain">Custom</Badge>
                    <span className="tiny muted truncate hide-sm">{provider.model}</span>
                    <div className="spacer" />
                    <Button size="sm" variant="quiet" icon="key" onClick={() => openCustom(provider)} aria-label={`Edit ${provider.name}`}>
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="quiet"
                      icon="trash"
                      onClick={() => {
                        settings.removeCustomProvider(provider.id);
                        toast.info(`${provider.name} removed`);
                      }}
                      aria-label={`Remove ${provider.name}`}
                    />
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <div className="stack">
          <Card flush>
            <CardHead
              title="Security"
              icon="lock"
              actions={
                twoFactor?.enabled ? <Badge tone="ok" icon="check">On</Badge> : <Badge tone="plain">Off</Badge>
              }
            />
            <div className="card-body col" style={{ gap: 10 }}>
              <div className="row-between" style={{ gap: 8 }}>
                <span className="small">Password</span>
                <Button size="sm" variant="quiet" icon="key" onClick={() => setPasswordOpen(true)}>
                  Change
                </Button>
              </div>
              <div className="row-between" style={{ gap: 8 }}>
                <span className="small">Two-step verification</span>
                <Button size="sm" variant="quiet" icon="lock" onClick={openSecurity}>
                  {twoFactor?.enabled ? 'Manage' : 'Set up'}
                </Button>
              </div>
            </div>
          </Card>

          <Card flush>
            <CardHead
              title="Adobe Stock"
              icon="stock"
              actions={
                settings.stock.apifyToken ? <Badge tone="ok" icon="check">Connected</Badge> : <Badge tone="plain">Off</Badge>
              }
            />
            <div className="card-body col" style={{ gap: 10 }}>
              <Field label="Apify token">
                <TextInput
                  type="password"
                  icon="key"
                  value={stockToken}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="apify_api_..."
                  onChange={(event) => setStockToken(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && stockToken.trim()) saveStockToken();
                  }}
                />
              </Field>
              <div className="row wrap" style={{ gap: 6 }}>
                <Button
                  size="sm"
                  variant="primary"
                  icon="check"
                  disabled={!stockToken.trim() || stockToken.trim() === settings.stock.apifyToken}
                  onClick={saveStockToken}
                >
                  Save
                </Button>
                {settings.stock.apifyToken && (
                  <Button
                    size="sm"
                    variant="quiet"
                    icon="x"
                    onClick={() => {
                      settings.setStock({ apifyToken: '' });
                      setStockToken('');
                      toast.info('Adobe Stock disconnected');
                    }}
                  >
                    Disconnect
                  </Button>
                )}
                <span className="spacer" />
                <Button
                  size="sm"
                  variant="quiet"
                  icon="external"
                  onClick={() => void openExternal('https://console.apify.com/sign-up')}
                >
                  Get token
                </Button>
              </div>
            </div>
          </Card>

          <Card flush>
            <CardHead title="Preferences" icon="sliders" />
            <div className="card-body col" style={{ gap: 12 }}>
              <Field label="Save to">
                <Segmented
                  value={settings.defaultExportDir}
                  onChange={(value) => settings.setPreference('defaultExportDir', value)}
                  options={[
                    { value: 'ask', label: 'Ask' },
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
              />
              <div className="row wrap" style={{ gap: 6 }}>
                <Button size="sm" variant="quiet" icon="refresh" onClick={() => resetUsage()}>
                  Reset counters
                </Button>
                <Button
                  size="sm"
                  variant="quiet"
                  icon="download"
                  onClick={async () => {
                    const { providers, customProviders, stock, ...preferences } = settings;
                    const backup = {
                      app: 'Scale Motion',
                      exportedAt: new Date().toISOString(),
                      account: session.user
                        ? { id: session.user.id, email: session.user.email, name: session.user.name, plan: session.plan }
                        : null,
                      preferences: {
                        onboardingDone: preferences.onboardingDone,
                        defaultExportDir: preferences.defaultExportDir,
                        jpegQuality: preferences.jpegQuality,
                        analyticsOptOut: preferences.analyticsOptOut,
                        acceleration: preferences.acceleration,
                        memoryMode: preferences.memoryMode,
                        batchConcurrency: preferences.batchConcurrency,
                      },
                      usage: useUsage.getState().counts,
                      installedModels: Object.keys(useVault.getState().installed),
                      // Credentials are deliberately left out of backups.
                      providers: Object.fromEntries(
                        Object.entries(providers).map(([id, entry]) => [id, { model: entry.model, hasKey: Boolean(entry.apiKey) }]),
                      ),
                      customProviders: customProviders.map(({ apiKey, ...rest }) => ({ ...rest, hasKey: Boolean(apiKey) })),
                      stock: { hasToken: Boolean(stock.apifyToken), status: stock.status ?? null },
                    };
                    const stamp = new Date().toISOString().slice(0, 10);
                    try {
                      const result = await saveBlob(
                        new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }),
                        `scale-motion-backup-${stamp}.json`,
                        [{ name: 'JSON', extensions: ['json'] }],
                      );
                      if (!result.canceled) toast.ok('Backup exported. API keys are never included.');
                    } catch (error) {
                      toast.error(error instanceof Error ? error.message : 'The backup could not be saved.');
                    }
                  }}
                >
                  Export data
                </Button>
              </div>
            </div>
          </Card>

          <PerformanceControls />

          <Card flush>
            <CardHead
              title="Local models"
              icon="cpu"
              actions={<Badge tone={readyLocal === localModels.length ? 'ok' : 'plain'}>{readyLocal}/{localModels.length}</Badge>}
            />
            <div className="card-body col" style={{ gap: 10 }}>
              {localModels.map((model) => {
                const ready = isModelReady(model);
                const progress = vaultProgress[model.id];
                const busy = installingModel === model.id || installingPack;
                return (
                  <div key={model.id} className="col" style={{ gap: 5 }}>
                    <div className="row-between" style={{ gap: 8 }}>
                      <span className="small strong truncate">{model.name}</span>
                      <span className="row" style={{ gap: 6 }}>
                        <span className="tiny muted">{model.sizeMB ? `${model.sizeMB} MB` : 'Built in'}</span>
                        {ready ? (
                          <Badge tone="ok" icon="check">Ready</Badge>
                        ) : (
                          <Button size="sm" variant="quiet" icon="download" loading={installingModel === model.id} disabled={busy} onClick={() => void installLocalModel(model)}>
                            Install
                          </Button>
                        )}
                      </span>
                    </div>
                    {progress?.status === 'downloading' && <Progress value={progress.percent ?? 0} />}
                  </div>
                );
              })}
              <div className="row wrap" style={{ gap: 6, marginTop: 2 }}>
                <Button size="sm" variant="primary" icon="download" loading={installingPack} disabled={readyLocal === localModels.length || installingPack} onClick={() => void installLocalPack()}>
                  {readyLocal === localModels.length ? 'All installed' : 'Install all'}
                </Button>
                <Link to="/app/models" className="btn btn-sm">
                  <Icon name="model" size={14} /> Library
                </Link>
              </div>
            </div>
          </Card>

          <Card flush>
            <CardHead title="About" icon="info" />
            <div className="card-body">
              <KV k="Version" v={info?.version ?? __APP_VERSION__} />
              <KV k="Platform" v={info?.platform ?? 'web'} />
              {info && info.electron !== 'n/a' && <KV k="Runtime" v={`Electron ${info.electron} · Chromium ${info.chrome}`} />}
              {info && <KV k="Model folder" v={info.modelsRoot} />}
              <div className="row wrap" style={{ gap: 6, marginTop: 10 }}>
                <Button size="sm" variant="quiet" icon="file-text" onClick={() => window.open('./LICENSE.txt', '_blank', 'noopener')}>
                  Licence
                </Button>
                <Button size="sm" variant="quiet" icon="tag" onClick={() => setNoticesOpen(true)}>
                  Third-party notices
                </Button>
              </div>
            </div>
          </Card>
        </div>
      </div>

      <Modal
        open={noticesOpen}
        onClose={() => setNoticesOpen(false)}
        title="Third-party notices"
        icon="tag"
        width={620}
        footer={<Button variant="quiet" onClick={() => setNoticesOpen(false)}>Close</Button>}
      >
        <div className="col" style={{ gap: 14 }}>
          <span className="tiny muted">
            {NOTICES.length} components ship inside the app. Licences come from
            package-lock.json, walked by scripts/notices.mjs from the packages the shipped
            code imports; npm run build fails if this table drifts from that lock.
          </span>
          {NOTICE_GROUPS.map((group) => (
            <div key={group.label}>
              <div className="small strong">{group.label}</div>
              <p className="tiny muted" style={{ margin: '2px 0 0' }}>{group.detail}</p>
            </div>
          ))}
          <div className="col" style={{ gap: 4, maxHeight: 260, overflowY: 'auto' }}>
            {NOTICES.map((entry) => (
              <div key={entry.name} className="row" style={{ gap: 8, justifyContent: 'space-between' }}>
                <span className="tiny truncate">{entry.name}{entry.version ? ` ${entry.version}` : ''}</span>
                <Badge tone="plain">{entry.license}</Badge>
              </div>
            ))}
          </div>
          <Notice tone="default" icon="info">
            Model weights are downloaded separately and stay under their own licences; each card in
            the model manager shows the licence and flags anything that needs checking.
          </Notice>
        </div>
      </Modal>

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
              Update
            </Button>
          </>
        }
      >
        <div className="col" style={{ gap: 12 }}>
          <Field label="Current password">
            <TextInput type="password" icon="lock" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" />
          </Field>
          <Field label="New password">
            <TextInput type="password" icon="key" value={nextPassword} onChange={(e) => setNextPassword(e.target.value)} autoComplete="new-password" />
          </Field>
          {passwordError && <Notice tone="danger" icon="circle-x">{passwordError}</Notice>}
        </div>
      </Modal>

      <Modal
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        title="Account"
        icon="user"
        footer={
          <>
            <Button variant="quiet" onClick={() => setProfileOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              loading={false}
              onClick={async () => {
                setProfileError(null);
                const result = await session.updateProfile(
                  { name: profileName, email: profileEmail, avatar: profileAvatar },
                  profilePassword,
                );
                if (!result.ok) {
                  setProfileError(result.message);
                  return;
                }
                setProfileSaved(result.message);
                toast.ok(result.message);
                setProfileOpen(false);
              }}
            >
              Save
            </Button>
          </>
        }
      >
        <div className="col" style={{ gap: 12 }}>
          <div className="col" style={{ gap: 8 }}>
            <span className="small strong">Avatar</span>
            <div className="avatar-picker">
              {avatarOptions.map((src, index) => (
                <button
                  key={src}
                  type="button"
                  className={`avatar-choice${profileAvatar === src ? ' is-active' : ''}`}
                  aria-label={`Avatar ${index + 1}`}
                  aria-pressed={profileAvatar === src}
                  onClick={() => setProfileAvatar(src)}
                >
                  <img src={src} alt={`Avatar option ${index + 1}`} draggable={false} />
                </button>
              ))}
              <label className="avatar-choice avatar-upload" title="Upload a photo">
                <Icon name="upload" size={16} />
                <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(event) => pickAvatar(event.target.files?.[0])} />
              </label>
            </div>
          </div>
          <Field label="Name">
            <TextInput value={profileName} onChange={(event) => setProfileName(event.target.value)} autoComplete="name" />
          </Field>
          <Field label="Email">
            <TextInput type="email" value={profileEmail} onChange={(event) => setProfileEmail(event.target.value)} autoComplete="email" />
          </Field>
          {profileEmail.trim().toLowerCase() !== (session.user?.email ?? '').toLowerCase() && (
            <Field label="Current password">
              <TextInput
                type="password"
                value={profilePassword}
                onChange={(event) => setProfilePassword(event.target.value)}
                autoComplete="current-password"
              />
            </Field>
          )}
          {profileError && <Notice tone="danger" icon="circle-x">{profileError}</Notice>}
          {profileSaved && <Notice tone="ok" icon="check">{profileSaved}</Notice>}
        </div>
      </Modal>

      <Modal
        open={securityOpen}
        onClose={() => setSecurityOpen(false)}
        title="Two-step verification"
        icon="lock"
        footer={<Button variant="quiet" onClick={() => setSecurityOpen(false)}>Close</Button>}
      >
        <div className="col" style={{ gap: 12 }}>
          {!session.user ? (
            <Notice tone="warn" icon="info">Sign in to use an authenticator app.</Notice>
          ) : twoFactor?.enabled ? (
            <>
              <div className="row-between">
                <span className="small">Enabled</span>
                <Badge tone="ok" icon="check">On</Badge>
              </div>
              <Field label="Authenticator code">
                <TextInput inputMode="numeric" value={securityCode} onChange={(event) => setSecurityCode(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="000000" />
              </Field>
              <Field label="Password">
                <TextInput type="password" value={securityPassword} onChange={(event) => setSecurityPassword(event.target.value)} autoComplete="current-password" />
              </Field>
              {securityError && <Notice tone="danger" icon="circle-x">{securityError}</Notice>}
              <Button variant="danger" icon="unlock" loading={securityBusy} onClick={() => void turnOffTwoFactor()} disabled={securityCode.length !== 6 || !securityPassword}>
                Turn off
              </Button>
            </>
          ) : enrolment && qr ? (
            <>
              <img src={qr} alt="Authenticator QR code" className="two-factor-qr" width={220} height={220} />
              <span className="small muted">Scan with Google Authenticator.</span>
              <Field label="Secret">
                <TextInput value={enrolment.secret} readOnly spellCheck={false} />
              </Field>
              <Field label="Authenticator code">
                <TextInput inputMode="numeric" value={securityCode} onChange={(event) => setSecurityCode(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="000000" />
              </Field>
              {securityError && <Notice tone="danger" icon="circle-x">{securityError}</Notice>}
              <Button variant="primary" icon="check" loading={securityBusy} onClick={() => void confirmEnrolment()} disabled={securityCode.length !== 6}>
                Verify
              </Button>
            </>
          ) : (
            <>
              <Field label="Password">
                <TextInput type="password" value={securityPassword} onChange={(event) => setSecurityPassword(event.target.value)} autoComplete="current-password" />
              </Field>
              {securityError && <Notice tone="danger" icon="circle-x">{securityError}</Notice>}
              <Button variant="primary" icon="lock" loading={securityBusy} onClick={() => void startEnrolment()} disabled={!securityPassword}>
                Continue
              </Button>
            </>
          )}
        </div>
      </Modal>

      <Modal
        open={customOpen}
        onClose={() => setCustomOpen(false)}
        title={editingCustom ? 'Edit provider' : 'Add provider'}
        icon="plus"
        footer={
          <>
            <Button variant="quiet" onClick={() => setCustomOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={saveCustom}>Save</Button>
          </>
        }
      >
        <div className="col" style={{ gap: 12 }}>
          <Field label="Name">
            <TextInput value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Groq" />
          </Field>
          <Field label="Endpoint">
            <TextInput
              value={draft.baseUrl}
              onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
              placeholder="https://api.groq.com/openai/v1"
              spellCheck={false}
            />
          </Field>
          <Field label="API key">
            <TextInput
              type="password"
              icon="key"
              value={draft.apiKey}
              onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
              placeholder="Optional"
              autoComplete="off"
            />
          </Field>
          <Field label="Model">
            <TextInput
              value={draft.model}
              onChange={(e) => setDraft({ ...draft, model: e.target.value })}
              placeholder="llama-3.3-70b-versatile"
              spellCheck={false}
            />
          </Field>
          <Switch checked={draft.vision} onChange={(value) => setDraft({ ...draft, vision: value })} label="Vision" />
        </div>
      </Modal>
    </div>
  );
}
