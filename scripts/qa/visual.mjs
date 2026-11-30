import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const base = process.env.BASE_URL || 'http://127.0.0.1:5173';
const out = process.env.SHOT_DIR || 'visual-shots';
await mkdir(out, { recursive: true });

const stockRows = Array.from({ length: 8 }, (_, index) => ({
  id: `sample-${index + 1}`,
  title: [
    'Abstract green paper texture with soft shadows',
    'Minimal ceramic vase on a warm beige background',
    'Aerial view of a winding road through pine forest',
    'Fresh citrus slices arranged in a clean grid',
    'Modern glass office lobby with morning light',
    'Hand drawn botanical leaves in muted earth tones',
    'Calm ocean waves at sunrise, soft horizon',
    'Studio portrait of a smiling craftsperson',
  ][index],
  mediaType: index === 5 ? 'vector' : index === 7 ? 'video' : 'image',
  category: ['Graphic Resources', 'Lifestyle', 'Landscapes', 'Food', 'Architecture', 'Graphic Resources', 'Landscapes', 'People'][index],
  downloads: [48200, 31800, 27600, 22100, 18700, 15300, 12400, 9800][index],
  views: [420000, 311000, 290000, 210000, 198000, 160000, 140000, 121000][index],
  width: 4096,
  height: index % 3 === 0 ? 2731 : index % 3 === 1 ? 4096 : 3072,
  creator: ['Mira Studio', 'Northline', 'Aeris', 'Table Talk', 'Form & Light', 'Ink Garden', 'Blue Hour', 'Common People'][index],
  createdAt: new Date(Date.now() - index * 2 * 86400000).toISOString(),
  thumbnailUrl: `https://picsum.photos/seed/scalmo-${index + 1}/640/480`,
  url: 'https://stock.adobe.com/',
}));

const DESK = 'https://dgqnpppmktapvubqdaau.supabase.co';
const ADMIN_EMAIL = 'pritamsarkar1321@gmail.com';
const adminUser = {
  id: '9a1f3c70-6d6b-4d1e-9a2a-3f1f1b8c2d44',
  aud: 'authenticated',
  role: 'authenticated',
  email: ADMIN_EMAIL,
  email_confirmed_at: '2026-01-04T10:00:00.000Z',
  phone: '',
  confirmed_at: '2026-01-04T10:00:00.000Z',
  last_sign_in_at: '2026-11-30T08:00:00.000Z',
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: { full_name: 'Pritam Sarkar' },
  identities: [],
  created_at: '2026-01-04T10:00:00.000Z',
  updated_at: '2026-11-30T08:00:00.000Z',
  is_anonymous: false,
};
const adminSession = {
  access_token: 'visual-qa-access-token',
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: 4102444800,
  refresh_token: 'visual-qa-refresh-token',
  user: adminUser,
};
const models = [
  {
    id: 'scalmo-pro',
    name: 'Scalemo Pro',
    provider: 'openrouter',
    upstream: 'google/gemini-2.5-flash',
    vision: true,
    enabled: true,
    sort: 1,
    key_set: true,
    key_hint: 'sk-or-v1-••••',
  },
  {
    id: 'scalmo-pro-lite',
    name: 'Scalemo Pro Lite',
    provider: 'deepseek',
    upstream: 'deepseek-chat',
    vision: false,
    enabled: true,
    sort: 2,
    key_set: true,
    key_hint: 'sk-••••',
  },
];
const keys = [
  {
    id: 31,
    key: 'SCALMO-7K4P-2M9Q-X8TD',
    plan_code: 'PR',
    buyer_email: 'mira@studio.example',
    whatsapp: '8801711000000',
    claimed_email: 'mira@studio.example',
    claimed: true,
    revoked: false,
    expired: false,
    activation_count: 1,
    duration_label: '30 days',
    note: 'bKash ৳249',
    revoke_reason: null,
    issued_on: '2026-11-24T09:12:00.000Z',
    expires_on: '2026-12-24T09:12:00.000Z',
    expires_at_exact: '2026-12-24T09:12:00.000Z',
    android_device: '-',
    windows_device: 'DESKTOP-MIRA',
  },
  {
    id: 32,
    key: 'SCALMO-3B8N-6R2W-L5VC',
    plan_code: 'ST',
    buyer_email: 'north@studio.example',
    whatsapp: '',
    claimed_email: null,
    claimed: false,
    revoked: false,
    expired: false,
    activation_count: 0,
    duration_label: '30 days',
    note: 'Direct payment',
    revoke_reason: null,
    issued_on: '2026-11-28T14:40:00.000Z',
    expires_on: null,
    expires_at_exact: null,
    android_device: '-',
    windows_device: '-',
  },
];
const accounts = [
  {
    user_id: adminUser.id,
    email: ADMIN_EMAIL,
    suspended: false,
    suspended_until: null,
    two_factor: false,
    two_factor_pending: false,
    moderation_note: null,
    joined_on: '2026-01-04T10:00:00.000Z',
    last_seen: '2026-11-30T08:00:00.000Z',
    devices: 1,
    device_rows: [{ platform: 'windows', device: 'PRITAM-PC', name: 'Windows' }],
    key: null,
    plan: 'LF',
    expires_at: null,
    activated_at: '2026-01-04T10:00:00.000Z',
    strikes: 0,
  },
  {
    user_id: '2c8e0f11-5a49-4f7f-8d10-9c2a6b7e5f01',
    email: 'mira@studio.example',
    suspended: false,
    suspended_until: null,
    two_factor: true,
    two_factor_pending: false,
    moderation_note: null,
    joined_on: '2026-11-04T09:00:00.000Z',
    last_seen: '2026-11-29T17:15:00.000Z',
    devices: 1,
    device_rows: [{ platform: 'windows', device: 'DESKTOP-MIRA', name: 'Windows' }],
    key: 'SCALMO-7K4P-2M9Q-X8TD',
    plan: 'PR',
    expires_at: '2026-12-24T09:12:00.000Z',
    activated_at: '2026-11-24T09:30:00.000Z',
    strikes: 0,
  },
];

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  deviceScaleFactor: 1,
  colorScheme: 'light',
});
await context.addInitScript((session) => {
  localStorage.setItem('scale-motion.models-prompt-dismissed.v1', 'true');
  localStorage.setItem('scale-motion.auth', JSON.stringify(session));
  localStorage.setItem('scale-motion.settings.v1', JSON.stringify({
    onboardingDone: true,
    defaultExportDir: 'ask',
    jpegQuality: 95,
    analyticsOptOut: true,
    providers: {},
    customProviders: [],
    stock: { apifyToken: 'apify_api_visual_qa' },
  }));
}, adminSession);
await context.route(`${DESK}/rest/v1/rpc/**`, async (route) => {
  const fn = new URL(route.request().url()).pathname.split('/').pop();
  const bodies = {
    scalmo_2fa_status: {
      ok: true,
      enabled: false,
      pending: false,
      friendly_name: null,
      verified_at: null,
      note: null,
      step_up: false,
    },
    scalmo_check_entitlement: {
      ok: true,
      plan: 'LF',
      email: ADMIN_EMAIL,
      key: 'SCALMO-OWNER-LIFETIME',
      expires_at: null,
      expires_at_exact: null,
      duration: 'Lifetime',
      is_admin: true,
      two_factor: false,
      active_devices: 1,
      needs_code: false,
    },
    scalmo_ai_models_public: models,
    scalmo_admin_list_models: { ok: true, models },
    scalmo_admin_list_keys: { ok: true, keys },
    scalmo_admin_list_accounts: { ok: true, accounts },
    scalmo_admin_moderation_log: {
      ok: true,
      entries: [
        { action: 'plan_assigned', email: 'mira@studio.example', reason: 'bKash ৳249 · Pro 30 days', created_at: '2026-11-24T09:30:00.000Z' },
        { action: 'key_minted', email: 'north@studio.example', reason: 'Starter · 30 days', created_at: '2026-11-28T14:40:00.000Z' },
      ],
    },
  };
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(bodies[fn] ?? { ok: true }),
  });
});
await context.route('https://api.apify.com/**', async (route) => {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stockRows) });
});
await context.route('https://picsum.photos/**', async (route) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#e7e4dc"/><rect x="40" y="40" width="560" height="400" fill="#d2cec2"/><path d="M120 340 L240 200 L340 300 L430 180 L530 340Z" fill="#8f978c"/><circle cx="470" cy="130" r="38" fill="#c7bca4"/></svg>`;
  await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg });
});

