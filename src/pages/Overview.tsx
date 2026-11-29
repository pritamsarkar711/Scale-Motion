import { Link } from 'react-router-dom';
import { Icon } from '../components/Icons';
import { Badge, Card, CardHead, PageHead, Stat } from '../components/ui';
import { GROUPS, TOOLS } from '../lib/tools';
import { useSession } from '../state/session';
import { useUsage } from '../state/settings';
import { MODELS } from '../data/models';
import { useVault } from '../engine/vault';
import { todayKey } from '../lib/storage';

export default function OverviewPage() {
  const user = useSession((s) => s.user);
  const plan = useSession((s) => s.plan);
  const installed = useVault((s) => s.installed);
  const engines = useVault((s) => s.engineInstalled);
  const counts = useUsage((s) => s.counts);
  const date = useUsage((s) => s.date);

  const installedCount = MODELS.filter((m) => m.runtime === 'classical' || installed[m.id]).length;
  const todayCount = date === todayKey() ? Object.values(counts).reduce((sum, value) => sum + (value ?? 0), 0) : 0;
  const firstName = (user?.name || '').split(' ')[0];

  return (
    <div className="fade-in">
      <PageHead
        icon="home"
        title={firstName ? `Hello, ${firstName}` : 'Studio'}
        badge={plan === 'pro' ? <Badge tone="pro" icon="diamond">Pro</Badge> : <Badge tone="free">Free</Badge>}
        actions={
          <>
            <Link to="/app/models" className="btn">
              <Icon name="hard-drive" size={16} /> Models
            </Link>
            {plan !== 'pro' && (
              <Link to="/app/subscription" className="btn btn-primary">
                <Icon name="diamond" size={16} /> Upgrade
              </Link>
            )}
          </>
        }
      />

      <div className="grid grid-stats" style={{ marginBottom: 18 }}>
        <Stat label="Plan" value={plan === 'pro' ? 'Pro' : 'Free'} icon="diamond" />
        <Stat label="Models" value={installedCount} icon="hard-drive" />
        <Stat label="Renders today" value={todayCount} icon="activity" />
        <Stat label="GPU engine" value={engines.length ? 'Ready' : '—'} icon="cpu" />
      </div>

      <div className="ov-grid">
        <div className="col" style={{ gap: 18 }}>
          {GROUPS.map((group) => (
            <section key={group}>
              <div className="row-between" style={{ marginBottom: 8 }}>
                <h2 style={{ fontSize: 13.5 }}>{group}</h2>
                <span className="tiny muted">{TOOLS.filter((t) => t.group === group).length}</span>
              </div>
              <div className="grid grid-tools">
                {TOOLS.filter((t) => t.group === group).map((tool) => (
                  <Link key={tool.id} to={tool.route} className="tool-tile">
                    <div className="tool-tile-top">
                      <span className="tool-tile-icon">
                        <Icon name={tool.icon} size={18} />
                      </span>
                      <div className="row" style={{ gap: 5 }}>
                        {tool.proOnly && <Badge tone="pro">Pro</Badge>}
                        {tool.freeDaily && plan !== 'pro' && <Badge tone="plain">{tool.freeDaily}/day</Badge>}
                      </div>
                    </div>
                    <div className="col" style={{ gap: 1 }}>
                      <span className="tool-tile-name">{tool.name}</span>
                      <span className="tool-tile-note">{tool.note}</span>
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          ))}
        </div>

        <div className="col" style={{ gap: 14 }}>
          <Card flush>
            <CardHead title="Status" icon="gauge" />
            <div className="rows">
              <Link to="/app/models" className="row-item">
                <span className="row-icon"><Icon name="hard-drive" size={16} /></span>
                <div className="row-main">
                  <span className="row-title">Models</span>
                  <span className="row-sub">{installedCount} of {MODELS.length} installed</span>
                </div>
                <Icon name="chevron-right" size={15} style={{ color: 'var(--muted)' }} />
              </Link>
              <div className="row-item">
                <span className="row-icon"><Icon name="cpu" size={16} /></span>
                <div className="row-main">
                  <span className="row-title">GPU packs</span>
                  <span className="row-sub truncate">{engines.length ? engines.join(', ') : 'Not installed'}</span>
                </div>
              </div>
              <Link to="/app/settings" className="row-item">
                <span className="row-icon"><Icon name="key" size={16} /></span>
                <div className="row-main">
                  <span className="row-title">AI keys</span>
                  <span className="row-sub">Gemini, NVIDIA and more</span>
                </div>
                <Icon name="chevron-right" size={15} style={{ color: 'var(--muted)' }} />
              </Link>
            </div>
          </Card>

          {plan !== 'pro' && (
            <Card>
              <div className="col" style={{ gap: 10 }}>
                <div className="row" style={{ gap: 8 }}>
                  <Icon name="diamond" size={16} />
                  <span className="strong" style={{ fontSize: 13 }}>Pro</span>
                </div>
                <div className="col" style={{ gap: 6 }}>
                  {['Every model', 'Unlimited renders', 'EPS, SVG and AI files'].map((item) => (
                    <div className="row" key={item} style={{ gap: 7 }}>
                      <Icon name="check" size={13} />
                      <span className="tiny">{item}</span>
                    </div>
                  ))}
                </div>
                <Link to="/app/subscription" className="btn btn-sm btn-primary" style={{ alignSelf: 'flex-start' }}>
                  Compare plans
                </Link>
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
