import { Link, useNavigate } from 'react-router-dom';
import { Logo } from '../components/Logo';
import { Icon } from '../components/Icons';
import { Badge, Button } from '../components/ui';
import { DOWNLOAD_URL, WHATSAPP_URL } from '../lib/links';
import { openExternal } from '../lib/platform';
import { useSession } from '../state/session';

export default function WebAccountPage() {
  const navigate = useNavigate();
  const session = useSession();
  const signedIn = session.status === 'authenticated';
  const name = session.user?.name || session.user?.email || 'Studio account';

  return (
    <div className="web-account-page">
      <header className="web-nav">
        <Link className="web-brand" to="/" aria-label="Scalmo home">
          <Logo size={27} tone="dark" />
          <span>Scalmo</span>
        </Link>
        <div className="web-nav-actions">
          <Link className="btn btn-sm btn-quiet" to="/">Home</Link>
          <button className="btn btn-sm btn-primary" type="button" onClick={() => openExternal(DOWNLOAD_URL)}>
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
              <p className="tiny muted">Plan changes are handled over WhatsApp so a key can be reissued without a duplicate charge.</p>
            </section>

            <section className="web-account-card">
              <div className="web-account-card-head">
                <h2>Desktop app</h2>
              </div>
              <p className="muted">Install the Windows build, then sign in with this account. The studio runs locally and keeps render files on your PC.</p>
              <Button variant="primary" icon="download" onClick={() => openExternal(DOWNLOAD_URL)}>
                Download for Windows
              </Button>
              <p className="tiny muted">Windows 10 and 11. Updates are published on GitHub.</p>
            </section>

            <section className="web-account-card">
              <div className="web-account-card-head">
                <h2>Licence activation</h2>
              </div>
              <ol className="web-account-steps">
                <li>Open Scalmo Studio on the Windows PC.</li>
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
              <p className="muted">Reset your password from the sign-in page. Two-step verification is managed inside the desktop app.</p>
              <div className="row wrap" style={{ gap: 8 }}>
                <Link className="btn" to="/auth?mode=reset">Reset password</Link>
                <Button variant="quiet" icon="arrow-right" onClick={() => { void session.signOut().then(() => navigate('/')); }}>
                  Sign out
                </Button>
              </div>
            </section>
          </div>
        )}
      </main>

      <footer className="web-footer">
        <div className="web-footer-brand">
          <Logo size={23} tone="dark" />
          <span>Scalmo</span>
        </div>
        <div className="web-footer-links">
          <Link to="/">Home</Link>
          <a href={`${DOWNLOAD_URL}`}>Download</a>
          <button className="link-button" type="button" onClick={() => openExternal(WHATSAPP_URL)}>Contact</button>
        </div>
      </footer>
    </div>
  );
}
