import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo';
import { Icon } from '../components/Icons';
import { SocialLogo } from '../components/SocialLogo';
import { COMMUNITY_LINKS, RELEASES_URL, WHATSAPP_URL } from '../lib/links';
import { PLAN_CARDS, PLAN_MATRIX, type PlanValue } from '../lib/plans';
import { formatReleaseDate, formatReleaseSize, loadReleases } from '../lib/releases';
import { GROUPS, TOOLS } from '../lib/tools';
import { TOOL_GROUPS } from '../lib/toolGroups';
import { openExternal } from '../lib/platform';
import { useSession } from '../state/session';

interface DownloadBuild {
  url: string;
  label: string;
  size: string;
  version: string;
  date: string;
}

function jump(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function go(url: string) {
  if (url) openExternal(url);
}

function PlanCell({ value }: { value: PlanValue }) {
  if (value === true) {
    return (
      <span className="web-cell-yes">
        <Icon name="check" size={15} />
        <span className="sr-only">Included</span>
      </span>
    );
  }
  if (value === false) {
    return (
      <span className="web-cell-no">
        <Icon name="x" size={14} />
        <span className="sr-only">Not included</span>
      </span>
    );
  }
  return (
    <span className="web-cell-value">
      <Icon name="check" size={14} />
      {value}
    </span>
  );
}

export default function LandingPage() {
  const status = useSession((s) => s.status);
  const planName = useSession((s) => s.planName);
  const [scrolled, setScrolled] = useState(false);
  const [build, setBuild] = useState<DownloadBuild | null>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadReleases(controller.signal)
      .then((releases) => {
        const latest = releases.find((release) => !release.prerelease) ?? releases[0];
        const asset = latest?.assets.find((entry) => entry.label === 'Installer') ?? latest?.assets[0];
        if (!latest || !asset) return;
        setBuild({
          url: asset.url,
          label: asset.label,
          size: formatReleaseSize(asset.size),
          version: latest.version,
          date: formatReleaseDate(latest.publishedAt),
        });
      })
      .catch(() => {
        /* The download button falls back to the public build archive. */
      });
    return () => controller.abort();
  }, []);

  const downloadHref = build?.url ?? RELEASES_URL;
  const buildMeta = build
    ? [build.version, build.label, build.size, build.date].filter(Boolean).join(' · ')
    : 'Windows 10/11 · 64-bit';

  const year = new Date().getFullYear();

  return (
    <div className="landing">
      <header className={scrolled ? 'web-nav is-scrolled' : 'web-nav'}>
        <a className="web-brand" href="#top" aria-label="Scalmo home" onClick={(event) => { event.preventDefault(); jump('top'); }}>
          <Logo size={28} tone="dark" />
          <span>Scalmo</span>
        </a>
        <nav className="web-nav-links" aria-label="Sections">
          <a href="#tools" onClick={(event) => { event.preventDefault(); jump('tools'); }}>Tools</a>
          <a href="#pricing" onClick={(event) => { event.preventDefault(); jump('pricing'); }}>Pricing</a>
          <a href="#download" onClick={(event) => { event.preventDefault(); jump('download'); }}>Download</a>
        </nav>
        <div className="web-nav-actions">
          {status === 'authenticated' ? (
            <Link className="btn btn-sm btn-quiet" to="/account">Account</Link>
          ) : (
            <Link className="btn btn-sm btn-quiet" to="/auth">Log in</Link>
          )}
          <a className="btn btn-sm btn-primary web-nav-download" href={downloadHref} download={build ? '' : undefined}>
            <Icon name="download" size={15} />
            Download for Windows
          </a>
        </div>
      </header>

      <main id="top">
        <section className="web-hero">
          <div className="web-hero-copy">
            <span className="web-kicker web-kicker-mark">Windows studio</span>
            <h1>Make it clean. Ship it fast.</h1>
            <p>Eighteen pro tools to upscale, cut out, render and export — all on your own PC.</p>
            <div className="web-hero-actions">
              <a className="btn btn-primary btn-lg" href={downloadHref} download={build ? '' : undefined}>
                <Icon name="download" size={18} />
                Download for Windows
              </a>
              <a className="btn btn-lg" href="#pricing" onClick={(event) => { event.preventDefault(); jump('pricing'); }}>
                Compare plans
                <Icon name="arrow-down" size={17} />
              </a>
            </div>
            <div className="web-hero-meta">
              <span><Icon name="monitor" size={13} />Windows 10/11</span>
              <span><Icon name="cpu" size={13} />64-bit</span>
              <span><Icon name="hard-drive" size={13} />Local engine</span>
            </div>
          </div>

          <div className="web-preview" aria-hidden="true">
            <div className="web-preview-bar">
              <span className="web-preview-mark"><Logo size={17} tone="dark" /></span>
              <span className="web-preview-title">Scalmo Studio</span>
              <span className="web-preview-chip">Windows</span>
            </div>
            <div className="web-preview-body">
              <div className="web-preview-rail">
                <span className="is-on"><Icon name="home" size={12} /></span>
                <span><Icon name="scan" size={12} /></span>
                <span><Icon name="code" size={12} /></span>
                <span><Icon name="motion" size={12} /></span>
                <span><Icon name="vector" size={12} /></span>
                <span><Icon name="tag" size={12} /></span>
              </div>
              <div className="web-preview-canvas">
                <div className="web-preview-head">
                  <div>
                    <span className="web-preview-eyebrow">Workspace</span>
                    <strong>Studio overview</strong>
                  </div>
                  <span className="web-preview-plan">Pro</span>
                </div>
                <div className="web-preview-stats">
                  <span><strong>18</strong>tools</span>
                  <span><strong>12</strong>models</span>
                  <span><strong>0</strong>queued</span>
                </div>
                <div className="web-preview-groups">
                  {GROUPS.map((group) => (
                    <div className="web-preview-group" key={group}>
                      <div className="web-preview-group-head">
                        <Icon name={TOOL_GROUPS[group].icon} size={12} />
                        <span>{group}</span>
                        <em>{TOOLS.filter((tool) => tool.group === group).length}</em>
                      </div>
                      <div className="web-preview-tools">
                        {TOOLS.filter((tool) => tool.group === group).slice(0, 4).map((tool) => (
                          <span key={tool.id} title={tool.name}><Icon name={tool.icon} size={11} /></span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="web-facts" aria-label="Studio facts">
          <div><strong>18</strong><span>Studio tools</span></div>
          <div><strong>16K</strong><span>Still output</span></div>
          <div><strong>8K</strong><span>Video output</span></div>
          <div><strong>100%</strong><span>On your PC</span></div>
        </section>

        <section className="web-section" id="tools">
          <div className="web-section-head">
            <span className="web-kicker">Toolset</span>
            <h2>Five rooms. One studio.</h2>
          </div>
          <div className="web-pillar-grid">
            {GROUPS.map((group) => (
              <article className="web-pillar" key={group}>
                <span className="web-pillar-icon"><Icon name={TOOL_GROUPS[group].icon} size={20} /></span>
                <div className="web-pillar-copy">
                  <h3>{group}</h3>
                  <p>{TOOL_GROUPS[group].blurb}</p>
                </div>
                <span className="web-pillar-count">{TOOLS.filter((tool) => tool.group === group).length}</span>
              </article>
            ))}
          </div>
        </section>

        <section className="web-pricing" id="pricing">
          <div className="web-section-head">
            <span className="web-kicker">Pricing</span>
            <h2>Pick your plan.</h2>
            <p>Every plan runs locally. Paid plans lift the ceilings.</p>
          </div>
          <div className="web-plan-grid">
            {PLAN_CARDS.map((plan) => (
              <article key={plan.code} className={plan.best ? 'web-plan is-best' : 'web-plan'}>
                <div className="web-plan-head">
                  <h3>{plan.name}</h3>
                  {plan.best && <span className="web-plan-flag">Most used</span>}
                </div>
                <div className="web-plan-price">
                  <strong>{plan.price}</strong>
                  <span>{plan.cadence}</span>
                </div>
                <p className="web-plan-tagline">{plan.tagline}</p>
                <ul className="web-plan-list">
                  {plan.features.map((item) => (
                    <li key={item}><Icon name="check" size={14} />{item}</li>
                  ))}
                  {plan.missing?.map((item) => (
                    <li className="is-missing" key={item}><Icon name="x" size={13} />{item}</li>
                  ))}
                </ul>
                {plan.code === 'FR' ? (
                  <Link className="btn btn-block" to="/auth?mode=create">Start free</Link>
                ) : (
                  <button className="btn btn-primary btn-block" type="button" onClick={() => go(WHATSAPP_URL)}>
                    <SocialLogo id="whatsapp" size={15} color={false} />
                    Get {plan.name}
                  </button>
                )}
              </article>
            ))}
          </div>

          <details className="web-matrix" open>
            <summary>
              <span className="web-matrix-title">Compare every feature</span>
              <span className="web-matrix-hint">Tick included · cross not included</span>
              <Icon name="chevron-down" size={16} />
            </summary>
            <div className="web-matrix-scroll">
              <table className="web-matrix-table">
                <thead>
                  <tr>
                    <th scope="col">Feature</th>
                    {PLAN_CARDS.map((plan) => <th scope="col" key={plan.code}>{plan.name}</th>)}
                  </tr>
                </thead>
                {PLAN_MATRIX.map((group) => (
                  <tbody key={group.title}>
                    <tr className="web-matrix-group">
                      <th colSpan={4}>
                        {group.title}
                        {group.note && <span>{group.note}</span>}
                      </th>
                    </tr>
                    {group.rows.map((row) => (
                      <tr key={row.label}>
                        <th scope="row">{row.label}</th>
                        <td><PlanCell value={row.values.FR} /></td>
                        <td><PlanCell value={row.values.ST} /></td>
                        <td><PlanCell value={row.values.PR} /></td>
                      </tr>
                    ))}
                  </tbody>
                ))}
              </table>
            </div>
          </details>
          <p className="web-pricing-note">
            Monthly billing. Switch or stop any time.
          </p>
        </section>

        <section className="web-download" id="download">
          <div className="web-download-inner">
            <div className="web-download-copy">
              <span className="web-kicker web-kicker-light">Windows build</span>
              <h2>Scalmo for Windows.</h2>
              <p>Install once. Sign in to unlock your plan. No account needed to download.</p>
            </div>
            <div className="web-download-action">
              <a className="btn btn-lg web-download-btn" href={downloadHref} download={build ? '' : undefined}>
                <Icon name="download" size={18} />
                Download for Windows
              </a>
              <span className="web-download-meta">{buildMeta}</span>
            </div>
          </div>
        </section>

        <section className="web-support" id="community">
          <div className="web-support-copy">
            <span className="web-kicker">Support</span>
            <h2>Plans, keys, setup.</h2>
          </div>
          <div className="web-support-links">
            {COMMUNITY_LINKS.map((link) => (
              <button key={link.id} className="web-support-link" type="button" onClick={() => go(link.href)}>
                <SocialLogo id={link.id} size={18} />
                <span>{link.name}</span>
                {!link.href && <em>Soon</em>}
                <Icon name="arrow-up-right" size={14} />
              </button>
            ))}
          </div>
        </section>
      </main>

      <footer className="web-footer">
        <div className="web-footer-inner">
          <div className="web-footer-top">
            <div className="web-footer-brand">
              <Logo size={30} />
              <div>
                <strong>Scalmo</strong>
                <p>The Windows studio for clean, fast production.</p>
              </div>
              {planName && status === 'authenticated' && <span className="web-footer-plan">{planName}</span>}
            </div>
            <div className="web-footer-cols">
              <div>
                <span>Product</span>
                <a href="#tools" onClick={(event) => { event.preventDefault(); jump('tools'); }}>Tools</a>
                <a href="#pricing" onClick={(event) => { event.preventDefault(); jump('pricing'); }}>Pricing</a>
                <a href="#download" onClick={(event) => { event.preventDefault(); jump('download'); }}>Download</a>
              </div>
              <div>
                <span>Account</span>
                {status === 'authenticated' ? <Link to="/account">Account desk</Link> : <Link to="/auth">Log in</Link>}
                <Link to="/auth?mode=create">Create account</Link>
                <Link to="/auth?mode=reset">Password help</Link>
              </div>
              <div>
                <span>Support</span>
                <button type="button" onClick={() => go(WHATSAPP_URL)}>WhatsApp</button>
                <a href="#community" onClick={(event) => { event.preventDefault(); jump('community'); }}>Community</a>
                <a href="./LICENSE.txt" target="_blank" rel="noreferrer">Licence</a>
              </div>
            </div>
          </div>
          <div className="web-footer-bottom">
            <span>© {year} Scalmo. All rights reserved.</span>
            <span>Made for Windows 10 and 11.</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
