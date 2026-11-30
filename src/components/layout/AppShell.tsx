import { Suspense, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { Icon } from '../Icons';
import { Logo } from '../Logo';
import { Badge, Button, IconButton, Modal, Progress, Spinner, TextArea } from '../ui';
import { useUi, toast } from '../../state/ui';
import { useSession } from '../../state/session';
import { GROUPS, TOOLS, toolByRoute } from '../../lib/tools';
import { StepUpGate } from '../StepUpGate';
import { UserAvatar } from '../UserAvatar';
import { TELEGRAM_URL, WHATSAPP_NUMBER } from '../../lib/links';
import { MODEL_BY_ID, type ModelSpec } from '../../data/models';
import { installModel, isModelReady, useVault } from '../../engine/vault';
import { readJSON, writeJSON } from '../../lib/storage';

function NavItem({ to, label, icon, end }: { to: string; label: string; icon: Parameters<typeof Icon>[0]['name']; end?: boolean }) {
  const setSidebar = useUi((s) => s.setSidebar);
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) => clsx('rail-link', isActive && 'active')}
      onClick={() => setSidebar(false)}
      title={label}
    >
      <Icon name={icon} size={17} />
      <span className="truncate">{label}</span>
    </NavLink>
  );
}

export function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const { sidebarOpen, setSidebar } = useUi();
  const user = useSession((s) => s.user);
  const plan = useSession((s) => s.plan);
  const planName = useSession((s) => s.planName);
  const admin = useSession((s) => s.admin);
  const mode = useSession((s) => s.mode);
  const signOut = useSession((s) => s.signOut);
  const [accountOpen, setAccountOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportText, setReportText] = useState('');
  const [installOpen, setInstallOpen] = useState(() => !readJSON<boolean>('models-prompt-dismissed', false));
  const [installingAll, setInstallingAll] = useState(false);
  const [installLine, setInstallLine] = useState('');
  const vaultProgress = useVault((s) => s.progress);
  const requiredModels = ['swin2sr-lightweight-x2', 'u2netp', 'isnet-general-use']
    .map((id) => MODEL_BY_ID[id])
    .filter((model): model is ModelSpec => Boolean(model));
  const readyCount = requiredModels.filter((model) => isModelReady(model)).length;

  const tool = toolByRoute(location.pathname);
  const crumbGroup = tool?.group ?? 'Workspace';
  const crumbName =
    tool?.name ??
    (location.pathname.includes('models')
      ? 'Models'
      : location.pathname.includes('subscription')
        ? 'Plan'
        : location.pathname.includes('settings')
          ? 'Settings'
          : location.pathname.includes('admin')
            ? 'Admin desk'
            : 'Overview');

  useEffect(() => {
    setSidebar(false);
    (document.querySelector('.content') as HTMLElement | null)?.scrollTo?.({ top: 0, behavior: 'auto' });
    document.title = `${crumbName} · Scalmo`;
  }, [location.pathname, setSidebar, crumbName]);

  useEffect(() => {
    if (!sidebarOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSidebar(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sidebarOpen, setSidebar]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        navigate('/app/models');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);

  const installAll = async () => {
    setInstallingAll(true);
    try {
      for (const model of requiredModels) {
        if (isModelReady(model)) continue;
        setInstallLine(`Downloading ${model.name}`);
        const result = await installModel(model);
        if (!result.ok) {
          setInstallLine(`${model.name}: ${result.error ?? 'download failed'}`);
          return;
        }
      }
      setInstallLine('All local models are ready.');
      writeJSON('models-prompt-dismissed', true);
      window.setTimeout(() => setInstallOpen(false), 900);
    } finally {
      setInstallingAll(false);
    }
  };

  return (
    <div className="shell">
      {sidebarOpen && <div className="rail-scrim" onClick={() => setSidebar(false)} role="presentation" />}
      <aside className={clsx('rail', sidebarOpen && 'open')} aria-label="Primary navigation">
        <div className="rail-head">
          <Link to="/app" className="rail-brand" aria-label="Scalmo home">
            <Logo size={26} />
            <span className="col" style={{ gap: 0 }}>
              <span className="rail-brand-name">Scalmo</span>
            </span>
          </Link>
        </div>

        <nav className="rail-nav">
          <div className="rail-group" style={{ paddingTop: 6 }}>Workspace</div>
          <NavItem to="/app" label="Overview" icon="home" end />
          {GROUPS.map((group) => (
            <div key={group}>
              <div className="rail-group">{group}</div>
              {TOOLS.filter((t) => t.group === group).map((item) => (
                <Link
                  key={item.id}
                  to={item.route}
                  className={clsx('rail-link', location.pathname.startsWith(item.route) && 'active')}
                  onClick={() => setSidebar(false)}
                >
                  <Icon name={item.icon} size={17} />
                  <span className="truncate">{item.name}</span>
                  {item.proOnly && plan !== 'pro' && (
                    <span className="lockdot">
                      <Icon name="lock" size={12} />
                    </span>
                  )}
                </Link>
              ))}
            </div>
          ))}
          <div className="rail-group">System</div>
          <NavItem to="/app/models" label="Models" icon="model" />
          <NavItem to="/app/subscription" label="Plan" icon="diamond" />
          {admin && <NavItem to="/app/admin" label="Admin desk" icon="key" />}
          <NavItem to="/app/settings" label="Settings" icon="settings" />
        </nav>

        <div className="rail-foot">
          {plan !== 'pro' && (
            <Link
              to="/app/subscription"
              className="rail-upgrade"
            >
              <Icon name="diamond" size={13} />
              <span>Pro</span>
            </Link>
          )}
          <button type="button" className="rail-account" onClick={() => setAccountOpen(true)}>
            <UserAvatar name={user?.name} avatar={user?.avatar} size={28} />
            <span className="col grow" style={{ gap: 0 }}>
              <span style={{ fontSize: 12, fontWeight: 500, color: '#e6e7e4' }} className="truncate">
                {user?.name || 'Account'}
              </span>
              <span style={{ fontSize: 10.5, color: '#8c9297' }} className="truncate">
                {user?.email}
              </span>
            </span>
            <Icon name="chevron-up" size={14} />
          </button>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <IconButton className="mobile-only" icon="list" label="Menu" onClick={() => setSidebar(true)} />
          <div className="crumb">
            <span className="nowrap">{crumbGroup}</span>
            <Icon name="chevron-right" size={13} />
            <span className="strong" style={{ color: 'var(--ink)' }}>{crumbName}</span>
          </div>
          <div className="spacer" />
          <Link to="/app/models" className="btn btn-sm hide-sm topbar-model" title="Models (Ctrl+K)">
            <Icon name="model" size={15} />
            Models
          </Link>
          {plan !== 'pro' && (
            <Link to="/app/subscription" className="btn btn-sm btn-accent hide-sm">
              <Icon name="diamond" size={15} />
              Upgrade
            </Link>
          )}
          {plan === 'pro' && <Badge tone="pro" icon="diamond">{planName}</Badge>}
          <Button size="sm" variant="quiet" icon="message" onClick={() => setReportOpen(true)}>
            <span className="hide-sm">Report</span>
          </Button>
          <Link to="/app/settings" className="btn btn-sm btn-icon" aria-label="Settings">
            <Icon name="settings" size={16} />
          </Link>
        </header>

        <main className="content" id="main-content">
          <Suspense
            fallback={
              <div className="col" style={{ alignItems: 'center', gap: 10, paddingTop: 72 }}>
                <Spinner size={20} />
                <span className="tiny muted">Opening tool</span>
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </main>
      </div>

      <Modal
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        title="Account"
        icon="user"
        footer={
          <>
            <Button variant="quiet" icon="settings" onClick={() => { setAccountOpen(false); navigate('/app/settings'); }}>
              Settings
            </Button>
            <Button
              variant="danger"
              icon="logout"
              onClick={async () => {
                setAccountOpen(false);
                await signOut();
                toast.info('Signed out');
                navigate('/auth');
              }}
            >
              Sign out
            </Button>
          </>
        }
      >
        <div className="col" style={{ gap: 12 }}>
          <div className="row" style={{ gap: 12 }}>
            <UserAvatar name={user?.name} avatar={user?.avatar} size={42} />
            <div className="col grow" style={{ gap: 1 }}>
              <span className="strong">{user?.name}</span>
              <span className="small muted truncate">{user?.email}</span>
            </div>
            <Badge tone={plan === 'pro' ? 'pro' : 'free'}>{planName}</Badge>
          </div>
          <div className="rows" style={{ border: '1px solid var(--line)', borderRadius: 3 }}>
            <div className="row-item">
              <Icon name="globe" size={16} />
              <div className="row-main">
                <span className="row-title">Account mode</span>
                <span className="row-sub">{mode === 'cloud' ? 'Cloud · Supabase' : 'Offline · this device'}</span>
              </div>
            </div>
            <div className="row-item">
              <Icon name="model" size={16} />
              <div className="row-main">
                <span className="row-title">Models</span>
                <span className="row-sub">Manage downloads and GPU engines</span>
              </div>
              <Button size="sm" variant="quiet" onClick={() => { setAccountOpen(false); navigate('/app/models'); }}>
                Open
              </Button>
            </div>
          </div>
        </div>
      </Modal>
      <Modal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        title="Report a problem"
        icon="message"
        footer={
          <>
            <Button variant="quiet" onClick={() => setReportOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              icon="message"
              disabled={!reportText.trim()}
              onClick={() => {
                const body = `Scalmo report\n\n${reportText.trim()}\n\nAccount: ${user?.email ?? 'not signed in'}\nPage: ${location.pathname}`;
                window.open(`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(body)}`, '_blank', 'noopener,noreferrer');
                setReportOpen(false);
                setReportText('');
              }}
            >
              Send on WhatsApp
            </Button>
            <Button
              icon="arrow-up-right"
              disabled={!reportText.trim()}
              onClick={() => {
                const body = `Scalmo report\n\n${reportText.trim()}\n\nAccount: ${user?.email ?? 'not signed in'}\nPage: ${location.pathname}`;
                window.open(`${TELEGRAM_URL}?text=${encodeURIComponent(body)}`, '_blank', 'noopener,noreferrer');
                setReportOpen(false);
                setReportText('');
              }}
            >
              Telegram
            </Button>
          </>
        }
      >
        <div className="col" style={{ gap: 10 }}>
          <span className="small muted">Tell us what happened. Include the tool and what you expected.</span>
          <TextArea
            value={reportText}
            onChange={(event) => setReportText(event.target.value)}
            placeholder="When I generate an EPS from this prompt, the preview is blank..."
            style={{ minHeight: 140 }}
            autoFocus
          />
          <span className="tiny muted">Telegram: @jo_goldberg_2025 · WhatsApp: 0187799071</span>
        </div>
      </Modal>
      <Modal
        open={installOpen}
        onClose={() => { setInstallOpen(false); writeJSON('models-prompt-dismissed', true); }}
        title="Set up local models"
        icon="cpu"
        footer={
          <>
            <Button variant="quiet" onClick={() => { setInstallOpen(false); writeJSON('models-prompt-dismissed', true); }}>Not now</Button>
            <Button variant="primary" icon="download" loading={installingAll} disabled={readyCount === requiredModels.length} onClick={() => void installAll()}>
              {readyCount === requiredModels.length ? 'All installed' : 'Install all'}
            </Button>
          </>
        }
      >
        <div className="col" style={{ gap: 12 }}>
          <span className="small muted">These models run on this device. Nothing is uploaded, and the app works offline once they are installed.</span>
          {requiredModels.map((model) => {
            const ready = isModelReady(model);
            const progress = vaultProgress[model.id];
            return (
              <div key={model.id} className="row-between" style={{ gap: 12 }}>
                <div className="col grow" style={{ gap: 6 }}>
                  <span className="small strong">{model.name}</span>
                  <span className="tiny muted">{model.category.replace('-', ' ')} · {model.sizeMB ? `${model.sizeMB} MB` : 'built in'}</span>
                  {progress?.status === 'downloading' && <Progress value={progress.percent ?? 0} label={`${progress.percent ?? 0}%`} />}
                </div>
                <Badge tone={ready ? 'ok' : 'plain'}>{ready ? 'Ready' : 'Needed'}</Badge>
              </div>
            );
          })}
          {installLine && <span className="tiny muted">{installLine}</span>}
          <span className="tiny muted">You can install more later from Models.</span>
        </div>
      </Modal>
      <StepUpGate />
    </div>
  );
}
