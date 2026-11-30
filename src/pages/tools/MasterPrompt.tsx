import { useMemo, useState } from 'react';
import { Badge, Button, Card, CardHead, CopyButton, Field, PageHead, Select, Switch, TextArea, TextInput } from '../../components/ui';
import { EVENTS, EVENT_CATEGORIES, MONTHS, type EventEntry } from '../../data/events';
import { toast } from '../../state/ui';

const STYLES = [
  'Editorial paper-cut',
  'Flat geometric',
  'Luxury line art',
  'Retro screen print',
  'Layered 3D paper',
  'Botanical ink',
  'Swiss poster',
];

const COMPOSITIONS = [
  'Centred emblem',
  'Off-centre editorial',
  'Diagonal rhythm',
  'Layered depth',
  'Grid poster',
  'Radial burst',
];

const FORMATS = [
  { id: 'poster', label: 'Vertical poster' },
  { id: 'square', label: 'Square post' },
  { id: 'story', label: 'Story' },
  { id: 'banner', label: 'Wide banner' },
  { id: 'print', label: 'A4 print' },
];

const ASPECTS = ['1:1', '4:5', '9:16', '16:9', '3:2', '2:3'];

const NEGATIVES = 'no stock-photo collage, no muddy midtones, no tiny unreadable details, no generic corporate gradients, no copyrighted characters, no watermark, no mockup frame';

function buildPrompt(
  event: EventEntry,
  options: { subject: string; useCase: string; style: string; composition: string; format: string; aspect: string; copySpace: boolean; typography: boolean; palette: string[] },
): string {
  const motifs = event.motifs.join(', ');
  const keywords = event.keywords.join(', ');
  return [
    `Create a ${options.useCase || 'campaign key visual'} for ${event.name}.`,
    `Subject: ${options.subject || event.name} built from ${motifs}.`,
    `Art direction: ${options.style.toLowerCase()}, ${event.mood}, original vector-first composition with crisp edges and confident negative space.`,
    `Composition: ${options.composition.toLowerCase()}, ${options.aspect} ${options.format.toLowerCase()}, readable at thumbnail size and detailed at full size.`,
    `Palette: ${options.palette.join(', ')} with one dominant field, one accent and warm off-white breathing room.`,
    `Depth: three deliberate layers — grounded background wash, mid-ground motifs, sharp foreground detail — plus a restrained grain or halftone texture.`,
    options.typography ? `Typography: reserve a clear ${options.copySpace ? 'lower-third' : 'upper'} area for a short headline and one supporting line; keep lettering editable.` : 'No lettering: pure artwork with clear areas reserved for typography later.',
    options.copySpace ? 'Leave generous copy space for a headline, subhead and small print.' : 'Keep the composition full-bleed without reserved text blocks.',
    `Deliver: ${options.format.toLowerCase()} in ${options.aspect}, vector-ready on a transparent or single flat background, editable paths, no raster effects.`,
    `Keywords: ${event.name}, ${keywords}, ${options.style}, ${event.category.toLowerCase()} campaign.`,
    `Avoid: ${NEGATIVES}.`,
  ].join('\n\n');
}

function shortPrompt(event: EventEntry, style: string, aspect: string): string {
  return `${event.name} ${event.motifs[0]} key visual, ${event.mood}, ${style.toLowerCase()}, layered geometric composition, palette ${event.palette.slice(0, 4).join(' ')}, ${aspect}, vector-first, clean negative space, no text.`;
}

