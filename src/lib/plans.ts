import type { ScalmoPlanCode } from './scalmo';

/**
 * Plans a customer can buy or use. Lifetime (`LF`) intentionally stays out of
 * this list: it is an admin-only entitlement because inference has a real cost.
 */
export type PublicPlanCode = Extract<ScalmoPlanCode, 'FR' | 'ST' | 'PR'>;

export const PUBLIC_PLAN_CODES: PublicPlanCode[] = ['FR', 'ST', 'PR'];

export interface PlanCard {
  code: PublicPlanCode;
  name: string;
  price: string;
  cadence: string;
  tagline: string;
  features: string[];
  missing?: string[];
  best?: boolean;
}

export const PLAN_CARDS: PlanCard[] = [
  {
    code: 'FR',
    name: 'Free',
    price: '৳0',
    cadence: 'forever',
    tagline: 'For first projects',
    features: [
      'Core studio tools',
      'Image to Vector included',
      '5 runs per generator daily',
      '2K video · 2K stills',
      '5 metadata runs/day with your own API key',
    ],
    missing: ['Scalemo Pro metadata', 'EPS, SVG and AI generators', '4K and 8K output'],
  },
  {
    code: 'ST',
    name: 'Starter',
    price: '৳99',
    cadence: 'per month',
    tagline: 'For regular production',
    features: [
      'Every room and model',
      'Unlimited studio runs',
      '4K video · 8K stills',
      '500 Scalemo metadata runs / month',
      'Licence and downloads desk',
    ],
    missing: ['8K video · 16K stills', 'Priority support'],
  },
  {
    code: 'PR',
    name: 'Pro',
    price: '৳249',
    cadence: 'per month',
    tagline: 'For full production',
    features: [
      'Everything in Starter',
      '8K video · 16K stills',
      '1,500 Scalemo metadata runs / month',
      'Priority support',
      'Free studio updates',
    ],
    best: true,
  },
];

export type PlanValue = boolean | string;

export interface PlanMatrixRow {
  label: string;
  values: Record<PublicPlanCode, PlanValue>;
}

export interface PlanMatrixGroup {
  title: string;
  note?: string;
  rows: PlanMatrixRow[];
}

const every = (value: PlanValue): Record<PublicPlanCode, PlanValue> => ({ FR: value, ST: value, PR: value });

/**
 * The full storefront comparison. Boolean cells are rendered as a tick or a
 * cross; text cells add the exact allowance. Keep this list exhaustive: the
 * pricing table is the contract.
 */
export const PLAN_MATRIX: PlanMatrixGroup[] = [
  {
    title: 'Studio tools',
    rows: [
      { label: 'Image Upscaler', values: every(true) },
      { label: 'Video Upscaler', values: every(true) },
      { label: 'Image and video background remover', values: every(true) },
      { label: 'Image to Vector', values: every(true) },
      { label: 'Vector Studio', values: every(true) },
      { label: 'Master Prompt Generator', values: every(true) },
      { label: 'Batch render (up to 500 files)', values: { FR: false, ST: false, PR: true } },
      { label: 'HTML to PNG and JPG', values: { FR: '5/day', ST: true, PR: true } },
      { label: 'HTML to MP4', values: { FR: '5/day', ST: true, PR: true } },
      { label: 'HTML to EPS and SVG', values: { FR: '5/day', ST: true, PR: true } },
      { label: 'Motion Generator', values: { FR: '5/day', ST: true, PR: true } },
      { label: 'Photo to Video', values: { FR: '5/day', ST: true, PR: true } },
      { label: 'Backgrounds', values: { FR: '5/day', ST: true, PR: true } },
      { label: 'Standalone EPS and SVG generators', values: { FR: false, ST: true, PR: true } },
      { label: 'Adobe Stock Tracker', values: { FR: '5/day', ST: true, PR: true } },
      { label: 'Image Converter', values: every(true) },
    ],
  },
  {
    title: 'Models and output',
    rows: [
      { label: 'Daily generation cap', values: { FR: '5 per tool', ST: 'Unlimited', PR: 'Unlimited' } },
      { label: 'Maximum still image', values: { FR: '2K', ST: '8K', PR: '16K' } },
      { label: 'Maximum video', values: { FR: '2K', ST: '4K', PR: '8K' } },
      { label: 'Premium ONNX models', values: { FR: false, ST: true, PR: true } },
      { label: 'GPU model packs', values: every(true) },
      { label: 'Local processing', values: every(true) },
    ],
  },
  {
    title: 'Metadata',
    note: 'Free metadata uses your own key; Scalemo models are server managed for paid plans.',
    rows: [
      { label: 'Scalemo metadata models', values: { FR: false, ST: '500/month', PR: '1,500/month' } },
      { label: 'Metadata generations with your own key', values: { FR: '5/day', ST: 'Unlimited', PR: 'Unlimited' } },
      { label: 'No API key required for Scalemo models', values: { FR: false, ST: true, PR: true } },
      { label: 'Titles and descriptions', values: every(true) },
      { label: 'Keywords and category suggestions', values: every(true) },
      { label: 'Image colour and orientation cues', values: every(true) },
      { label: 'Creator notes and brand direction', values: every(true) },
      { label: 'Eight marketplace presets', values: every(true) },
      { label: 'Character limits for each marketplace', values: every(true) },
      { label: 'CSV, JSON and TXT export', values: every(true) },
      { label: 'Bring your own API key', values: every(true) },
      { label: 'Batch metadata for folders', values: every(false) },
      { label: 'Semantic scene recognition', values: every(false) },
      { label: 'Multiple output languages', values: every(false) },
      { label: 'Direct upload to stock sites', values: every(false) },
      { label: 'Acceptance or sales guarantee', values: every(false) },
      { label: 'Video metadata', values: every(false) },
      { label: 'Human review of every result', values: every(false) },
    ],
  },
  {
    title: 'Account and support',
    rows: [
      { label: 'Licence key and download desk', values: { FR: false, ST: true, PR: true } },
      { label: 'Free studio updates', values: every(true) },
      { label: 'Priority support', values: { FR: false, ST: false, PR: true } },
    ],
  },
];


export interface PlanDetailLine {
  label: string;
  value?: string;
  group: string;
}

export interface PlanDetail {
  included: PlanDetailLine[];
  excluded: PlanDetailLine[];
}

/** Per plan detail used by the plan cards. No comparison table is rendered. */
export function planDetail(code: PublicPlanCode): PlanDetail {
  const included: PlanDetailLine[] = [];
  const excluded: PlanDetailLine[] = [];
  for (const group of PLAN_MATRIX) {
    for (const row of group.rows) {
      const value = row.values[code];
      if (value === false) excluded.push({ label: row.label, group: group.title });
      else included.push({ label: row.label, value: value === true ? undefined : value, group: group.title });
    }
  }
  return { included, excluded };
}
