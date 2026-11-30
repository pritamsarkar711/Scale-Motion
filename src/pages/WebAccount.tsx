import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Logo } from '../components/Logo';
import { Icon } from '../components/Icons';
import { Badge, Button, Field, TextInput } from '../components/ui';
import { RELEASES_URL, WHATSAPP_URL } from '../lib/links';
import { openExternal } from '../lib/platform';
import { formatReleaseDate, formatReleaseSize, loadReleases, type StudioRelease } from '../lib/releases';
import { useSession } from '../state/session';
import { toast } from '../state/ui';

function scrollToDownloads() {
  document.getElementById('downloads')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export default function WebAccountPage() {
  const navigate = useNavigate();
  const session = useSession();
  const signedIn = session.status === 'authenticated';
  const name = session.user?.name || session.user?.email || 'Studio account';
  const [releases, setReleases] = useState<StudioRelease[]>([]);
  const [loading, setLoading] = useState(false);
  const [releaseError, setReleaseError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  useEffect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setReleaseError(null);
    loadReleases(controller.signal)
      .then((list) => {
        if (active) setReleases(list);
      })
      .catch((error: unknown) => {
        if (!active || (error instanceof DOMException && error.name === 'AbortError')) return;
        setReleaseError(error instanceof Error ? error.message : 'Release history could not be loaded.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [signedIn, attempt]);

  const latest = releases.find((release) => !release.prerelease) ?? releases[0];
  const older = latest ? releases.filter((release) => release.version !== latest.version) : [];

  const changePassword = async () => {
    setPasswordError(null);
    if (newPassword !== confirmPassword) {
      setPasswordError('The new passwords do not match.');
      return;
    }
    setPasswordBusy(true);
    try {
      const result = await session.changePassword(currentPassword, newPassword);
      if (!result.ok) {
        setPasswordError(result.message);
        return;
      }
      toast.ok(result.message);
      setPasswordOpen(false);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } finally {
      setPasswordBusy(false);
    }
  };

  return (
    <div className="web-account-page">
      <header className="web-nav">
        <Link className="web-brand" to="/" aria-label="Scalmo home">
          <Logo size={27} tone="dark" />
          <span>Scalmo</span>
        </Link>
        <div className="web-nav-actions">
          <Link className="btn btn-sm btn-quiet" to="/">Home</Link>
          <button className="btn btn-sm btn-primary" type="button" onClick={() => (signedIn ? scrollToDownloads() : navigate('/auth'))}>
            <Icon name="download" size={15} />
            Download
          </button>
        </div>
      </header>

      <main className="web-account-main">
        <div className="web-account-head">
          <span className="web-kicker">Account</span>
          <h1>{signedIn ? name : 'Sign in to your account'}</h1>
          {signedIn ? (
            <p>{session.user?.email}</p>
          ) : (
            <p>Use the account you created for the desktop studio.</p>
          )}
        </div>

        {!signedIn ? (
          <div className="web-account-card">
            <p className="muted">This page only opens with a signed-in account.</p>
            <Link className="btn btn-primary" to="/auth">Log in</Link>
          </div>
        ) : (
          <>
            <section className="downloads" id="downloads" aria-labelledby="downloads-title">
              <div className="downloads-head">
                <div>
                  <span className="web-kicker">Downloads</span>
                  <h2 id="downloads-title">Scalmo for Windows</h2>
                  <p>Installer and portable builds for Windows 10 and 11, 64-bit.</p>
                </div>
                <Badge tone="accent" icon="check">Signed in</Badge>
              </div>

              {loading && (
                <div className="download-loading" role="status">
                  <Icon name="refresh" size={16} />
                  Checking the latest build…
                </div>
              )}

              {!loading && releaseError && (
                <div className="download-empty">
                  <span className="download-empty-icon"><Icon name="download" size={22} /></span>
                  <div className="grow">
                    <h3>Release history is offline</h3>
                    <p>{releaseError} You can still open the release page or ask support for the current build.</p>
                  </div>
                  <div className="download-actions">
                    <button className="btn btn-sm" type="button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>
                    <a className="btn btn-sm btn-primary" href={RELEASES_URL} target="_blank" rel="noreferrer">
                      <Icon name="external" size={14} /> Release page
                    </a>
                  </div>
                </div>
              )}

              {!loading && !releaseError && latest && (
                <article className="download-latest">
                  <div className="download-latest-info">
                    <span className="download-kicker">Latest version</span>
                    <div className="download-title-row">
                      <h3>{latest.name}</h3>
                      {!latest.prerelease && <Badge tone="accent">Latest</Badge>}
                      {latest.prerelease && <Badge tone="plain">Preview</Badge>}
                    </div>
                    <p className="download-meta">
                      {formatReleaseDate(latest.publishedAt)}
                      <span className="dot-sep">·</span>
                      Windows 10/11
                      <span className="dot-sep">·</span>
                      64-bit
                    </p>
                    <p>Sign in with this account when the studio opens.</p>
                  </div>
                  <div className="download-actions">
                    {latest.assets.map((asset, index) => (
                      <a
                        key={asset.url}
                        className={index === 0 ? 'btn btn-primary' : 'btn'}
                        href={asset.url}
                        download
                      >
                        <Icon name="download" size={15} />
                        {asset.label}
                        {formatReleaseSize(asset.size) && <span className="download-size">{formatReleaseSize(asset.size)}</span>}
                      </a>
                    ))}
                  </div>
                </article>
              )}

              {!loading && !releaseError && !latest && (
                <div className="download-empty">
                  <span className="download-empty-icon"><Icon name="download" size={22} /></span>
                  <div className="grow">
                    <h3>No public build yet</h3>
                    <p>The first signed Windows build will be listed here as soon as it is published.</p>
                  </div>
                  <div className="download-actions">
                    <a className="btn btn-sm" href={RELEASES_URL} target="_blank" rel="noreferrer">
                      <Icon name="external" size={14} /> Release page
                    </a>
                    <button className="btn btn-sm" type="button" onClick={() => openExternal(WHATSAPP_URL)}>
                      <Icon name="message" size={14} /> Ask support
                    </button>
                  </div>
                </div>
              )}

              <div className="download-history">
                <div className="download-history-head">
                  <h3>Older versions</h3>
                  <span>{older.length ? `${older.length} available` : 'Archive'}</span>
                </div>
                {older.length ? (
                  older.map((release) => (
                    <div className="download-row" key={release.version}>
                      <div className="download-row-info">
                        <strong>{release.version}</strong>
                        <span>{formatReleaseDate(release.publishedAt)}</span>
                      </div>
                      <div className="download-actions">
                        {release.assets.map((asset) => (
                          <a className="btn btn-sm btn-quiet" key={asset.url} href={asset.url} download>
                            <Icon name="download" size={13} />
                            {asset.label}
                          </a>
                        ))}
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="download-history-empty">
                    Older Windows builds will be listed here as new versions ship.
                  </p>
                )}
              </div>
            </section>

            <div className="web-account-grid">
              <section className="web-account-card">
                <div className="web-account-card-head">
                  <h2>Plan</h2>
                  <Badge tone={session.plan === 'pro' ? 'accent' : 'plain'}>{session.planName}</Badge>
                </div>
                <dl className="web-account-list">
                  <div><dt>Status</dt><dd>{session.suspended ? 'Suspended' : 'Active'}</dd></div>
                  <div><dt>Renews</dt><dd>{session.planExpires ? new Date(session.planExpires).toLocaleDateString() : session.plan === 'pro' ? 'No expiry' : 'Free forever'}</dd></div>
                  <div><dt>Licence keys</dt><dd>1 Windows PC per key</dd></div>
                </dl>
                <Button variant="primary" icon="message" onClick={() => openExternal(WHATSAPP_URL)}>
                  Change or renew plan
                </Button>
              </section>

              <section className="web-account-card">
                <div className="web-account-card-head">
                  <h2>Licence activation</h2>
                </div>
                <ol className="web-account-steps">
                  <li>Install Scalmo Studio on the Windows PC.</li>
                  <li>Sign in with this account.</li>
                  <li>Open Plan and paste the licence key.</li>
                  <li>The key binds to that PC on first activation.</li>
                </ol>
                <p className="tiny muted">A key cannot be moved to a second PC. Contact support if the PC is replaced.</p>
              </section>

              <section className="web-account-card">
                <div className="web-account-card-head">
                  <h2>Security</h2>
                </div>
                {passwordOpen ? (
                  <form
                    className="web-password-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void changePassword();
                    }}
                  >
                    <Field label="Current password" htmlFor="account-current">
                      <TextInput
                        id="account-current"
                        type="password"
                        icon="lock"
                        value={currentPassword}
                        onChange={(event) => setCurrentPassword(event.target.value)}
                        autoComplete="current-password"
                        required
                      />
                    </Field>
                    <div className="grid grid-2">
                      <Field label="New password" htmlFor="account-new">
                        <TextInput
                          id="account-new"
                          type="password"
                          icon="lock"
                          value={newPassword}
                          onChange={(event) => setNewPassword(event.target.value)}
                          autoComplete="new-password"
                          required
                        />
                      </Field>
                      <Field label="Confirm password" htmlFor="account-confirm">
                        <TextInput
                          id="account-confirm"
                          type="password"
                          icon="lock"
                          value={confirmPassword}
                          onChange={(event) => setConfirmPassword(event.target.value)}
                          autoComplete="new-password"
                          required
                        />
                      </Field>
                    </div>
                    {passwordError && <span className="web-form-error">{passwordError}</span>}
                    <div className="row wrap" style={{ gap: 8 }}>
                      <Button type="submit" variant="primary" icon="check" loading={passwordBusy}>Save password</Button>
                      <Button variant="quiet" type="button" onClick={() => { setPasswordOpen(false); setPasswordError(null); }}>Cancel</Button>
                    </div>
                  </form>
                ) : (
                  <>
                    <p className="muted">Change your password here. Two-step verification is managed inside the desktop app.</p>
                    <div className="row wrap" style={{ gap: 8 }}>
                      <Button variant="primary" icon="key" onClick={() => setPasswordOpen(true)}>Change password</Button>
                      <Button variant="quiet" icon="arrow-right" onClick={() => { void session.signOut().then(() => navigate('/')); }}>
                        Sign out
                      </Button>
                    </div>
                  </>
                )}
              </section>

              <section className="web-account-card">
                <div className="web-account-card-head">
                  <h2>Support</h2>
                </div>
                <p className="muted">For licences, setup and older builds, message the studio directly.</p>
                <Button variant="quiet" icon="message" onClick={() => openExternal(WHATSAPP_URL)}>
                  Chat on WhatsApp
                </Button>
              </section>
            </div>
          </>
        )}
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
            </div>
            <div className="web-footer-cols">
              <div>
                <span>Account</span>
                <Link to="/">Home</Link>
                <button className="link-button" type="button" onClick={() => { if (signedIn) scrollToDownloads(); else navigate('/auth'); }}>Downloads</button>
                <button className="link-button" type="button" onClick={() => setPasswordOpen(true)}>Password</button>
              </div>
              <div>
                <span>Support</span>
                <button className="link-button" type="button" onClick={() => openExternal(WHATSAPP_URL)}>WhatsApp</button>
                <Link to="/">Storefront</Link>
                <a href="./LICENSE.txt" target="_blank" rel="noreferrer">Licence</a>
              </div>
            </div>
          </div>
          <div className="web-footer-bottom">
            <span>© {new Date().getFullYear()} Scalmo. All rights reserved.</span>
            <span>Windows 10 and 11 · 64-bit</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
