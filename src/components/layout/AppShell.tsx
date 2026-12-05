import { Suspense, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { Icon } from '../Icons';
import { Logo } from '../Logo';
import { Badge, Button, Field, IconButton, Modal, Select, Spinner, TextArea, TextInput } from '../ui';
import { useUi, toast } from '../../state/ui';
import { useSession } from '../../state/session';
import { GROUPS, TOOLS, toolByRoute } from '../../lib/tools';
import { StepUpGate } from '../StepUpGate';
import { UserAvatar } from '../UserAvatar';
import { SocialLogo } from '../SocialLogo';
import { TELEGRAM_URL, WHATSAPP_NUMBER } from '../../lib/links';
import { isDesktop } from '../../lib/platform';
import { useUpscaleSession } from '../../state/upscaleSession';
import { useVideoUpscaleSession } from '../../state/videoUpscaleSession';
import { useBgImageSession } from '../../state/bgImageSession';
import { useVideoBgSession } from '../../state/videoBgSession';
import { useConverterSession } from '../../state/converterSession';
import { useJobs, runningJobs, isJobTool } from '../../state/jobs';
import { useUsage } from '../../state/settings';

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


function BackgroundTasks() {
  const location = useLocation();
  const imageStatus = useUpscaleSession((s) => s.single.status);
  const imageProgress = useUpscaleSession((s) => s.single.progress);
  const imageBatch = useUpscaleSession((s) => s.batchRunning);
  const imageBatchProgress = useUpscaleSession((s) => s.batchProgress);
  const videoStatus = useVideoUpscaleSession((s) => s.single.status);
  const videoProgress = useVideoUpscaleSession((s) => s.single.progress);
  const videoBatch = useVideoUpscaleSession((s) => s.batchRunning);
  const videoBatchProgress = useVideoUpscaleSession((s) => s.batchProgress);
  const bgStatus = useBgImageSession((s) => s.task.status);
  const bgProgress = useBgImageSession((s) => s.task.progress);
  const bgBatch = useBgImageSession((s) => s.batchRunning);
  const bgBatchProgress = useBgImageSession((s) => s.batchProgress);
  const videoBgStatus = useVideoBgSession((s) => s.task.status);
  const videoBgProgress = useVideoBgSession((s) => s.task.progress);
  const converting = useConverterSession((s) => s.busy);
  const convertProgress = useConverterSession((s) => s.progress);
  // Generic jobs cover every tool that does not own a dedicated session
  // store: the HTML renderers, batch render, motion, metadata and tracing.
  const jobTasks = useJobs((s) => s.tasks);
  const plan = useSession((s) => s.plan);
  const consumeUsage = useUsage((s) => s.consume);
  const wasJobRunning = useRef<Record<string, boolean>>({});

  // Count a job when it finishes, even if its page was left behind. Keeping
  // this in the small background strip means progress updates no longer
  // re-render the whole navigation shell.
  useEffect(() => {
    const next: Record<string, boolean> = {};
    for (const [key, task] of Object.entries(jobTasks)) {
      next[key] = task.busy;
      if (wasJobRunning.current[key] && !task.busy && task.stage === 'Done' && isJobTool(key) && plan !== 'pro') {
        consumeUsage(key);
      }
    }
    wasJobRunning.current = next;
  }, [jobTasks, plan, consumeUsage]);

  const tasks: { to: string; icon: 'image' | 'video-upscale' | 'mask' | 'refresh'; label: string; value: number }[] = [];
  // The image mode is a prefix of the video route, so it hides on an exact match only.
  if ((imageStatus === 'running' || imageBatch) && location.pathname !== '/app/media-upscaler') {
    tasks.push({
      to: '/app/media-upscaler',
      icon: 'image',
      label: imageBatch ? 'Batch upscaling' : 'Upscaling image',
      value: Math.max(0, Math.min(100, Math.round(imageBatch ? imageBatchProgress : imageProgress))),
    });
  }
  if ((videoStatus === 'running' || videoBatch) && !location.pathname.startsWith('/app/media-upscaler/video')) {
    tasks.push({
      to: '/app/media-upscaler/video',
      icon: 'video-upscale',
      label: videoBatch ? 'Batch videos' : 'Upscaling video',
      value: Math.max(0, Math.min(100, Math.round(videoBatch ? videoBatchProgress : videoProgress))),
    });
  }
  if ((bgStatus === 'running' || bgBatch) && location.pathname !== '/app/media-bg-remover') {
    tasks.push({
      to: '/app/media-bg-remover',
      icon: 'mask',
      label: bgBatch ? 'Batch cut-outs' : 'Removing background',
      value: Math.max(0, Math.min(100, Math.round(bgBatch ? bgBatchProgress : bgProgress))),
    });
  }
  if (videoBgStatus === 'running' && !location.pathname.startsWith('/app/media-bg-remover/video')) {
    tasks.push({
      to: '/app/media-bg-remover/video',
      icon: 'mask',
      label: 'Removing video BG',
      value: Math.max(0, Math.min(100, Math.round(videoBgProgress))),
    });
  }
  if (converting && !location.pathname.startsWith('/app/image-converter')) {
    tasks.push({
      to: '/app/image-converter',
      icon: 'refresh',
      label: 'Converting images',
      value: Math.max(0, Math.min(100, Math.round(convertProgress))),
    });
  }
  for (const job of runningJobs()) {
    if (location.pathname.startsWith(job.route)) continue;
    tasks.push({ to: job.route, icon: job.icon as typeof tasks[number]['icon'], label: job.label, value: job.progress });
  }
  if (!tasks.length) return null;

  return (
    <div className="bg-tasks">
      {tasks.map((task) => (
        <Link
          key={task.to}
          to={task.to}
          className="bg-task"
          style={{ ['--progress' as string]: `${task.value}%` }}
          aria-label={`${task.label} ${task.value}% complete. Open the tool.`}
        >
          <Icon name={task.icon} size={15} />
          <span className="bg-task-label">{task.label}</span>
          <span className="bg-task-pct">{task.value}%</span>
        </Link>
      ))}
    </div>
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
  const signOut = useSession((s) => s.signOut);
  const planExpires = useSession((s) => s.planExpires);
  const refreshEntitlement = useSession((s) => s.refreshEntitlement);
  const [accountOpen, setAccountOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportTitle, setReportTitle] = useState('');
  const [reportReason, setReportReason] = useState('Bug or error');
  const [reportText, setReportText] = useState('');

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
          : admin && location.pathname.includes('admin')
            ? 'Admin desk'
            : 'Overview');

  useEffect(() => {
    setSidebar(false);
    (document.querySelector('.content') as HTMLElement | null)?.scrollTo?.({ top: 0, behavior: 'auto' });
    document.title = 'Scalmo';
  }, [location.pathname, setSidebar]);

  useEffect(() => {
    if (!isDesktop) return;
    document.body.classList.add('desktop-shell');
    return () => document.body.classList.remove('desktop-shell');
  }, []);

  // Revoke the plan at the exact expiry even when the app stays open all day.
  useEffect(() => {
    if (plan !== 'pro' || !planExpires) return;
    const end = Date.parse(planExpires);
    if (!Number.isFinite(end)) return;
    let live = true;
    const check = () => {
      if (live && Date.now() >= end) void refreshEntitlement();
    };
    check();
    const timer = window.setInterval(check, 30_000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [plan, planExpires, refreshEntitlement]);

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

  const reportReady = reportTitle.trim().length > 2 && reportText.trim().length > 2;

  const closeReport = () => {
    setReportOpen(false);
    setReportTitle('');
    setReportReason('Bug or error');
    setReportText('');
  };

  const sendReport = (channel: 'whatsapp' | 'telegram') => {
    if (!reportReady) return;
    const body = `Scalmo report\nTitle: ${reportTitle.trim()}\nReason: ${reportReason}\n\n${reportText.trim()}\n\nAccount: ${user?.email ?? 'not signed in'}\nPage: ${location.pathname}`;
    const text = encodeURIComponent(body);
    const target = channel === 'whatsapp'
      ? `https://wa.me/${WHATSAPP_NUMBER}?text=${text}`
      : `${TELEGRAM_URL}?text=${text}`;
    window.open(target, '_blank', 'noopener,noreferrer');
    closeReport();
  };

  return (
    <div className="shell">
      {sidebarOpen && <div className="rail-scrim" aria-hidden="true" onClick={() => setSidebar(false)} role="presentation" />}
      <aside id="app-rail" className={clsx('rail', sidebarOpen && 'open')} aria-label="Primary navigation">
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
              {TOOLS.filter((t) => t.group === group).map((item) => {
                const active = location.pathname.startsWith(item.route);
                return (
                  <Link
                    key={item.id}
                    to={item.route}
                    className={clsx('rail-link', active && 'active')}
                    aria-current={active ? 'page' : undefined}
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
                );
              })}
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
          <IconButton className="mobile-only" icon="list" label="Menu" aria-expanded={sidebarOpen} aria-controls="app-rail" onClick={() => setSidebar(true)} />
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
          {plan === 'pro' && <span className="topbar-plan"><Badge tone="pro" icon="diamond">{planName}</Badge></span>}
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
      <BackgroundTasks />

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
        onClose={closeReport}
        title="Report a problem"
        icon="message"
        footer={
          <>
            <Button variant="quiet" onClick={closeReport}>Cancel</Button>
            <Button variant="primary" disabled={!reportReady} onClick={() => sendReport('whatsapp')}>
              <SocialLogo id="whatsapp" size={14} />
              Send on WhatsApp
            </Button>
            <Button disabled={!reportReady} onClick={() => sendReport('telegram')}>
              <SocialLogo id="telegram" size={14} />
              Send on Telegram
            </Button>
          </>
        }
      >
        <div className="col" style={{ gap: 12 }}>
          <Field label="Problem title">
            <TextInput
              value={reportTitle}
              maxLength={90}
              placeholder="Blank EPS preview"
              autoFocus
              onChange={(event) => setReportTitle(event.target.value)}
            />
          </Field>
          <Field label="Reason">
            <Select
              value={reportReason}
              onChange={setReportReason}
              options={[
                { value: 'Bug or error', label: 'Bug or error' },
                { value: 'Generation quality', label: 'Generation quality' },
                { value: 'Licence key', label: 'Licence key' },
                { value: 'Account or access', label: 'Account or access' },
                { value: 'Performance', label: 'Performance' },
                { value: 'Something else', label: 'Something else' },
              ]}
            />
          </Field>
          <Field label="Message">
            <TextArea
              value={reportText}
              onChange={(event) => setReportText(event.target.value)}
              placeholder="What happened, and what did you expect?"
              style={{ minHeight: 118 }}
            />
          </Field>
        </div>
      </Modal>
      <StepUpGate />
    </div>
  );
}