const page = await context.newPage();
page.on('pageerror', (error) => console.log('pageerror:', error.message));

const shots = [
  ['landing', '/site', 5000],
  ['adobe-stock', '/app/adobe-stock', 6000],
  ['settings', '/app/settings', 3000],
  ['image-converter', '/app/image-converter', 2500],
  ['metadata', '/app/metadata', 3000],
  ['subscription', '/app/subscription', 3000],
  ['overview', '/app', 3000],
  ['motion-video', '/app/motion-video', 2500],
  ['backgrounds', '/app/backgrounds', 3000],
  ['vector-generator', '/app/eps-generator', 3000],
  ['svg-generator', '/app/svg-generator', 3000],
  ['admin', '/app/admin', 3000],
  ['auth', '/auth', 2000],
];

for (const [name, path, wait] of shots) {
  await page.goto(`${base}/#${path}`, { waitUntil: 'networkidle', timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(wait);
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
  console.log('shot', name, await page.title());
}

await page.goto(`${base}/#/app/adobe-stock`, { waitUntil: 'networkidle', timeout: 120000 }).catch(() => {});
await page.waitForTimeout(2500);
await page.selectOption('select[aria-label="Date range"]', 'last7');
await page.waitForTimeout(2500);
await page.screenshot({ path: `${out}/adobe-stock-7-days.png`, fullPage: true });
console.log('shot adobe-stock-7-days', await page.title());

await page.goto(`${base}/#/app/settings`, { waitUntil: 'networkidle', timeout: 120000 }).catch(() => {});
await page.waitForTimeout(2000);
await page.locator('.card').filter({ hasText: 'Adobe Stock' }).first().scrollIntoViewIfNeeded();
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}/settings-adobe-stock.png` });
console.log('shot settings-adobe-stock', await page.title());

await page.goto(`${base}/#/app/settings`, { waitUntil: 'networkidle', timeout: 120000 }).catch(() => {});
await page.waitForTimeout(1500);
await page.locator('.settings-account').getByRole('button', { name: 'Edit' }).click();
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}/settings-avatar.png`, fullPage: true });
console.log('shot settings-avatar', await page.title());

await page.goto(`${base}/#/app`, { waitUntil: 'networkidle', timeout: 120000 }).catch(() => {});
await page.waitForTimeout(1500);
await page.getByRole('button', { name: 'Report' }).click();
await page.waitForTimeout(500);
await page.getByPlaceholder('Blank EPS preview').fill('Blank EPS preview');
await page.getByPlaceholder('What happened, and what did you expect?').fill('The EPS preview is blank after export. The same prompt works in SVG.');
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/report.png`, fullPage: true });
console.log('shot report', await page.title());

await browser.close();
