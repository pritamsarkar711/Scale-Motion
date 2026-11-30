import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo';
import { Icon } from '../components/Icons';
import { SocialLogo } from '../components/SocialLogo';
import { COMMUNITY_LINKS, WHATSAPP_URL } from '../lib/links';
import { PLAN_CARDS } from '../lib/plans';
import { openExternal } from '../lib/platform';
import { TOOLS, type ToolMeta } from '../lib/tools';
import { useSession } from '../state/session';
import { toast } from '../state/ui';

const GROUP_COPY: Record<ToolMeta['group'], string> = {
  Enhance: 'Clean up and scale.',
  Render: 'HTML in, files out.',
  Generate: 'Motion and backgrounds.',
  Vector: 'Editable vector art.',
  Studio: 'Metadata and research.',
};

const GROUP_ICON: Record<ToolMeta['group'], 'scan' | 'code' | 'motion' | 'vector' | 'tag'> = {
  Enhance: 'scan',
  Render: 'code',
  Generate: 'motion',
  Vector: 'vector',
  Studio: 'tag',
};

const PLAN_FEATURES: Record<string, string[]> = {
  FR: ['All Enhance tools', 'Image to Vector', '5 free runs a day', '2K images and video'],
  ST: ['Every tool unlocked', 'No daily limits', '4K video, 8K images', 'Built-in metadata model'],
  PR: ['Everything in Starter', '8K video, 16K images', 'Every premium model', 'Priority support'],
  LF: ['Everything in Pro', 'No renewal', 'All future updates', 'One PC per key'],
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
        </nav>
        <div className="web-nav-actions">
          {status === 'authenticated' ? (
            <Link className="btn btn-sm btn-quiet" to="/account">Account</Link>
          ) : (
            <Link className="btn btn-sm btn-quiet" to="/auth">Log in</Link>
          )}
          <Link className="btn btn-sm btn-primary" to="/auth?mode=create">
            <Icon name="user" size={15} />
            Create account
          </Link>
        </div>
      </header>

      <main id="top">
        <section className="web-hero">
          <div className="web-hero-copy">
            <span className="web-kicker">Scalmo Studio</span>
            <h1>Make it clean. Ship it fast.</h1>
            <p>Upscale, cut out, animate and export. Everything runs on your PC.</p>
            <div className="web-hero-actions">
              <Link className="btn btn-primary btn-lg" to="/auth?mode=create">
                <Icon name="user" size={18} />
                Create account
              </Link>
              <a className="btn btn-lg" href="#features" onClick={(event) => { event.preventDefault(); jump('features'); }}>
                See features
                <Icon name="arrow-down" size={17} />
              </a>
            </div>
          </div>

          <div className="web-desk" aria-hidden="true">
            <div className="web-desk-bar">
              <span className="web-desk-dot" />
              <span className="web-desk-dot" />
              <span className="web-desk-dot" />
              <span className="web-desk-title">Scalmo Studio</span>
              <span className="web-desk-open">Studio view</span>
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
          <div><strong>18</strong><span>tools</span></div>
          <div><strong>16K</strong><span>image output</span></div>
          <div><strong>8K</strong><span>video output</span></div>
        </section>

        <section className="web-section" id="features">
          <div className="web-section-head">
            <span className="web-kicker">Tools</span>
            <h2>One window. Every job.</h2>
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
            <h2>A plan for every desk.</h2>
          </div>
          <div className="web-plan-grid">
            {PLAN_CARDS.map((plan) => (
              <article key={plan.code} className={plan.best ? 'web-plan is-best' : 'web-plan'}>
                <div className="web-plan-head">
                  <h3>{plan.name}</h3>
                  {plan.best && <span className="web-plan-flag">Popular</span>}
                </div>
                <div className="web-plan-price">
                  <strong>{plan.price}</strong>
                  <span>{plan.cadence}</span>
                </div>
                <ul className="web-plan-list">
                  {(PLAN_FEATURES[plan.code] ?? plan.features.slice(0, 4)).map((item) => (
                    <li key={item}><Icon name="check" size={14} />{item}</li>
                  ))}
                </ul>
                {plan.code === 'FR' ? (
                  <Link className="btn btn-block" to="/auth?mode=create">Start free</Link>
                ) : (
                  <button className="btn btn-primary btn-block" type="button" onClick={() => go(WHATSAPP_URL, 'WhatsApp')}>
                    <SocialLogo id="whatsapp" size={15} color={false} />
                    Get {plan.name}
                  </button>
                )}
              </article>
            ))}
          </div>
        </section>

        <section className="web-section web-account-band" id="account">
          <div>
            <span className="web-kicker">Account</span>
            <h2>Your licence, in one place.</h2>
            <p>Get the app, check your plan and manage your password.</p>
          </div>
          <div className="web-account-actions">
            {status === 'authenticated' ? (
              <Link className="btn btn-primary" to="/account">Open account</Link>
            ) : (
              <Link className="btn btn-primary" to="/auth">Log in</Link>
            )}
            <Link className="btn" to="/auth?mode=reset">Reset password</Link>
          </div>
        </section>

        <section className="web-section" id="community">
          <div className="web-section-head">
            <span className="web-kicker">Community</span>
            <h2>Pick your channel.</h2>
          </div>
          <div className="web-community-grid">
            {COMMUNITY_LINKS.map((link) => (
              <button key={link.id} className="web-community" type="button" onClick={() => go(link.href, link.name)}>
                <span className={`web-community-icon is-${link.id}`}>
                  <SocialLogo id={link.id} size={22} />
                </span>
                <span className="web-community-body">
                  <strong>Join {link.name}</strong>
                  <span>{link.href ? 'Open the group' : 'Coming soon'}</span>
                </span>
                <Icon name={link.href ? 'arrow-up-right' : 'clock'} size={16} />
              </button>
            ))}
          </div>
        </section>

        <section className="web-contact" id="contact">
          <div>
            <span className="web-kicker">Support</span>
            <h2>Need a hand?</h2>
            <p>One chat for plans, keys and setup.</p>
          </div>
          <div className="web-contact-actions">
            <button className="btn web-wa-btn" type="button" onClick={() => go(WHATSAPP_URL, 'WhatsApp')}>
              <SocialLogo id="whatsapp" size={18} color={false} />
              Chat on WhatsApp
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
        <span className="web-footer-note">Scalmo Studio. One PC per key.</span>
      </footer>
    </div>
  );
}
