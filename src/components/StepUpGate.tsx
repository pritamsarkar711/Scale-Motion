import { useState } from 'react';
import { Button, Notice, TextInput } from './ui';
import { Icon } from './Icons';
import { useSession } from '../state/session';
import { toast } from '../state/ui';

/**
 * The Scalmo 2FA step-up. When an account has an authenticator attached, the
 * licence desk returns no plan until a code has been checked for this session.
 * The gate cannot be dismissed: closing it would only leave a free studio with
 * no explanation.
 */
export function StepUpGate() {
  const needsCode = useSession((s) => s.needsCode);
  const email = useSession((s) => s.user?.email);
  const verify = useSession((s) => s.verifyStepUp);
  const signOut = useSession((s) => s.signOut);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!needsCode) return null;

  async function submit() {
    setBusy(true);
    setError(null);
    const result = await verify(code);
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setCode('');
    toast.ok('Two-factor verified');
  }

  return (
    <div className="overlay" role="presentation">
      <div className="modal" role="dialog" aria-modal="true" aria-label="Two-factor code" style={{ maxWidth: 420 }}>
        <div className="modal-head">
          <div className="row" style={{ gap: 10 }}>
            <span
              style={{
                width: 30,
                height: 30,
                border: '1px solid var(--line-strong)',
                borderRadius: 3,
                display: 'grid',
                placeItems: 'center',
              }}
            >
              <Icon name="key" size={16} />
            </span>
            <div className="col" style={{ gap: 2 }}>
              <span className="strong">Two-factor code</span>
              <span className="tiny muted truncate">{email}</span>
            </div>
          </div>
        </div>
        <div className="modal-body">
          <div className="col" style={{ gap: 14 }}>
            <p className="small muted" style={{ margin: 0 }}>
              This account is protected by an authenticator. Enter the current six-digit code to unlock the studio on this PC.
            </p>
            <TextInput
              icon="key"
              inputMode="numeric"
              autoFocus
              maxLength={6}
              placeholder="000000"
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && code.length === 6) void submit();
              }}
              style={{ fontFamily: 'var(--mono)', letterSpacing: '0.4em', fontSize: 18 }}
            />
            {error && (
              <Notice tone="danger" icon="x">
                {error}
              </Notice>
            )}
            <span className="tiny muted">
              Codes rotate every 30 seconds. If you lost the authenticator, message +880 1887-799071 on WhatsApp so the owner can clear it
              from the admin desk.
            </span>
          </div>
        </div>
        <div className="modal-foot">
          <Button variant="quiet" icon="logout" onClick={() => void signOut()}>
            Sign out
          </Button>
          <Button variant="primary" icon="check" loading={busy} disabled={code.length !== 6} onClick={() => void submit()}>
            Verify
          </Button>
        </div>
      </div>
    </div>
  );
}
