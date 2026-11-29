import { Link } from 'react-router-dom';
import { Icon } from '../components/Icons';
import { Badge, Button, Card, CardHead, PageHead, Stat } from '../components/ui';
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
  const firstName = (user?.name || 'there').split(' ')[0];

  return (
    <div className="fade-in">
      <PageHead
        icon="home"
        title={`Good to see you, ${firstName}`}
        sub="Your studio at a glance. Pick a tool, install a model, or export something finished."
        badge={plan === 'pro' ? <Badge tone="pro" icon="diamond">Pro</Badge> : <Badge tone="free">Free plan</Badge>}
        actions={
          <>
            <Link to="/app/models" className="btn">
              <Icon name="hard-drive" size={16} /> Model library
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
        <Stat
          label="Plan"
          value={plan === 'pro' ? 'Pro' : 'Free'}
          hint={plan === 'pro' ? 'Every model unlocked' : 'Free models only'}
          icon="diamond"
        />
        <Stat label="Models ready" value={`${installedCount}`} hint={`${MODELS.length} in catalogue`} icon="hard-drive" />
        <Stat label="Today's renders" value={`${todayCount}`} hint="Resets at midnight" icon="activity" />
        <Stat
          label="GPU engine"
          value={engines.length ? 'Ready' : 'Optional'}
          hint={engines.length ? `${engines.length} pack installed` : 'Install Vulkan packs in Models'}
          icon="cpu"
        />
      </div>

      <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)', alignItems: 'start', gap: 16 }}>
        <div className="col" style={{ gap: 16 }}>
          {GROUPS.map((group) => (
            <section key={group}>
              <div className="row-between" style={{ marginBottom: 10 }}>
                <h2 style={{ fontSize: 14 }}>{group}</h2>
                <span className="tiny muted">{TOOLS.filter((t) => t.group === group).length} tools</span>
              </div>
              <div className="grid grid-tools">
                {TOOLS.filter((t) => t.group === group).map((tool) => (
                  <Link key={tool.id} to={tool.route} className="tool-tile">
                    <div className="tool-tile-top">
                      <span className="tool-tile-icon">
                        <Icon name={tool.icon} size={19} />
                      </span>
                      <div className="row" style={{ gap: 5 }}>
                        {tool.proOnly && <Badge tone="pro">Pro</Badge>}
                        {tool.freeDaily && plan !== 'pro' && <Badge tone="plain">{tool.freeDaily}/day</Badge>}
                      </div>
                    </div>
                    <div className="col" style={{ gap: 2 }}>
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
            <CardHead title="Studio status" icon="gauge" />
            <div className="rows">
              <div className="row-item">
                <span className="row-icon"><Icon name="hard-drive" size={16} /></span>
                <div className="row-main">
                  <span className="row-title">Model storage</span>
                  <span className="row-sub">{installedCount} ready · {MODELS.length} available</span>
                </div>
                <Link to="/app/models" className="btn btn-sm btn-quiet" aria-label="Open models">
                  <Icon name="chevron-right" size={15} />
                </Link>
              </div>
              <div className="row-item">
                <span className="row-icon"><Icon name="cpu" size={16} /></span>
                <div className="row-main">
                  <span className="row-title">Vulkan engines</span>
                  <span className="row-sub">{engines.length ? engines.join(', ') : 'Not installed'}</span>
                </div>
              </div>
              <div className="row-item">
                <span className="row-icon"><Icon name="key" size={16} /></span>
                <div className="row-main">
                  <span className="row-title">AI providers</span>
                  <span className="row-sub">Add keys for metadata generation</span>
                </div>
                <Link to="/app/settings" className="btn btn-sm btn-quiet">Open</Link>
              </div>
            </div>
          </Card>

          <Card>
            <div className="col" style={{ gap: 10 }}>
              <div className="row" style={{ gap: 8 }}>
                <Icon name="image" size={17} />
                <span className="strong" style={{ fontSize: 13 }}>First run tips</span>
              </div>
              <div className="col" style={{ gap: 8 }}>
                {[
                  'Built-in resamplers work instantly — no downloads.',
                  'Install Swin2SR or Real-ESRGAN for AI detail.',
                  'Drop an HTML file to render PNG, JPG, EPS or MP4.',
                ].map((tip) => (
                  <div className="row" key={tip} style={{ gap: 8, alignItems: 'flex-start' }}>
                    <Icon name="dot" size={8} style={{ marginTop: 6, color: 'var(--accent)' }} />
                    <span className="tiny muted" style={{ lineHeight: 1.5 }}>{tip}</span>
                  </div>
                ))}
              </div>
              <Link to="/app/upscale-image" className="btn btn-sm btn-primary" style={{ alignSelf: 'flex-start' }}>
                Start with an image
              </Link>
            </div>
          </Card>

          {plan !== 'pro' && (
            <Card>
              <div className="col" style={{ gap: 9 }}>
                <div className="row" style={{ gap: 8 }}>
                  <Icon name="diamond" size={17} />
                  <span className="strong" style={{ fontSize: 13 }}>Pro unlocks</span>
                </div>
                <div className="col" style={{ gap: 6 }}>
                  {['Real-ESRGAN & BiRefNet models', 'Unlimited motion renders', 'EPS, SVG and AI generators'].map((item) => (
                    <div className="row" key={item} style={{ gap: 7 }}>
                      <Icon name="check" size={13} style={{ color: 'var(--ok)' }} />
                      <span className="tiny">{item}</span>
                    </div>
                  ))}
                </div>
                <Link to="/app/subscription" className="btn btn-sm btn-accent" style={{ alignSelf: 'flex-start' }}>
                  Compare plans
                </Link>
              </div>
            </Card>
          )}

          <Card>
            <div className="col" style={{ gap: 6 }}>
              <span className="label">Shortcuts</span>
              <div className="row-between tiny"><span className="muted">Model library</span><span className="mono">Ctrl K</span></div>
              <div className="row-between tiny"><span className="muted">Close dialog</span><span className="mono">Esc</span></div>
              <div className="row-between tiny"><span className="muted">Run tool</span><span className="mono">Enter</span></div>
            </div>
          </Card>
          <Button variant="quiet" size="sm" icon="settings" onClick={() => { window.location.hash = '#/app/settings'; }}>
            Preferences
          </Button>
        </div>
      </div>
    </div>
  );
}
