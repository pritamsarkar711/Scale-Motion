import { Link } from 'react-router-dom';
import { Icon } from '../components/Icons';
import { Logo } from '../components/Logo';

export default function NotFoundPage() {
  return (
    <div style={{ minHeight: '100%', display: 'grid', placeItems: 'center', padding: 24, background: 'var(--paper)' }}>
      <div className="col" style={{ alignItems: 'center', gap: 12, textAlign: 'center' }}>
        <Logo size={34} tone="dark" />
        <h1 style={{ fontSize: 26 }}>That page is not part of the studio.</h1>
        <p className="small muted" style={{ maxWidth: '40ch' }}>
          The link may be old, or the tool was moved. Everything lives in the sidebar.
        </p>
        <Link to="/app" className="btn btn-primary">
          <Icon name="arrow-left" size={16} /> Back to overview
        </Link>
      </div>
    </div>
  );
}
