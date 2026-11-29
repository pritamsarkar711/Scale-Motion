import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Icon } from '../components/Icons';
import { Logo } from '../components/Logo';
import { Button, Field, Notice, TextInput } from '../components/ui';
import { useSession, passwordScore } from '../state/session';
import { useSettings } from '../state/settings';
import { toast } from '../state/ui';

type Mode = 'signin' | 'create' | 'forgot';

export default function AuthPage() {
  const navigate = useNavigate();
  const session = useSession();
  const setOnboardingDone = useSettings((s) => s.setOnboardingDone);
  const [mode, setMode] = useState<Mode>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const strength = passwordScore(password);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      if (mode === 'signin') {
        const result = await session.signIn(email, password);
        if (!result.ok) setError(result.message ?? 'Sign in failed.');
        else {
          setOnboardingDone(true);
          navigate('/app', { replace: true });
        }
      } else if (mode === 'create') {
        if (password !== confirm) {
          setError('Passwords do not match.');
          return;
        }
        const result = await session.signUp(email, password, name);
        if (!result.ok) setError(result.message ?? 'Could not create the account.');
        else if (result.needsConfirm) {
          setInfo(result.message ?? 'Confirm your email, then sign in.');
          setMode('signin');
        } else {
          setOnboardingDone(true);
          toast.ok('Account ready');
          navigate('/app', { replace: true });
        }
      } else {
        const result = await session.requestReset(email);
        if (result.ok) setInfo(result.message);
        else setError(result.message);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="onboarding" style={{ background: 'var(--paper)' }}>
      <aside className="onboarding-art" aria-hidden="true">
        <div className="row" style={{ gap: 10 }}>
          <Logo size={28} />
          <span className="col" style={{ gap: 0 }}>
            <span className="rail-brand-name">Scale Motion</span>
            <span className="rail-brand-sub">Studio</span>
          </span>
        </div>

        <div className="col" style={{ gap: 18 }}>
          <h2 style={{ fontSize: 26, maxWidth: '18ch' }}>Scale, clean, render, generate.</h2>
          <div className="col" style={{ gap: 12 }}>
            {[
              { icon: 'scan' as const, title: '16K output', text: 'Built-in resamplers and AI models for images and video.' },
              { icon: 'layers' as const, title: 'Matte precision', text: 'Guided-filter refinement on every background pass.' },
              { icon: 'vector' as const, title: 'Editable vectors', text: 'EPS, SVG and AI artwork you can still edit downstream.' },
            ].map((item) => (
              <div className="row" key={item.title} style={{ gap: 10, alignItems: 'flex-start' }}>
                <span style={{ width: 28, height: 28, border: '1px solid #2b3135', borderRadius: 2, display: 'grid', placeItems: 'center', flex: '0 0 auto' }}>
                  <Icon name={item.icon} size={15} />
                </span>
                <span className="col" style={{ gap: 1 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600, color: '#EDEDEA' }}>{item.title}</span>
                  <span style={{ fontSize: 11.5, color: '#8C9297', lineHeight: 1.45 }}>{item.text}</span>
                </span>
              </div>
            ))}
          </div>
        </div>

        <span style={{ fontSize: 11, color: '#6F7679', letterSpacing: '0.08em' }}>
          {session.mode === 'cloud' ? 'SECURE CLOUD ACCOUNT' : 'LOCAL ACCOUNT · THIS DEVICE'}
        </span>
      </aside>

      <section className="auth-wrap" style={{ background: 'var(--paper)' }}>
        <div className="auth-card">
          <div className="col" style={{ gap: 16 }}>
            <div className="col" style={{ gap: 4 }}>
              <span className="label">{mode === 'signin' ? 'Welcome back' : mode === 'create' ? 'Create account' : 'Reset access'}</span>
              <h1 style={{ fontSize: 23 }}>
                {mode === 'signin' ? 'Sign in to Scale Motion' : mode === 'create' ? 'Start your studio' : 'Forgot password'}
              </h1>
              <span className="small muted" style={{ maxWidth: '38ch' }}>
                {mode === 'signin'
                  ? 'Renders stay on this device. The account carries your licence.'
                  : mode === 'create'
                    ? session.mode === 'cloud'
                      ? 'One account for the Windows studio and Scalmo on the phone.'
                      : 'Offline account stored only on this device.'
                    : 'We email a reset link to that address. If nothing arrives, message the owner on WhatsApp.'}
              </span>
            </div>

            <form className="col" style={{ gap: 12 }} onSubmit={submit}>
              {mode === 'create' && (
                <Field label="Name" htmlFor="name">
                  <TextInput id="name" icon="user" placeholder="Studio or full name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
                </Field>
              )}
              <Field label="Email" htmlFor="email">
                <TextInput
                  id="email"
                  icon="mail"
                  type="email"
                  placeholder="you@studio.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  required
                />
              </Field>
              {mode !== 'forgot' && (
                <Field
                  label="Password"
                  htmlFor="password"
                  hint={
                    mode === 'create' && password
                      ? `Strength: ${strength.label}`
                      : mode === 'create'
                        ? 'At least 8 characters.'
                        : undefined
                  }
                >
                  <div className="input-affix">
                    <Icon name="lock" size={16} />
                    <input
                      id="password"
                      className="input"
                      style={{ paddingRight: 38 }}
                      type={visible ? 'text' : 'password'}
                      placeholder="••••••••"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                      required
                    />
                    <button
                      type="button"
                      className="affix-action btn btn-sm btn-icon btn-quiet"
                      aria-label={visible ? 'Hide password' : 'Show password'}
                      onClick={() => setVisible((v) => !v)}
                    >
                      <Icon name={visible ? 'eye-off' : 'eye'} size={15} />
                    </button>
                  </div>
                </Field>
              )}
              {mode === 'create' && (
                <Field label="Confirm password" htmlFor="confirm">
                  <TextInput
                    id="confirm"
                    icon="lock"
                    type="password"
                    placeholder="Repeat password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    autoComplete="new-password"
                    required
                  />
                </Field>
              )}

              {error && (
                <Notice tone="danger" icon="circle-x">
                  {error}
                </Notice>
              )}
              {info && (
                <Notice tone="ok" icon="check_circle">
                  {info}
                </Notice>
              )}

              <Button type="submit" variant="primary" size="lg" icon={mode === 'forgot' ? 'mail' : 'arrow-right'} loading={busy} block>
                {mode === 'signin' ? 'Sign in' : mode === 'create' ? 'Create account' : 'Send reset link'}
              </Button>

              <div className="row-between" style={{ gap: 8 }}>
                {mode === 'signin' ? (
                  <>
                    <button type="button" className="btn btn-sm btn-quiet" onClick={() => { setMode('create'); setError(null); }}>
                      Create account
                    </button>
                    <button type="button" className="btn btn-sm btn-quiet" onClick={() => { setMode('forgot'); setError(null); }}>
                      Forgot password
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn btn-sm btn-quiet" onClick={() => { setMode('signin'); setError(null); }}>
                    <Icon name="arrow-left" size={14} /> Back to sign in
                  </button>
                )}
              </div>
            </form>

            {session.mode === 'local' && (
              <Notice icon="monitor">
                No backend is configured, so accounts are stored on this device with PBKDF2 hashing. Add Supabase keys to enable cloud
                sign-in, email recovery and plan sync.
              </Notice>
            )}

            <div className="row" style={{ gap: 6, justifyContent: 'center' }}>
              <Link to="/onboarding" className="tiny muted">Replay introduction</Link>
              <span className="tiny" style={{ color: 'var(--line-strong)' }}>·</span>
              <Link to="/onboarding" className="tiny muted">Licence</Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
