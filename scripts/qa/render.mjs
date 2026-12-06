#!/usr/bin/env node
/**
 * Render smoke test.
 *
 * Mounts every page in a DOM (jsdom) with a Pro session, then asserts that the
 * screen painted real content and that React did not throw. Canvas work is
 * skipped because jsdom has no 2D context: the engines are covered elsewhere.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DEV_PREVIEW = process.env.QA_DEV_PREVIEW === '1';
const pkg = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
const dir = await mkdtemp(join(tmpdir(), 'sm-render-'));
const outfile = join(dir, 'app.mjs');

const pages = [
  ['Onboarding', 'src/pages/Onboarding.tsx'],
  ['Auth', 'src/pages/Auth.tsx'],
  ['Landing', 'src/pages/Landing.tsx'],
  ['WebAccount', 'src/pages/WebAccount.tsx'],
  ['Overview', 'src/pages/Overview.tsx'],
  ['Models', 'src/pages/Models.tsx'],
  ['Settings', 'src/pages/Settings.tsx'],
  ['Subscription', 'src/pages/Subscription.tsx'],
  ['Admin', 'src/pages/Admin.tsx'],
  ['NotFound', 'src/pages/NotFound.tsx'],
  ['UpscaleImage', 'src/pages/tools/UpscaleImage.tsx'],
  ['UpscaleVideo', 'src/pages/tools/UpscaleVideo.tsx'],
  ['RemoveBgImage', 'src/pages/tools/RemoveBgImage.tsx'],
  ['RemoveBgVideo', 'src/pages/tools/RemoveBgVideo.tsx'],
  ['MotionVideo', 'src/pages/tools/MotionVideo.tsx'],
  ['ImageToVideo', 'src/pages/tools/ImageToVideo.tsx'],
  ['Backgrounds', 'src/pages/tools/Backgrounds.tsx'],
  ['Metadata', 'src/pages/tools/Metadata.tsx'],
  ['HtmlRenderer', 'src/pages/tools/HtmlRenderer.tsx'],
  ['ImageToVector', 'src/pages/tools/ImageToVector.tsx'],
  ['SeamlessPatterns', 'src/pages/tools/SeamlessPatterns.tsx'],
  ['MockupGenerator', 'src/pages/tools/MockupGenerator.tsx'],
];

const failures = [];
const fail = (message) => {
  process.stderr.write(`  ✗ ${message}\n`);
  failures.push(message);
};

try {
  await build({
    stdin: {
      contents: `
        import React from 'react';
        export { React };
        export { createRoot } from 'react-dom/client';
        export { MemoryRouter } from 'react-router-dom';
        export { useSession } from './src/state/session';
        export { useSettings } from './src/state/settings';
        export { default as RootApp } from './src/App.tsx';
        export { default as HtmlImage } from './src/pages/tools/HtmlImage';
        export { default as HtmlMp4 } from './src/pages/tools/HtmlMp4';
        export { default as VectorEps } from './src/pages/tools/VectorGenerator';
        ${pages.map(([name, path]) => `export { default as ${name} } from './${path}';`).join('\n        ')}
      `,
      resolveDir: ROOT,
      loader: 'tsx',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    jsx: 'automatic',
    external: ['onnxruntime-web'],
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      'import.meta.env.DEV': DEV_PREVIEW ? 'true' : 'false',
      'import.meta.env.VITE_SUPABASE_OFFLINE': '"1"',
    'import.meta.env.VITE_SUPABASE_URL': '""',
      'import.meta.env.VITE_SUPABASE_ANON_KEY': '""',
      'import.meta.env.VITE_LICENSE_PUBLIC_KEY': 'undefined',
      'import.meta.env.VITE_UPGRADE_URL': 'undefined',
      'import.meta.env.VITE_RESET_URL': 'undefined',
      'process.env.NODE_ENV': '"test"',
    },
    outfile,
    logLevel: 'silent',
    plugins: [
      {
        name: 'assets',
        setup(builder) {
          builder.onResolve({ filter: /\.(css|woff2?)$|\?(url|worker&inline)$/ }, (args) => ({ path: args.path, namespace: 'asset-stub' }));
          builder.onLoad({ filter: /.*/, namespace: 'asset-stub' }, (args) => ({
            contents: /worker&inline/.test(args.path)
              ? 'export default class StubWorker { postMessage() {} terminate() {} }'
              : 'export default "data:application/octet-stream;base64,";',
            loader: 'js',
          }));
        },
      },
    ],
  });

  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
    virtualConsole: new (await import('jsdom')).VirtualConsole(),
  });

  const { window } = dom;
  const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
    location: window.location,
    localStorage: window.localStorage,
    sessionStorage: window.sessionStorage,
    HTMLElement: window.HTMLElement,
    HTMLCanvasElement: window.HTMLCanvasElement,
    Element: window.Element,
    Node: window.Node,
    Event: window.Event,
    CustomEvent: window.CustomEvent,
    KeyboardEvent: window.KeyboardEvent,
    MouseEvent: window.MouseEvent,
    getComputedStyle: window.getComputedStyle,
    requestAnimationFrame: (cb) => setTimeout(() => cb(Date.now()), 16),
    cancelAnimationFrame: (id) => clearTimeout(id),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    IntersectionObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    if (key in globalThis) continue;
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  window.URL.createObjectURL = () => 'blob:test';
  window.URL.revokeObjectURL = () => undefined;

  const app = await import(pathToFileURL(outfile).href);
  const { React } = app;

  const silent = { warn: console.warn, error: console.error };
  const reactErrors = [];
  console.error = (...args) => {
    const text = args.map(String).join(' ');
    if (/not wrapped in act|not implemented|localStorage is not available/i.test(text)) return;
    reactErrors.push(text);
  };

  app.useSession.setState({
    status: 'authenticated',
        plan: 'pro',
    planExpires: null,
    user: { email: 'qa@scalemotion.test', name: 'QA' },
    license: null,
  });
  app.useSettings.setState({ onboardingDone: true });

  // The storefront has to explain every tool it ships, so the catalogue itself
  // is the checklist: a new tool with no plain English line fails this suite.
  const toolsSource = await readFile(join(ROOT, 'src/lib/tools.ts'), 'utf8');
  const shippedNames = toolsSource
    .split('export const LEGACY_TOOLS')[0]
    .match(/name: '[^']+'/g)
    .map((entry) => entry.slice(7, -1));

  const cases = [
    ...pages.map(([name]) => ({ name, Component: app[name], props: {} })),
    { name: 'HtmlImage', Component: app.HtmlImage, props: { format: 'png' } },
    { name: 'HtmlMp4', Component: app.HtmlMp4, props: {} },
    { name: 'VectorEps', Component: app.VectorEps, props: { format: 'eps' } },
  ];

  for (const { name, Component, props } of cases) {
    const host = window.document.createElement('div');
    window.document.body.appendChild(host);
    const errorsBefore = reactErrors.length;
    let root;
    try {
      root = app.createRoot(host);
      root.render(
        React.createElement(
          app.MemoryRouter,
          { initialEntries: ['/app'] },
          React.createElement(Component, props),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 60));
      let text = (host.textContent ?? '').replace(/\s+/g, ' ').trim();
      // Merged entry pages mount their workflow lazily, so an empty first paint is
      // the Suspense fallback rather than a broken page. Give the chunk a moment.
      for (let i = 0; i < 20 && text.length < 40; i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        text = (host.textContent ?? '').replace(/\s+/g, ' ').trim();
      }
      const failedBefore = failures.length;
      if (text.length < 40) fail(`${name}: rendered almost nothing (${text.length} chars)`);
      if (reactErrors.length > errorsBefore) fail(`${name}: React error: ${reactErrors.slice(errorsBefore).join(' | ').slice(0, 300)}`);
      if (!host.querySelector('button, a, input, select, textarea')) fail(`${name}: has no interactive control`);
      if (name === 'Landing' && !/Download for Windows/.test(text)) fail('Landing: direct Windows download is missing');
      if (name === 'Landing' && /Lifetime/.test(text)) fail('Landing: Lifetime is listed for customers');
      if (name === 'Landing' && !/Scalmo Pro/.test(text)) fail('Landing: Scalmo Pro is missing');
      if (name === 'Landing' && (host.querySelectorAll('.web-plan-detail').length ?? 0) !== 3) fail('Landing: plan cards are incomplete');
      if (name === 'Landing' && host.querySelector('.web-matrix-table')) fail('Landing: comparison table is back');
      if (name === 'Landing' && /[—–]/.test(text)) fail('Landing: a dash is visible');
      if (name === 'Landing' && /(Windows studio|Local engine|Tick included|Monthly billing|Made for Windows|Windows 10|No expiry|Full Model included|All 18 studio tools|Full Model)/i.test(text)) fail('Landing: retired copy is back');
      if (name === 'Landing' && (host.querySelectorAll('.web-plan-detail')[0]?.querySelectorAll('li').length ?? 0) < 4) fail('Landing: plan lists are thin');
      if (name === 'Landing' && !/All rights reserved/.test(text)) fail('Landing: copyright line is missing');
      if (name === 'Landing' && !host.querySelector('.web-footer .web-footer-inner')) fail('Landing: site footer is missing');
      if (name === 'Landing') {
        const cards = [...host.querySelectorAll('.web-tool')];
        const named = cards.map((card) => (card.querySelector('b')?.textContent ?? '').trim());
        for (const tool of shippedNames) {
          if (!named.includes(tool)) fail(`Landing: ${tool} is not on the storefront`);
        }
        for (const card of cards) {
          const plain = (card.querySelector('span')?.textContent ?? '').trim();
          const title = (card.querySelector('b')?.textContent ?? '').trim();
          if (plain.length < 28) fail(`Landing: ${title} has no plain English line (${plain.length} chars)`);
        }
        if (host.querySelectorAll('.web-roomrow').length !== 5) fail('Landing: a room is missing its row');
        for (const row of [...host.querySelectorAll('.web-roomrow')]) {
          if ((row.querySelector('p')?.textContent ?? '').trim().length < 12) fail('Landing: a room row has no blurb');
        }
        if (!host.querySelector('[href="/download/latest"]')) fail('Landing: the installer is not linked');
        if (!host.querySelector('[href="/download/portable"]')) fail('Landing: the portable build is not linked');
        if (host.querySelectorAll('.web-step').length !== 3) fail('Landing: the three steps are missing');
        if (host.querySelectorAll('.web-formats li').length < 8) fail('Landing: export formats are not listed');
        if (!(host.querySelector('.web-hero-build strong')?.textContent ?? '').trim()) fail('Landing: the build on offer is not named');
      }
      if (name === 'WebAccount' && !/Scalmo for Windows/.test(text)) fail('WebAccount: download desk is missing');
      if (name === 'WebAccount' && !/Change password/.test(text)) fail('WebAccount: password control is missing');
      if (name === 'Models' && host.querySelector('.model-toolbar-count')) fail('Models: redundant toolbar count is back');
      if (name === 'Models' && !host.querySelector('.model-card-top')) fail('Models: card header layout is missing');
      // Acceleration and memory mode are one global setting, not a per-tool card.
      if (name === 'ImageToVector' && /Performance/.test(text)) fail('ImageToVector: the duplicated Performance card is back');
      if (name === 'Settings' && !/Performance/.test(text)) fail('Settings: the Performance mode control is missing');
      // One hardware card, in Settings. A tool page that renders it again is the
      // scattered-controls bug, not a feature.
      if (name !== 'Settings' && /Hardware acceleration|Memory profile|Parallel jobs/.test(text)) {
        fail(`${name}: renders the performance controls that belong to Settings`);
      }
      if (failures.length === failedBefore) console.log(`  ✓ ${name} · ${text.length} chars`);
    } catch (error) {
      fail(`${name}: threw: ${error instanceof Error ? error.message : error}`);
    } finally {
      try {
        root?.unmount();
      } catch {
        /* ignore */
      }
      host.remove();
    }
  }

  /* Every tool that paints a canvas runs the two-pane shape: a control rail and a
     canvas rail. A page that slides back to one full-width stack is the layout the
     owner asked to remove, and an import of the hardware card is the same bug. */
  {
    const twoPane = [
      'UpscaleImage', 'UpscaleVideo', 'RemoveBgImage', 'RemoveBgVideo', 'ImageConverter',
      'PngToPsd',
      'MotionVideo', 'ImageToVideo', 'Backgrounds', 'HtmlImage', 'HtmlMp4', 'HtmlEps',
      'BatchRender', 'ImageToVector', 'VectorGenerator', 'SeamlessPatterns', 'MockupGenerator',
    ];
    for (const page of twoPane) {
      const source = await readFile(new URL('../../src/pages/tools/' + page + '.tsx', import.meta.url), 'utf8');
      if (!source.includes('className="tool-columns')) fail(`${page}: no two-pane tool-columns wrapper`);
      if (source.includes('PerformanceControls')) fail(`${page}: renders the performance card again`);
    }
    // A panel that states the same sentence twice is the defect the owner keeps hitting.
    const toolkitSource = await readFile(new URL('../../src/components/toolkit.tsx', import.meta.url), 'utf8');
    const hintRenders = (toolkitSource.match(/\{hint &&/g) ?? []).length;
    if (hintRenders !== 1) fail(`RunPanel: the hint is rendered ${hintRenders} times`);
    const settingsSource = await readFile(new URL('../../src/pages/Settings.tsx', import.meta.url), 'utf8');
    if (!settingsSource.includes('<PerformanceControls />')) fail('Settings: the consolidated performance card is missing');
    const navSource = await readFile(new URL('../../src/lib/tools.ts', import.meta.url), 'utf8');
    if (!/name: 'Background Generator'/.test(navSource)) fail('Background Generator: the section is still named Backgrounds');
    if (failures.length === 0) console.log(`  ✓ tool layout shape · ${twoPane.length} pages on two rails`);
  }

  /* Desktop onboarding: three Next steps, then the account step. */
  {
    app.useSession.setState({ status: 'anonymous', user: null, plan: 'free', planCode: null });
    app.useSettings.setState({ onboardingDone: false });
    const host = window.document.createElement('div');
    window.document.body.appendChild(host);
    let root;
    try {
      root = app.createRoot(host);
      root.render(
        React.createElement(
          app.MemoryRouter,
          { initialEntries: ['/onboarding'] },
          React.createElement(app.Onboarding),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 80));
      const press = (label) => {
        const button = [...host.querySelectorAll('button')].find((item) => item.textContent?.trim() === label);
        button?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      };
      if (!/01 \/ 03/.test(host.textContent ?? '')) fail('onboarding: first slide missing');
      press('Next');
      await new Promise((resolve) => setTimeout(resolve, 40));
      if (!/02 \/ 03/.test(host.textContent ?? '')) fail('onboarding: second Next step missing');
      press('Next');
      await new Promise((resolve) => setTimeout(resolve, 40));
      if (!/03 \/ 03/.test(host.textContent ?? '')) fail('onboarding: third Next step missing');
      if (!/Continue/.test(host.textContent ?? '')) fail('onboarding: account step button missing');
      if (failures.length === 0) console.log('  ✓ desktop onboarding · Next / Next / Continue');
    } catch (error) {
      fail(`onboarding: threw: ${error instanceof Error ? error.message : error}`);
    } finally {
      try {
        root?.unmount();
      } catch {
        /* ignore */
      }
      host.remove();
      app.useSettings.setState({ onboardingDone: true });
    }
  }

  /* The owner desk must be invisible, not merely locked: a normal account gets a
     page that does not name it, and the app route list only mounts it for the owner. */
  {
    const appSource = await readFile(new URL('../../src/App.tsx', import.meta.url), 'utf8');
    const shellSource = await readFile(new URL('../../src/components/layout/AppShell.tsx', import.meta.url), 'utf8');
    const adminSource = await readFile(new URL('../../src/pages/Admin.tsx', import.meta.url), 'utf8');
    const adminLine = adminSource.match(/if \(!admin\) \{[\s\S]{0,420}\n  \}/)?.[0] ?? '';
    if (/Admin desk|Owner account only/.test(adminLine)) fail('admin gate: the denied state still names the section');
    if (!/\.\.\.\(admin \? \[<Route key="admin"/.test(appSource)) fail('admin gate: the route mounts for every account');
    if (!/\{admin && <NavItem to="\/app\/admin"/.test(shellSource)) fail('admin gate: the nav item is not gated');
    if (!/admin && location\.pathname\.includes\('admin'\)/.test(shellSource)) fail('admin gate: the breadcrumb names the desk for a normal account');

    const paint = async (isAdmin) => {
      app.useSession.setState({ status: 'authenticated', plan: 'pro', planExpires: null, admin: isAdmin, user: { email: 'qa@scalemotion.test', name: 'QA' }, license: null });
      const host = window.document.createElement('div');
      window.document.body.appendChild(host);
      let root;
      try {
        root = app.createRoot(host);
        root.render(React.createElement(app.MemoryRouter, {}, React.createElement(app.Admin, {})));
        await new Promise((resolve) => setTimeout(resolve, 120));
        return (host.textContent ?? '').replace(/\s+/g, ' ').trim();
      } finally {
        try {
          root?.unmount();
        } catch {
          /* ignore */
        }
        host.remove();
      }
    };

    const denied = await paint(false);
    if (/Admin desk|Owner account only|Mint|Licence keys|Moderation/.test(denied)) fail(`admin gate: a normal account can read the desk: ${denied.slice(0, 160)}`);
    if (!/Nothing to show on this account/.test(denied)) fail(`admin gate: the denied state lost its neutral notice: ${denied.slice(0, 120)}`);
    const granted = await paint(true);
    if (!/Admin desk/.test(granted)) fail('admin gate: the owner can no longer open the desk');
    if (failures.length === 0) console.log(`  ✓ admin desk · hidden for a normal account (${denied.length} chars) · open for the owner (${granted.length} chars)`);
  }

  if (DEV_PREVIEW) {
    /* Dev server root must be the desktop shell, not a second storefront. */
    app.useSession.setState({ status: 'anonymous', user: null, plan: 'free', planCode: null });
    window.location.hash = '#/';
    const host = window.document.createElement('div');
    window.document.body.appendChild(host);
    let root;
    try {
      root = app.createRoot(host);
      root.render(React.createElement(app.RootApp));
      await new Promise((resolve) => setTimeout(resolve, 700));
      const text = (host.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (!host.querySelector('.rail') || !host.querySelector('.ov-group')) fail('dev preview: desktop shell did not mount at the root');
      if (/Make it clean\. Ship it fast\./.test(text)) fail('dev preview: storefront leaked into the root');
      if (failures.length === 0) console.log(`  ✓ dev preview · desktop studio · ${text.length} chars`);
    } catch (error) {
      fail(`dev preview: threw: ${error instanceof Error ? error.message : error}`);
    } finally {
      try {
        root?.unmount();
      } catch {
        /* ignore */
      }
      host.remove();
    }
  } else {
    /* The browser is the storefront/account desk: studio routes must not render. */
    {
      app.useSession.setState({ status: 'anonymous', user: null, plan: 'free', planCode: null });
      window.location.hash = '#/app/models';
      const host = window.document.createElement('div');
      window.document.body.appendChild(host);
      let root;
      try {
        root = app.createRoot(host);
        root.render(React.createElement(app.RootApp));
        await new Promise((resolve) => setTimeout(resolve, 500));
        const text = (host.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (/Studio preview|Media Upscaler|Media Background Remover|Image Upscaler|Video Upscaler/.test(text)) fail('web isolation: studio UI rendered on the website');
        if (!/Sign in|Sign in to your account/.test(text)) fail('web isolation: signed-out /app route did not reach the account gate');
        if (failures.length === 0) console.log(`  ✓ web account gate · ${text.length} chars`);
      } catch (error) {
        fail(`web isolation: threw: ${error instanceof Error ? error.message : error}`);
      } finally {
        try {
          root?.unmount();
        } catch {
          /* ignore */
        }
        host.remove();
      }
    }
  }

  console.error = silent.error;
  console.warn = silent.warn;
  console.log(`\n${failures.length ? '✗' : '✓'} render checks ${failures.length ? `failed (${failures.length})` : 'passed'}`);
  if (failures.length) process.exitCode = 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
