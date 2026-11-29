import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon, type IconName } from '../components/Icons';
import { Logo } from '../components/Logo';
import { Button } from '../components/ui';
import { useSettings } from '../state/settings';
import { useSession } from '../state/session';

interface Slide {
  kicker: string;
  title: string;
  body: string;
  icon: IconName;
  points: { icon: IconName; label: string }[];
}

const SLIDES: Slide[] = [
  {
    kicker: '01 · Enhance',
    title: 'Push any frame to 16K.',
    body: 'Four built-in resamplers and downloadable AI models for images and video. Install only what you need.',
    icon: 'scan',
    points: [
      { icon: 'image', label: 'JPG, PNG and WebP' },
      { icon: 'cpu', label: 'ONNX and Vulkan GPU models' },
      { icon: 'mask', label: 'Clean matte edges' },
    ],
  },
  {
    kicker: '02 · Render',
    title: 'HTML in, print-ready out.',
    body: 'Paste markup or drop a file. Scale Motion detects the aspect ratio and renders PNG, JPG, EPS or MP4 at production size.',
    icon: 'code',
    points: [
      { icon: 'frame', label: 'Automatic aspect detection' },
      { icon: 'vector', label: 'Editable PostScript output' },
      { icon: 'film', label: 'Frame-accurate MP4 capture' },
    ],
  },
  {
    kicker: '03 · Generate',
    title: 'Original motion and vectors.',
    body: 'Seeded motion clips, abstract backgrounds and editable EPS, SVG and AI artwork — every click is a new design.',
    icon: 'pen',
    points: [
      { icon: 'motion', label: '5–60 second loop-ready clips' },
      { icon: 'tag', label: 'SEO metadata with your own keys' },
      { icon: 'diamond', label: 'Pro vector generators' },
    ],
  },
];

export default function OnboardingPage() {
  const [index, setIndex] = useState(0);
  const navigate = useNavigate();
  const setOnboardingDone = useSettings((s) => s.setOnboardingDone);
  const status = useSession((s) => s.status);
  const slide = SLIDES[index];

  const finish = () => {
    setOnboardingDone(true);
    navigate(status === 'authenticated' ? '/app' : '/auth', { replace: true });
  };

  return (
    <div className="onboarding">
      <aside className="onboarding-art" aria-hidden="true">
        <div className="row" style={{ gap: 10 }}>
          <Logo size={28} />
          <span className="col" style={{ gap: 0 }}>
            <span className="rail-brand-name">Scale Motion</span>
            <span className="rail-brand-sub">Studio</span>
          </span>
        </div>

        <div style={{ position: 'relative', margin: '22px 0' }}>
          <svg viewBox="0 0 420 320" width="100%" style={{ maxWidth: 440, opacity: 0.9 }}>
            <g stroke="rgba(236,236,234,0.14)" strokeWidth="1" fill="none">
              {Array.from({ length: 9 }).map((_, i) => (
                <line key={`v${i}`} x1={i * 52.5} y1={0} x2={i * 52.5} y2={320} />
              ))}
              {Array.from({ length: 7 }).map((_, i) => (
                <line key={`h${i}`} x1={0} y1={i * 53.3} x2={420} y2={i * 53.3} />
              ))}
            </g>
            <rect x="52" y="106" width="158" height="158" fill="none" stroke="#7FB8A5" strokeWidth="1.5" />
            <rect x="210" y="160" width="158" height="158" fill="#1D2225" stroke="rgba(236,236,234,0.28)" strokeWidth="1" />
            <circle cx="289" cy="239" r="34" fill="#0E1113" stroke="#7FB8A5" strokeWidth="1.5" />
            <path d="M52 264 L210 106" stroke="rgba(236,236,234,0.5)" strokeWidth="1" strokeDasharray="3 4" />
            <circle cx="52" cy="106" r="3.5" fill="#7FB8A5" />
            <circle cx="368" cy="318" r="3.5" fill="#7FB8A5" />
          </svg>
        </div>

        <div className="col" style={{ gap: 10 }}>
          <h2 style={{ fontSize: 24 }}>One studio for scale, motion and vector output.</h2>
          <p style={{ marginTop: 2 }}>Built for stock contributors, studios and production teams.</p>
        </div>
      </aside>

      <section className="onboarding-panel">
        <div className="onboarding-step" key={index}>
          <div className="row-between">
            <span className="label">{slide.kicker}</span>
            <button type="button" className="btn btn-sm btn-quiet" onClick={finish}>
              Skip
            </button>
          </div>
          <div className="page-icon" style={{ width: 48, height: 48 }}>
            <Icon name={slide.icon} size={23} />
          </div>
          <h1 style={{ fontSize: 30, lineHeight: 1.15, maxWidth: '16ch' }}>{slide.title}</h1>
          <p className="muted" style={{ fontSize: 14, maxWidth: '42ch' }}>{slide.body}</p>

          <div className="col" style={{ gap: 8, marginTop: 6 }}>
            {slide.points.map((point) => (
              <div className="row" key={point.label} style={{ gap: 9 }}>
                <span
                  style={{
                    width: 24,
                    height: 24,
                    border: '1px solid var(--line)',
                    borderRadius: 2,
                    display: 'grid',
                    placeItems: 'center',
                    color: 'var(--muted)',
                    flex: '0 0 auto',
                  }}
                >
                  <Icon name={point.icon} size={14} />
                </span>
                <span className="small">{point.label}</span>
              </div>
            ))}
          </div>

          <div className="row" style={{ gap: 10, marginTop: 14 }}>
            {index > 0 && (
              <Button icon="arrow-left" onClick={() => setIndex((i) => Math.max(0, i - 1))}>
                Back
              </Button>
            )}
            <Button
              variant="primary"
              iconRight={index === SLIDES.length - 1 ? 'check' : 'arrow-right'}
              onClick={() => (index === SLIDES.length - 1 ? finish() : setIndex(index + 1))}
            >
              {index === SLIDES.length - 1 ? 'Get started' : 'Next'}
            </Button>
            <div className="spacer" />
            <div className="dots" aria-label={`Step ${index + 1} of ${SLIDES.length}`}>
              {SLIDES.map((_, i) => (
                <span key={i} className={i === index ? 'on' : undefined} />
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
