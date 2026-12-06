import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo';
import { Icon } from '../components/Icons';
import { SocialLogo } from '../components/SocialLogo';
import { COMMUNITY_LINKS, DOWNLOAD_URL, PORTABLE_URL, TELEGRAM_URL, WHATSAPP_URL } from '../lib/links';
import { PLAN_CARDS } from '../lib/plans';
import {
  formatReleaseDate,
  formatReleaseSize,
  loadReleases,
  pickLatestRelease,
  releaseDownloads,
} from '../lib/releases';
import { GROUPS, TOOLS } from '../lib/tools';
import { TOOL_GROUPS } from '../lib/toolGroups';
import { openExternal } from '../lib/platform';
import { useSession } from '../state/session';

interface BuildInfo {
  version: string;
  date: string;
  installerHref: string;
  installerSize: string;
  portableHref: string;
  portableSize: string;
}

const STEPS = [
  { title: 'Add files', body: 'Drop in a photo, a clip, or an HTML page.' },
  { title: 'Pick a room', body: 'Choose the job: enhance, render, generate, vector, or metadata.' },
  { title: 'Export the delivery', body: 'Save the file type you need, then write the titles and keywords.' },
];

const EXPORT_FORMATS = ['PNG', 'JPG', 'WebP', 'PSD', 'SVG', 'EPS', 'AI', 'MP4'];

