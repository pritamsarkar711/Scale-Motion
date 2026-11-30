import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Icon } from '../components/Icons';
import { Logo } from '../components/Logo';
import { Button, Field, Notice, TextInput } from '../components/ui';
import { useSession, passwordScore } from '../state/session';
import { useSettings } from '../state/settings';
import { isDesktop } from '../lib/platform';
import { supabase } from '../lib/supabase';
import { toast } from '../state/ui';

type Mode = 'signin' | 'create' | 'forgot';

export default function AuthPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const session = useSession();
  const requested = (location.state as { from?: string } | null)?.from;
  const web = !isDesktop;
  // The production website is the account and download desk. The studio is a
  // desktop app, except in the local preview where /app is mounted directly.
  const webStudio = web && Boolean(import.meta.env?.DEV);
  const destination =
    requested && (requested.startsWith('/app') || requested === '/account')
      ? requested
      : web && !webStudio
        ? '/account'
        : '/app';
  const setOnboardingDone = useSettings((s) => s.setOnboardingDone);
  const [mode, setMode] = useState<Mode>(() => {
    const requestedMode = new URLSearchParams(location.search).get('mode');
    if (requestedMode === 'reset') return 'forgot';
    if (requestedMode === 'create') return 'create';
    return 'signin';
  });
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [codeBusy, setCodeBusy] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const init = useSession((state) => state.init);

  const strength = passwordScore(password);
  const factorStep = session.status === 'twofactor';

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('confirmed') === '1') {
      setInfo('Email confirmed. Sign in to open your studio.');
      setMode('signin');
      // The confirmation link also carries a PKCE code. Sign-in is the next
      // deliberate step, so do not exchange it into a recovery session.
      return;
    }
    const recoveryCode = params.get('code') ?? new URLSearchParams(location.search).get('code');
    if (!recoveryCode || !supabase) return;
    let active = true;
    setBusy(true);
    void supabase.auth
      .exchangeCodeForSession(recoveryCode)
      .then(async ({ error }) => {
        if (!active) return;
        if (error) {
          setError(error.message);
          return;
        }
        setRecovering(true);
        setInfo('Choose a new password for this account.');
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`);
        await init();
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [init]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      if (recovering) {
        if (password !== confirm) {
          setError('Passwords do not match.');
          return;
        }
        if (!supabase) {
          setError('Password recovery needs the cloud account service.');
          return;
        }
        const { error: updateError } = await supabase.auth.updateUser({ password });
        if (updateError) {
          setError(updateError.message);
          return;
        }
        toast.ok('Password updated');
        setRecovering(false);
        setMode('signin');
        navigate(destination, { replace: true });
      } else if (mode === 'signin') {
        const result = await session.signIn(email, password);
        if (!result.ok) setError(result.message ?? 'Sign in failed.');
        else if (result.twoFactor) {
          setInfo('Enter the six-digit code from Google Authenticator.');
        } else {
          setOnboardingDone(true);
          navigate(destination, { replace: true });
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
          navigate(destination, { replace: true });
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

  const verifyCode = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setCodeBusy(true);
    try {
      const result = await session.completeTwoFactor(code);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setOnboardingDone(true);
      navigate(destination, { replace: true });
    } finally {
      setCodeBusy(false);
    }
  };

  return (
    <div className="onboarding" style={{ background: 'var(--paper)' }}>
      <aside className="onboarding-art" aria-hidden="true">
        <div className="row" style={{ gap: 10 }}>
          <Logo size={28} />
          <span className="col" style={{ gap: 0 }}>
            <span className="rail-brand-name">Scalmo</span>
          </span>
        </div>

        <div className="col" style={{ gap: 18 }}>
          <h2 style={{ fontSize: 26, maxWidth: '18ch' }}>Scale, clean, render, generate.</h2>
          <div className="col" style={{ gap: 12 }}>
            {[
              { icon: 'scan' as const, title: 'Upscale to 16K' },
              { icon: 'mask' as const, title: 'Cut out any subject' },
              { icon: 'trace' as const, title: 'Trace to editable vectors' },
            ].map((item) => (
              <div className="row" key={item.title} style={{ gap: 10 }}>
                <span style={{ width: 28, height: 28, border: '1px solid #2b3135', borderRadius: 2, display: 'grid', placeItems: 'center', flex: '0 0 auto' }}>
                  <Icon name={item.icon} size={15} />
                </span>
                <span style={{ fontSize: 12.5, fontWeight: 500, color: '#EDEDEA' }}>{item.title}</span>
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
              <h1 style={{ fontSize: 23 }}>
                {factorStep
                  ? 'Two-step verification'
                  : recovering
                    ? 'Set a new password'
                    : mode === 'signin'
                      ? 'Sign in'
                      : mode === 'create'
                        ? 'Create account'
                        : 'Reset password'}
              </h1>
            </div>

            {factorStep ? (
              <form className="col" style={{ gap: 12 }} onSubmit={verifyCode}>
                <Field label="Authenticator code" htmlFor="code">
                  <TextInput
                    id="code"
                    icon="lock"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="000000"
                    value={code}
                    onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                    autoFocus
                    required
                  />
                </Field>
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
                <Button type="submit" variant="primary" size="lg" icon="check" loading={codeBusy} disabled={code.length !== 6} block>
                  Verify
                </Button>
                <button
                  type="button"
                  className="btn btn-sm btn-quiet"
                  onClick={() => {
                    setError(null);
                    setInfo(null);
                    setCode('');
                    void session.signOut();
                  }}
                >
                  Use another account
                </button>
              </form>
            ) : (
            <form className="col" style={{ gap: 12 }} onSubmit={submit}>
              {mode === 'create' && (
                <Field label="Name" htmlFor="name">
                  <TextInput id="name" icon="user" placeholder="Full name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
                </Field>
              )}
              {!recovering && (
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
              )}
              {(mode !== 'forgot' || recovering) && (
                <Field
                  label="Password"
                  htmlFor="password"
                  hint={mode === 'create' && password ? `Strength: ${strength.label}` : undefined}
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
                      autoComplete={recovering ? 'new-password' : mode === 'signin' ? 'current-password' : 'new-password'}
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
              {(mode === 'create' || recovering) && (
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
              {mode === 'forgot' && !recovering && (
                <Notice icon="message">
                  If the email does not arrive, message the studio on WhatsApp and we will reset the account manually.
                </Notice>
              )}

              <Button type="submit" variant="primary" size="lg" icon={recovering || mode === 'signin' ? 'arrow-right' : 'mail'} loading={busy} block>
                {recovering ? 'Save password' : mode === 'signin' ? 'Sign in' : mode === 'create' ? 'Create account' : 'Send reset link'}
              </Button>

              {!recovering && (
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
              )}
            </form>
            )}

            {session.mode === 'local' && (
              <Notice icon="monitor">Local account</Notice>
            )}

            {isDesktop ? (
              <Link to="/onboarding" className="tiny muted" style={{ textAlign: 'center' }}>
                Replay introduction
              </Link>
            ) : (
              <Link to="/" className="tiny muted" style={{ textAlign: 'center' }}>
                Back to the website
              </Link>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
