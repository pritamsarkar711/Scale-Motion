import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo';
import { Icon } from '../components/Icons';
import { COMMUNITY_LINKS, DOWNLOAD_URL, GITHUB_URL, WHATSAPP_URL } from '../lib/links';
import { PLAN_CARDS } from '../lib/plans';
import { openExternal } from '../lib/platform';
import { TOOLS, type ToolMeta } from '../lib/tools';
import { useSession } from '../state/session';
import { toast } from '../state/ui';

const GROUP_COPY: Record<ToolMeta['group'], string> = {
  Enhance: 'Upscale stills and clips, or remove a background without sending files away.',
  Render: 'Turn HTML into PNG, JPG, MP4, EPS or SVG at production sizes.',
  Generate: 'Animate a photo, build a seamless motion loop or design an abstract background.',
  Vector: 'Produce editable EPS, SVG and Illustrator-ready artwork from a prompt or a raster.',
  Studio: 'Write marketplace metadata and research Adobe Stock before you upload.',
};

const GROUP_ICON: Record<ToolMeta['group'], 'scan' | 'code' | 'motion' | 'vector' | 'tag'> = {
  Enhance: 'scan',
  Render: 'code',
  Generate: 'motion',
  Vector: 'vector',
  Studio: 'tag',
};

function jump(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function go(url: string, label: string) {
  if (!url) {
    toast.info(`${label} link is coming soon.`);
    return;
  }
  openExternal(url);
}

export default function LandingPage() {
  const status = useSession((s) => s.status);
  const planName = useSession((s) => s.planName);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const groups = Array.from(new Set(TOOLS.map((tool) => tool.group)));

  return (
    <div className="landing">
      <header className={scrolled ? 'web-nav is-scrolled' : 'web-nav'}>
        <a className="web-brand" href="#top" aria-label="Scalmo home" onClick={(event) => { event.preventDefault(); jump('top'); }}>
          <Logo size={27} tone="dark" />
          <span>Scalmo</span>
        </a>
        <nav className="web-nav-links" aria-label="Sections">
          <a href="#features" onClick={(event) => { event.preventDefault(); jump('features'); }}>Features</a>
          <a href="#pricing" onClick={(event) => { event.preventDefault(); jump('pricing'); }}>Pricing</a>
          <a href="#community" onClick={(event) => { event.preventDefault(); jump('community'); }}>Community</a>
          <a href="#contact" onClick={(event) => { event.preventDefault(); jump('contact'); }}>Contact</a>
        </nav>
        <div className="web-nav-actions">
          {status === 'authenticated' ? (
            <Link className="btn btn-sm" to="/account">Account</Link>
          ) : (
            <Link className="btn btn-sm btn-quiet" to="/auth">Log in</Link>
          )}
          <button className="btn btn-sm btn-primary" type="button" onClick={() => go(DOWNLOAD_URL, 'Windows download')}>
            <Icon name="download" size={15} />
            Download
          </button>
        </div>
      </header>

      <main id="top">
        <section className="web-hero">
          <div className="web-hero-copy">
            <span className="web-kicker">Windows desktop studio</span>
            <h1>One studio for the images, clips and files you actually ship.</h1>
            <p>
              Upscale, cut out, animate, vectorise and render on your own PC. Scalmo keeps the heavy work local,
              then hands you clean files ready for a client or a marketplace.
            </p>
            <div className="web-hero-actions">
              <button className="btn btn-primary btn-lg" type="button" onClick={() => go(DOWNLOAD_URL, 'Windows download')}>
                <Icon name="download" size={18} />
                Download for Windows
              </button>
              <a className="btn btn-lg" href="#features" onClick={(event) => { event.preventDefault(); jump('features'); }}>
                See the tools
                <Icon name="arrow-down" size={17} />
              </a>
            </div>
            <div className="web-hero-meta">
              <span><Icon name="check" size={14} /> Windows 10 and 11</span>
              <span><Icon name="check" size={14} /> Local processing</span>
              <span><Icon name="check" size={14} /> Installer on GitHub Releases</span>
            </div>
          </div>

          <div className="web-desk" aria-hidden="true">
            <div className="web-desk-bar">
              <span className="web-desk-dot" />
              <span className="web-desk-dot" />
              <span className="web-desk-dot" />
              <span className="web-desk-title">Scalmo Studio</span>
            </div>
            <div className="web-desk-body">
              <div className="web-desk-rail">
                <span className="is-on" />
                <span />
                <span />
                <span />
                <span />
              </div>
              <div className="web-desk-stage">
                <div className="web-desk-art">
                  <span className="web-shape web-shape-a" />
                  <span className="web-shape web-shape-b" />
                  <span className="web-shape web-shape-c" />
                  <span className="web-shape web-shape-d" />
                  <span className="web-scan" />
                </div>
                <div className="web-desk-caption">
                  <span>Upscale</span>
                  <span>4K preview</span>
                  <span className="web-desk-ready">Ready</span>
                </div>
              </div>
            </div>
            <div className="web-desk-strip">
              <span>Enhance</span>
              <span>Render</span>
              <span>Generate</span>
              <span>Vector</span>
            </div>
          </div>
        </section>

        <section className="web-stats" aria-label="Studio facts">
          <div><strong>18</strong><span>tools in one window</span></div>
          <div><strong>16K</strong><span>largest image output</span></div>
          <div><strong>8K</strong><span>largest video output</span></div>
          <div><strong>1 PC</strong><span>per licence key</span></div>
        </section>

        <section className="web-section" id="features">
          <div className="web-section-head">
            <span className="web-kicker">Features</span>
            <h2>Built around the jobs that slow you down.</h2>
            <p>Each tool opens with the settings that matter, not a wall of switches.</p>
          </div>
          <div className="web-feature-grid">
            {groups.map((group) => {
              const tools = TOOLS.filter((tool) => tool.group === group);
              return (
                <article className="web-feature" key={group}>
                  <div className="web-feature-head">
                    <span className="web-feature-icon"><Icon name={GROUP_ICON[group]} size={19} /></span>
                    <h3>{group}</h3>
                  </div>
                  <p>{GROUP_COPY[group]}</p>
                  <ul>
                    {tools.map((tool) => (
                      <li key={tool.id}>
                        <Icon name={tool.icon} size={14} />
                        {tool.name}
                      </li>
                    ))}
                  </ul>
                </article>
              );
            })}
          </div>
        </section>

        <section className="web-section web-section-alt" id="pricing">
          <div className="web-section-head">
            <span className="web-kicker">Pricing</span>
            <h2>Start free. Upgrade when the work does.</h2>
            <p>Prices are in BDT. A licence key activates on one Windows PC.</p>
          </div>
          <div className="web-plan-grid">
            {PLAN_CARDS.map((plan) => (
              <article key={plan.code} className={plan.best ? 'web-plan is-best' : 'web-plan'}>
                <div className="web-plan-head">
                  <h3>{plan.name}</h3>
                  {plan.best && <span className="web-plan-flag">Most picked</span>}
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
                    <li className="is-missing" key={item}><Icon name="minus" size={14} />{item}</li>
                  ))}
                </ul>
                <button
                  className={plan.best ? 'btn btn-primary btn-block' : 'btn btn-block'}
                  type="button"
                  onClick={() => (plan.code === 'FR' ? go(DOWNLOAD_URL, 'Windows download') : go(WHATSAPP_URL, 'WhatsApp'))}
                >
                  {plan.code === 'FR' ? 'Download free' : 'Ask on WhatsApp'}
                </button>
              </article>
            ))}
          </div>
          <div className="web-plan-note">
            <Icon name="info" size={15} />
            <span>Buy or renew over WhatsApp. Your key and plan appear inside the desktop app.</span>
          </div>
        </section>

        <section className="web-section web-account-band" id="account">
          <div>
            <span className="web-kicker">Your account</span>
            <h2>Sign in here to manage the desktop licence.</h2>
            <p>Reset a password, check your current plan or download the installer again. Render work stays on your PC.</p>
          </div>
          <div className="web-account-actions">
            {status === 'authenticated' ? (
              <Link className="btn btn-primary" to="/account">Open account</Link>
            ) : (
              <>
                <Link className="btn btn-primary" to="/auth">Log in</Link>
                <Link className="btn" to="/auth?mode=reset">Reset password</Link>
              </>
            )}
            <button className="btn btn-quiet" type="button" onClick={() => go(DOWNLOAD_URL, 'Windows download')}>
              <Icon name="download" size={15} />
              Windows installer
            </button>
          </div>
        </section>

        <section className="web-section" id="community">
          <div className="web-section-head">
            <span className="web-kicker">Community</span>
            <h2>Get help from people who use the studio.</h2>
            <p>Updates, sample files and early builds are shared in the groups.</p>
          </div>
          <div className="web-community-grid">
            {COMMUNITY_LINKS.map((link) => (
              <button key={link.id} className="web-community" type="button" onClick={() => go(link.href, link.name)}>
                <span className="web-community-icon"><Icon name={link.id === 'telegram' ? 'globe' : link.id === 'facebook' ? 'user' : 'message'} size={20} /></span>
                <span className="web-community-body">
                  <strong>Join on {link.name}</strong>
                  <span>{link.href ? 'Open the group' : 'Link coming soon'}</span>
                </span>
                <Icon name={link.href ? 'arrow-up-right' : 'clock'} size={16} />
              </button>
            ))}
          </div>
        </section>

        <section className="web-contact" id="contact">
          <div>
            <span className="web-kicker">Contact</span>
            <h2>Questions before you buy?</h2>
            <p>Message the studio directly. Plan changes, licence help and custom work all start in one chat.</p>
          </div>
          <div className="web-contact-actions">
            <button className="btn btn-primary" type="button" onClick={() => go(WHATSAPP_URL, 'WhatsApp')}>
              <Icon name="message" size={16} />
              Chat on WhatsApp
            </button>
            <button className="btn" type="button" onClick={() => go(GITHUB_URL, 'GitHub')}>
              <Icon name="github" size={16} />
              View on GitHub
            </button>
          </div>
        </section>
      </main>

      <footer className="web-footer">
        <div className="web-footer-brand">
          <Logo size={23} tone="dark" />
          <span>Scalmo</span>
          {planName && status === 'authenticated' && <span className="web-footer-plan">{planName}</span>}
        </div>
        <div className="web-footer-links">
          <a href="#features" onClick={(event) => { event.preventDefault(); jump('features'); }}>Features</a>
          <a href="#pricing" onClick={(event) => { event.preventDefault(); jump('pricing'); }}>Pricing</a>
          <a href="#community" onClick={(event) => { event.preventDefault(); jump('community'); }}>Community</a>
          <Link to="/auth?mode=reset">Password help</Link>
        </div>
        <span className="web-footer-note">Desktop studio. Local processing. One licence per PC.</span>
      </footer>
    </div>
  );
}
