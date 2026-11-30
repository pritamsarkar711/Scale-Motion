import { Suspense, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { Icon } from '../Icons';
import { Logo } from '../Logo';
import { Badge, Button, IconButton, Modal, Spinner } from '../ui';
import { useUi, toast } from '../../state/ui';
import { useSession } from '../../state/session';
import { GROUPS, TOOLS, toolByRoute } from '../../lib/tools';
import { isDesktop } from '../../lib/platform';
import { StepUpGate } from '../StepUpGate';
import { UserAvatar } from '../UserAvatar';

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
  const preview = !isDesktop;
  const [accountOpen, setAccountOpen] = useState(false);

  const tool = toolByRoute(location.pathname);
  const isOverview = location.pathname === '/app' || location.pathname === '/app/';
  const crumbGroup = tool?.group ?? (isOverview ? 'Workspace' : 'Studio');
  const crumbName = tool?.name ?? (location.pathname.includes('models') ? 'Models' : location.pathname.includes('subscription') ? 'Plan' : location.pathname.includes('settings') ? 'Settings' : 'Workspace');

  useEffect(() => {
    setSidebar(false);
    (document.querySelector('.content') as HTMLElement | null)?.scrollTo?.({ top: 0, behavior: 'auto' });
    document.title = `${crumbName} · Scalmo Studio`;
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

  return (
    <div className="shell">
      {sidebarOpen && <div className="rail-scrim" onClick={() => setSidebar(false)} role="presentation" />}
      <aside className={clsx('rail', sidebarOpen && 'open')} aria-label="Primary navigation">
        <div className="rail-head">
          <Link to="/app" className="rail-brand" aria-label="Scalmo home">
            <Logo size={26} />
            <span className="col" style={{ gap: 0 }}>
              <span className="rail-brand-name">Scalmo</span>
              <span className="rail-brand-sub">Studio</span>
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
                {user?.name || (preview ? 'Studio preview' : 'Account')}
              </span>
              <span style={{ fontSize: 10.5, color: '#8c9297' }} className="truncate">
                {user?.email || (preview ? 'Browser preview' : '')}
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
          {preview && <Badge tone="plain" icon="monitor">Studio preview</Badge>}
          {preview && <Link to="/" className="btn btn-sm btn-quiet hide-sm">Site</Link>}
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
      <StepUpGate />
    </div>
  );
}
