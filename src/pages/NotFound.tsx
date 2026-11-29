import { Link } from 'react-router-dom';
import { Icon } from '../components/Icons';
import { Logo } from '../components/Logo';

export default function NotFoundPage() {
  return (
    <div style={{ minHeight: '100%', display: 'grid', placeItems: 'center', padding: 24, background: 'var(--paper)' }}>
      <div className="col" style={{ alignItems: 'center', gap: 12, textAlign: 'center' }}>
        <Logo size={34} tone="dark" />
        <h1 style={{ fontSize: 26 }}>Page not found.</h1>
        <p className="small muted">The link may be old.</p>
        <Link to="/app" className="btn btn-primary">
          <Icon name="arrow-left" size={16} /> Overview
        </Link>
      </div>
    </div>
  );
}