export default function MasterPromptPage() {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<(typeof EVENT_CATEGORIES)[number]>('All');
  const [month, setMonth] = useState('0');
  const [selectedId, setSelectedId] = useState('diwali');
  const [subject, setSubject] = useState('');
  const [useCase, setUseCase] = useState('premium campaign key visual');
  const [style, setStyle] = useState(STYLES[0]);
  const [composition, setComposition] = useState(COMPOSITIONS[0]);
  const [format, setFormat] = useState('poster');
  const [aspect, setAspect] = useState('4:5');
  const [copySpace, setCopySpace] = useState(true);
  const [typography, setTypography] = useState(true);
  const [variation, setVariation] = useState(0);

  const currentMonth = new Date().getMonth() + 1;
  const selected = EVENTS.find((entry) => entry.id === selectedId) ?? EVENTS[0];

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return EVENTS.filter((entry) => {
      if (category !== 'All' && entry.category !== category) return false;
      if (month !== '0' && !entry.months.includes(Number(month))) return false;
      if (!term) return true;
      return [entry.name, entry.category, entry.mood, ...entry.motifs, ...entry.keywords].join(' ').toLowerCase().includes(term);
    });
  }, [query, category, month]);

  const soon = useMemo(() => {
    const order = [...EVENTS].sort((a, b) => {
      const distance = (entry: EventEntry) => Math.min(...entry.months.map((value) => (value - currentMonth + 12) % 12));
      return distance(a) - distance(b);
    });
    return order.slice(0, 4);
  }, [currentMonth]);

  const palette = useMemo(() => {
    if (!variation) return selected.palette;
    const shifted = [...selected.palette];
    for (let index = 0; index < variation; index++) shifted.push(shifted.shift() as string);
    return shifted;
  }, [selected, variation]);

  const options = {
    subject,
    useCase,
    style,
    composition,
    format: FORMATS.find((entry) => entry.id === format)?.label ?? 'Vertical poster',
    aspect,
    copySpace,
    typography,
    palette,
  };
  const master = useMemo(() => buildPrompt(selected, options), [selected, subject, useCase, style, composition, format, aspect, copySpace, typography, palette]);
  const short = useMemo(() => shortPrompt(selected, style, aspect), [selected, style, aspect]);

  const variants = useMemo(
    () =>
      [1, 2, 3].map((step) => {
        const rotated = [...selected.palette.slice(step), ...selected.palette.slice(0, step)];
        const compositionOption = COMPOSITIONS[(COMPOSITIONS.indexOf(composition) + step) % COMPOSITIONS.length];
        return {
          label: `Variation ${step}`,
          text: buildPrompt(selected, { ...options, composition: compositionOption, palette: rotated }),
        };
      }),
    [selected, options, composition],
  );

  return (
    <div className="fade-in">
      <PageHead
        icon="message"
        title="Master Prompt Generator"
        badge={<Badge tone="plain">{EVENTS.length} events</Badge>}
        actions={<CopyButton text={master} label="Copy master" />}
      />
      <div className="split">
        <div className="stack">
          <Card flush>
            <CardHead title="Event catalogue" icon="calendar" actions={<span className="tiny muted">{filtered.length} shown</span>} />
            <div className="card-body col" style={{ gap: 10 }}>
              <TextInput value={query} placeholder="Search events, motifs or moods" aria-label="Search events" onChange={(event) => setQuery(event.target.value)} />
              <div className="row wrap" style={{ gap: 6 }}>
                {EVENT_CATEGORIES.map((entry) => (
                  <button key={entry} type="button" className={`chip${category === entry ? ' is-on' : ''}`} onClick={() => setCategory(entry)}>
                    {entry}
                  </button>
                ))}
              </div>
              <Field label="Month">
                <Select value={month} onChange={setMonth} options={[{ value: '0', label: 'All year' }, ...MONTHS.map((label, index) => ({ value: String(index + 1), label }))]} />
              </Field>
              {!query && category === 'All' && month === '0' && (
                <div className="studio-quick">
                  <span className="tiny muted">Coming up</span>
                  <div className="row wrap" style={{ gap: 6 }}>
                    {soon.map((entry) => (
                      <button key={entry.id} type="button" className="chip" onClick={() => setSelectedId(entry.id)}>
                        {entry.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="event-list">
                {filtered.map((entry) => (
                  <button key={entry.id} type="button" className={`event-row${entry.id === selected.id ? ' is-on' : ''}`} onClick={() => setSelectedId(entry.id)}>
                    <span className="event-swatch" style={{ background: entry.palette[1] }} />
                    <span className="event-copy">
                      <span className="small strong">{entry.name}</span>
                      <span className="tiny muted">{entry.months.map((value) => MONTHS[value - 1]).join(' · ')}</span>
                    </span>
                    <span className="tiny muted">{entry.category}</span>
                  </button>
                ))}
                {!filtered.length && <span className="small muted">No events match that search.</span>}
              </div>
            </div>
          </Card>
        </div>

        <div className="stack">
          <Card flush>
            <CardHead title="Brief" icon="sliders" actions={<Badge tone="accent">{selected.name}</Badge>} />
            <div className="card-body col" style={{ gap: 12 }}>
              <Field label="Use case">
                <TextInput value={useCase} onChange={(event) => setUseCase(event.target.value)} />
              </Field>
              <Field label="Subject" hint="Optional. Leave blank to use the event motifs.">
                <TextInput value={subject} placeholder={selected.motifs.slice(0, 3).join(' + ')} onChange={(event) => setSubject(event.target.value)} />
              </Field>
              <div className="grid grid-2">
                <Field label="Style">
                  <Select value={style} onChange={setStyle} options={STYLES.map((entry) => ({ value: entry, label: entry }))} />
                </Field>
                <Field label="Composition">
                  <Select value={composition} onChange={setComposition} options={COMPOSITIONS.map((entry) => ({ value: entry, label: entry }))} />
                </Field>
                <Field label="Format">
                  <Select value={format} onChange={setFormat} options={FORMATS.map((entry) => ({ value: entry.id, label: entry.label }))} />
                </Field>
                <Field label="Aspect">
                  <Select value={aspect} onChange={setAspect} options={ASPECTS.map((entry) => ({ value: entry, label: entry }))} />
                </Field>
              </div>
              <Switch checked={copySpace} onChange={setCopySpace} label="Reserve copy space" />
              <Switch checked={typography} onChange={setTypography} label="Describe typography area" />
              <div className="row wrap" style={{ gap: 5 }}>
                {selected.palette.map((colour) => (
                  <span key={colour} className="trace-swatch" style={{ background: colour }} title={colour} />
                ))}
              </div>
              <div className="row-between">
                <span className="tiny muted">Palette</span>
                <Button size="sm" variant="quiet" icon="shuffle" onClick={() => setVariation((value) => (value + 1) % selected.palette.length)}>Rotate</Button>
              </div>
            </div>
          </Card>

          <Card flush>
            <CardHead title="Master prompt" icon="message" actions={<CopyButton text={master} />} />
            <div className="card-body col" style={{ gap: 10 }}>
              <TextArea readOnly value={master} style={{ minHeight: 280 }} aria-label="Master prompt" />
              <div className="row-between">
                <span className="tiny muted">{master.length} characters</span>
                <Button size="sm" variant="quiet" icon="copy" onClick={() => { void navigator.clipboard.writeText(short).then(() => toast.ok('Short prompt copied')).catch(() => toast.error('The clipboard is not available here.')); }}>Copy short</Button>
              </div>
              <div className="prompt-short">{short}</div>
            </div>
          </Card>

          <Card flush>
            <CardHead title="Variations" icon="layers" />
            <div className="card-body col" style={{ gap: 10 }}>
              {variants.map((entry) => (
                <div key={entry.label} className="prompt-variant">
                  <div className="row-between">
                    <span className="small strong">{entry.label}</span>
                    <CopyButton text={entry.text} />
                  </div>
                  <p className="small muted prompt-clamp">{entry.text}</p>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
