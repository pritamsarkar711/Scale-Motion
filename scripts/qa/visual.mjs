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
  createdAt: '2026-08-12',
  thumbnailUrl: `https://picsum.photos/seed/scalmo-${index + 1}/640/480`,
  url: 'https://stock.adobe.com/',
}));

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  deviceScaleFactor: 1,
  colorScheme: 'light',
});
await context.addInitScript(() => {
  localStorage.setItem('scale-motion.models-prompt-dismissed.v1', 'true');
  localStorage.setItem('scale-motion.settings.v1', JSON.stringify({
    onboardingDone: true,
    defaultExportDir: 'ask',
    jpegQuality: 95,
    analyticsOptOut: true,
    providers: {},
    customProviders: [],
    stock: { apifyToken: 'apify_api_visual_qa' },
  }));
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
  ['image-converter', '/app/image-converter', 2500],
  ['metadata', '/app/metadata', 3000],
  ['subscription', '/app/subscription', 3000],
  ['overview', '/app', 3000],
  ['motion-video', '/app/motion-video', 2500],
  ['backgrounds', '/app/backgrounds', 2500],
  ['vector-generator', '/app/eps-generator', 2500],
  ['admin', '/app/admin', 2500],
  ['auth', '/auth', 2000],
];

for (const [name, path, wait] of shots) {
  await page.goto(`${base}/#${path}`, { waitUntil: 'networkidle', timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(wait);
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
  console.log('shot', name, await page.title());
}

await browser.close();