function jump(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function go(url: string) {
  if (url) openExternal(url);
}

function AppMockup() {
  return (
    <div className="app-shot" aria-hidden="true">
      <div className="app-shot-top">
        <span className="app-shot-dots"><i /><i /><i /></span>
        <span className="app-shot-brand"><Logo size={18} tone="dark" /><b>Scalmo</b></span>
        <span className="app-shot-search"><Icon name="search" size={12} />Search tools and models</span>
        <span className="app-shot-plan">Pro</span>
      </div>
      <div className="app-shot-body">
        <aside className="app-shot-rail">
          <span className="app-shot-rail-logo"><Logo size={20} tone="dark" /></span>
          <span className="is-on"><Icon name="home" size={14} /></span>
          <span><Icon name="scan" size={14} /></span>
          <span><Icon name="code" size={14} /></span>
          <span><Icon name="motion" size={14} /></span>
          <span><Icon name="vector" size={14} /></span>
          <span><Icon name="tag" size={14} /></span>
          <span className="app-shot-avatar">PS</span>
        </aside>
        <div className="app-shot-main">
          <div className="app-shot-head">
            <span className="app-shot-page-icon"><Icon name="scan" size={17} /></span>
            <div>
              <strong>Media Upscaler</strong>
              <span>Sharpen detail at any size.</span>
            </div>
            <em>4x</em>
          </div>
          <div className="app-shot-grid">
            <div className="app-shot-stage">
              <div className="app-shot-stage-bar">
                <span>Source</span>
                <span>2048 x 2048</span>
              </div>
              <div className="app-shot-frame">
                <img src="/app-art.webp" alt="" role="presentation" width={900} height={900} />
                <span className="app-shot-crop" />
              </div>
              <div className="app-shot-stage-foot">
                <span><Icon name="image" size={11} /> study 04.png</span>
                <span>2.4 MB</span>
              </div>
            </div>
            <div className="app-shot-panel">
              <span className="app-shot-label">Model</span>
              <div className="app-shot-model is-active">
                <span><Icon name="model" size={13} />Scalmo Detail 4x</span>
                <Icon name="check" size={12} />
              </div>
              <div className="app-shot-model">
                <span><Icon name="model" size={13} />Scalmo Smooth 2x</span>
              </div>
              <span className="app-shot-label">Output</span>
              <div className="app-shot-choice"><span>8192 x 8192</span><Icon name="chevron-down" size={12} /></div>
              <div className="app-shot-pair">
                <div><span className="app-shot-label">Format</span><b>PNG</b></div>
                <div><span className="app-shot-label">Quality</span><b>High</b></div>
              </div>
              <button type="button" className="app-shot-run" tabIndex={-1}>Run upscale</button>
              <span className="app-shot-note"><Icon name="check" size={11} />Ready</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LandingPage() {
  const status = useSession((s) => s.status);
  const [scrolled, setScrolled] = useState(false);
  const [build, setBuild] = useState<BuildInfo | null>(null);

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
        const latest = pickLatestRelease(releases);
        if (!latest) return;
        const { installer, portable } = releaseDownloads(latest);
        if (!installer && !portable) return;
        setBuild({
          version: latest.version,
          date: formatReleaseDate(latest.publishedAt),
          installerHref: installer?.url ?? DOWNLOAD_URL,
          installerSize: installer ? formatReleaseSize(installer.size) : '',
          portableHref: portable?.url ?? PORTABLE_URL,
          portableSize: portable ? formatReleaseSize(portable.size) : '',
        });
      })
      .catch(() => {
        /* The download buttons fall back to the redirect paths. */
      });
    return () => controller.abort();
  }, []);

  const installerHref = build?.installerHref ?? DOWNLOAD_URL;
  const portableHref = build?.portableHref ?? PORTABLE_URL;
  const versionLine = build?.version
    ? ['Version ' + build.version, build.date ? 'updated ' + build.date : ''].filter(Boolean).join(', ')
    : 'The newest build, straight from the release desk.';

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
          <a href="#pricing" onClick={(event) => { event.preventDefault(); jump('pricing'); }}>Plans</a>
          <a href="#download" onClick={(event) => { event.preventDefault(); jump('download'); }}>Download</a>
          <a href="#community" onClick={(event) => { event.preventDefault(); jump('community'); }}>Community</a>
        </nav>
        <div className="web-nav-actions">
          {status === 'authenticated' ? (
            <Link className="btn btn-sm btn-quiet" to="/account">Account</Link>
          ) : (
            <Link className="btn btn-sm btn-quiet" to="/auth">Log in</Link>
          )}
          <a className="btn btn-sm btn-primary web-nav-download" href={installerHref} download="">
            <Icon name="download" size={15} />
            Download
          </a>
        </div>
      </header>

      <main id="top">
        <section className="web-hero">
          <div className="web-hero-copy">
            <span className="web-kicker">Scalmo for Windows</span>
            <h1>Clean files. Fast delivery.</h1>
            <p>
              One desk for the work between the shoot and the upload. Enlarge a still,
              cut a background, trace artwork into editable paths, render HTML into print
              files, and write the metadata marketplaces ask for.
            </p>
            <div className="web-hero-actions">
              <a className="btn btn-primary btn-lg" href={installerHref} download="">
                <Icon name="download" size={18} />
                Download for Windows
              </a>
              <a className="btn btn-lg" href="#tools" onClick={(event) => { event.preventDefault(); jump('tools'); }}>
                See what is inside
                <Icon name="arrow-down" size={17} />
              </a>
            </div>
            <div className="web-hero-build">
              <span className="web-hero-build-dot" aria-hidden="true" />
              <div className="web-hero-build-lines">
                <div className="web-hero-build-line">
                  <strong>{build?.version ? `Version ${build.version}` : 'Latest Windows build'}</strong>
                  {build?.date ? <span>Updated {build.date}</span> : null}
                </div>
                <div className="web-hero-build-line">
                  <span>64-bit</span>
                  {build?.installerSize ? <span>Installer {build.installerSize}</span> : null}
                  {build?.portableSize ? <span>Portable {build.portableSize}</span> : null}
                </div>
              </div>
            </div>
          </div>
          <AppMockup />
        </section>

        <section className="web-facts" aria-label="Scalmo facts">
          <div><strong>{TOOLS.length}</strong><span>Tools</span></div>
          <div><strong>16K</strong><span>Still export</span></div>
          <div><strong>8K</strong><span>Video export</span></div>
          <div><strong>{GROUPS.length}</strong><span>Rooms</span></div>
        </section>

        <section className="web-section" id="tools">
          <div className="web-section-head">
            <span className="web-kicker">Toolset</span>
            <h2>Five rooms. One workspace.</h2>
            <p>Every job has a room. You drop files in, choose a preset, and take out a file you can deliver.</p>
          </div>

          <div className="web-steps">
            {STEPS.map((step, index) => (
              <div className="web-step" key={step.title}>
                <span className="web-step-no">{String(index + 1).padStart(2, '0')}</span>
                <b>{step.title}</b>
                <p>{step.body}</p>
              </div>
            ))}
          </div>

          <div className="web-roomlist">
            {GROUPS.map((group) => {
              const tools = TOOLS.filter((tool) => tool.group === group);
              return (
                <article className="web-roomrow" key={group}>
                  <aside className="web-roomrow-aside">
                    <span className="web-room-icon"><Icon name={TOOL_GROUPS[group].icon} size={18} /></span>
                    <h3>{group}</h3>
                    <p>{TOOL_GROUPS[group].blurb}</p>
                    <em>{tools.length} {tools.length === 1 ? 'tool' : 'tools'}</em>
                  </aside>
                  <div className="web-roomgrid">
                    {tools.map((tool) => (
                      <div className="web-tool" key={tool.id}>
                        <b>{tool.name}</b>
                        <span>{tool.summary ?? tool.note}</span>
                        {tool.proOnly ? (
                          <i className="web-tool-tag is-pro">Pro plan</i>
                        ) : tool.freeDaily ? (
                          <i className="web-tool-tag">{tool.freeDaily} free runs a day</i>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </article>
              );
            })}
          </div>

          <div className="web-formats">
            <span>Exports</span>
            <ul>
              {EXPORT_FORMATS.map((format) => (
                <li key={format}>{format}</li>
              ))}
            </ul>
          </div>
        </section>

        <section className="web-pricing" id="pricing">
          <div className="web-section-head">
            <span className="web-kicker">Plans</span>
            <h2>Pick your plan.</h2>
            <p>Free runs on a daily allowance. Starter and Pro lift the allowance and the output sizes.</p>
          </div>

          <div className="web-plan-stack">
            {PLAN_CARDS.map((plan) => {
              return (
                <article key={plan.code} className={plan.best ? 'web-plan-detail is-best' : 'web-plan-detail'}>
                  <div className="web-plan-aside">
                    <div className="web-plan-head">
                      <h3>{plan.name}</h3>
                      {plan.best && <span className="web-plan-flag">Most used</span>}
                    </div>
                    <div className="web-plan-price">
                      <strong>{plan.price}</strong>
                      <span>{plan.cadence}</span>
                    </div>
                    <p>{plan.tagline}</p>
                    {plan.code === 'FR' ? (
                      <Link className="btn btn-block" to="/auth?mode=create">Start free</Link>
                    ) : (
                      <button
                        className="btn btn-primary btn-block"
                        type="button"
                        onClick={() => go(`${WHATSAPP_URL.split('?')[0]}?text=${encodeURIComponent(`Hi, I want Scalmo ${plan.name} (${plan.price} per month). Please send a licence key.`)}`)}
                      >
                        <SocialLogo id="whatsapp" size={15} />
                        Message on WhatsApp
                      </button>
                    )}
                  </div>

                  <div className="web-plan-lists">
                    <div className="web-plan-column">
                      <h4>Included</h4>
                      <ul className="web-plan-simple">
                        {plan.features.map((line) => (
                          <li key={line}><Icon name="check" size={13} />{line}</li>
                        ))}
                      </ul>
                    </div>
                    {plan.missing?.length ? (
                      <div className="web-plan-column is-missing">
                        <h4>Not included</h4>
                        <ul>
                          {plan.missing.map((line) => (
                            <li key={line}><Icon name="x" size={12} />{line}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        <section className="web-download" id="download">
          <div className="web-download-inner">
            <div className="web-download-copy">
              <span className="web-kicker">Download</span>
              <h2>Scalmo for Windows.</h2>
              <p>{versionLine}</p>
              <p className="web-download-note">The installer sets up in a minute. Portable runs from a folder you can carry.</p>
            </div>
            <div className="web-download-action">
              <a className="btn btn-lg web-download-btn" href={installerHref} download="">
                <Icon name="download" size={18} />
                Download for Windows
                {build?.installerSize ? <em>{build.installerSize}</em> : null}
              </a>
              <a className="btn btn-lg web-download-quiet" href={portableHref} download="">
                <Icon name="download" size={18} />
                Portable build
                {build?.portableSize ? <em>{build.portableSize}</em> : null}
              </a>
            </div>
          </div>
        </section>

        <section className="web-support" id="community">
          <div className="web-support-copy">
            <span className="web-kicker">Community</span>
            <h2>Talk to us.</h2>
            <p>Questions about a plan, a licence key, or a file that came out wrong.</p>
          </div>
          <div className="web-support-links">
            {COMMUNITY_LINKS.map((link) => (
              <button key={link.id} className="web-support-link" type="button" disabled={!link.href} onClick={() => go(link.href)}>
                <SocialLogo id={link.id} size={19} />
                <span>{link.name}</span>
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
                <p>Clean files. Fast delivery.</p>
              </div>
            </div>
            <div className="web-footer-cols">
              <div>
                <span>Product</span>
                <a href="#tools" onClick={(event) => { event.preventDefault(); jump('tools'); }}>Tools</a>
                <a href="#pricing" onClick={(event) => { event.preventDefault(); jump('pricing'); }}>Plans</a>
                <a href="#download" onClick={(event) => { event.preventDefault(); jump('download'); }}>Download</a>
              </div>
              <div>
                <span>Account</span>
                {status === 'authenticated' ? <Link to="/account">Account desk</Link> : <Link to="/auth">Log in</Link>}
                <Link to="/auth?mode=create">Create account</Link>
                <Link to="/auth?mode=reset">Password help</Link>
              </div>
              <div>
                <span>Community</span>
                <button type="button" onClick={() => go(WHATSAPP_URL)}>WhatsApp</button>
                <button type="button" onClick={() => go(TELEGRAM_URL)}>Telegram</button>
              </div>
            </div>
          </div>
          <div className="web-footer-bottom">
            <span>Scalmo {year}. All rights reserved.</span>
            <a href="./LICENSE.txt" target="_blank" rel="noreferrer">Licence</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
