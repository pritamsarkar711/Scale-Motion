import type { ScalmoPlanCode } from './scalmo';

export interface PlanCard {
  code: ScalmoPlanCode;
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
    tagline: 'Try the studio',
    features: [
      'All local Enhance tools',
      '5 runs per generator each day',
      '2K video and 2K images',
      'Metadata with your own API key',
      'Adobe Stock research, 5 searches per day',
      'Image to Vector',
    ],
    missing: ['EPS, SVG and AI generators', 'Built-in metadata model', '4K video and larger images'],
  },
  {
    code: 'ST',
    name: 'Starter',
    price: '৳99',
    cadence: 'per month',
    tagline: 'For regular work',
    features: [
      'Every tool unlocked',
      'No daily limits',
      '4K video and 8K images',
      'Built-in metadata model',
      'One Windows PC',
    ],
    missing: ['8K video', '16K images'],
  },
  {
    code: 'PR',
    name: 'Pro',
    price: '৳249',
    cadence: 'per month',
    tagline: 'For full production',
    features: [
      'Everything in Starter',
      '8K video and 16K images',
      'Every premium model',
      'Priority support',
      'One Windows PC',
    ],
    best: true,
  },
  {
    code: 'LF',
    name: 'Lifetime',
    price: '৳999',
    cadence: 'once',
    tagline: 'Pay once',
    features: [
      'Everything in Pro',
      'No renewal',
      'All future updates',
      'One Windows PC',
    ],
  },
];
