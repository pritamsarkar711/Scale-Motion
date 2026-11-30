import { Link } from 'react-router-dom';
import { Icon } from '../components/Icons';
import { Badge, Card, CardHead, PageHead, Stat } from '../components/ui';
import { GROUPS, TOOLS } from '../lib/tools';
import { TOOL_GROUPS } from '../lib/toolGroups';
import { useSession } from '../state/session';
import { useUsage } from '../state/settings';
import { MODELS } from '../data/models';
import { isModelReady, useVault } from '../engine/vault';
import { todayKey } from '../lib/storage';

export default function OverviewPage() {
  const user = useSession((s) => s.user);
  const plan = useSession((s) => s.plan);
  const planName = useSession((s) => s.planName);
  const installed = useVault((s) => s.installed);
  const engines = useVault((s) => s.engineInstalled);
  const counts = useUsage((s) => s.counts);
  const date = useUsage((s) => s.date);

  const installedCount = MODELS.filter(
    (model) => isModelReady(model) && (model.runtime === 'classical' || model.bundled || Boolean(installed[model.id])),
  ).length;
  const todayCount = date === todayKey() ? Object.values(counts).reduce((sum, value) => sum + (value ?? 0), 0) : 0;
  const firstName = (user?.name || '').split(' ')[0];

  return (
    <div className="fade-in">
      <PageHead
        icon="home"
        title={firstName ? `Hello, ${firstName}` : 'Studio'}
        badge={plan === 'pro' ? <Badge tone="pro" icon="diamond">{planName}</Badge> : <Badge tone="free">{planName}</Badge>}
        actions={
          <>
            <Link to="/app/models" className="btn">
              <Icon name="model" size={16} /> Models
            </Link>
            {plan !== 'pro' && (
              <Link to="/app/subscription" className="btn btn-primary">
                <Icon name="diamond" size={16} /> Upgrade
              </Link>
            )}
          </>
        }
      />

      <div className="grid grid-stats ov-stats">
        <Stat label="Plan" value={planName} hint={plan === 'pro' ? 'Every room unlocked' : 'Free workspace'} icon="diamond" />
        <Stat label="Models" value={installedCount} hint={`${MODELS.length} in the catalogue`} icon="model" />
        <Stat label="Renders today" value={todayCount} hint={todayCount ? 'On this PC' : 'Ready when you are'} icon="activity" />
        <Stat label="GPU engine" value={engines.length ? 'Ready' : 'Off'} hint={engines.length ? engines.join(', ') : 'Install a model pack'} icon="cpu" />
      </div>

      <div className="ov-grid">
        <div className="ov-groups">
          {GROUPS.map((group) => {
            const tools = TOOLS.filter((tool) => tool.group === group);
            const meta = TOOL_GROUPS[group];
            return (
              <section className="ov-group" key={group} aria-labelledby={`group-${group}`}>
                <header className="ov-group-head">
                  <span className="ov-group-mark" aria-hidden="true">
                    <Icon name={meta.icon} size={17} />
                  </span>
                  <div className="ov-group-title">
                    <h2 id={`group-${group}`}>{group}</h2>
                    <p>{meta.blurb}</p>
                  </div>
                  <span className="ov-group-count">
                    {tools.length} {tools.length === 1 ? 'tool' : 'tools'}
                  </span>
                </header>
                <div className="ov-tool-grid">
                  {tools.map((tool) => {
                    const daily = tool.freeDaily && plan !== 'pro' ? `${tool.freeDaily}/day` : null;
                    return (
                      <Link key={tool.id} to={tool.route} className="tool-tile">
                        <span className="tool-tile-icon">
                          <Icon name={tool.icon} size={18} />
                        </span>
                        <span className="tool-tile-copy">
                          <span className="tool-tile-name">
                            {tool.name}
                            {tool.proOnly && <span className="tool-tile-pro">Pro</span>}
                          </span>
                          <span className="tool-tile-sub">
                            {tool.note}
                            {daily && <span className="tool-tile-daily">{daily}</span>}
                          </span>
                        </span>
                        <Icon name="arrow-up-right" size={14} className="tool-tile-go" />
                      </Link>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>

        <aside className="ov-side">
          <Card flush>
            <CardHead title="Studio status" icon="gauge" />
            <div className="rows">
              <Link to="/app/models" className="row-item">
                <span className="row-icon"><Icon name="model" size={16} /></span>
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
                  <span className="row-sub">Providers</span>
                </div>
                <Icon name="chevron-right" size={15} style={{ color: 'var(--muted)' }} />
              </Link>
            </div>
          </Card>

          {plan !== 'pro' && (
            <Card>
              <div className="ov-pro">
                <span className="ov-pro-mark"><Icon name="diamond" size={16} /></span>
                <div className="col" style={{ gap: 3 }}>
                  <span className="strong" style={{ fontSize: 13 }}>Unlock every room</span>
                  <span className="tiny muted">No daily caps, full model library.</span>
                </div>
                <div className="ov-pro-list">
                  {['Every tool and model', 'Unlimited renders', 'EPS, SVG and AI files'].map((item) => (
                    <span key={item}><Icon name="check" size={12} />{item}</span>
                  ))}
                </div>
                <Link to="/app/subscription" className="btn btn-sm btn-primary" style={{ alignSelf: 'flex-start' }}>
                  View plans
                </Link>
              </div>
            </Card>
          )}
        </aside>
      </div>
    </div>
  );
}
