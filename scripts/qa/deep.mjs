import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const pkg = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
const dir = await mkdtemp(join(tmpdir(), 'sm-deep-'));
const outfile = join(dir, 'app.mjs');
await build({
  stdin: {
    contents: `
      export { useSession, passwordScore } from './src/state/session';
      export { useHtmlSession } from './src/state/renderSession';
      export { useSettings, useUsage, checkGate } from './src/state/settings';
      export { PROVIDERS } from './src/lib/providers';
      export { useUi, toast } from './src/state/ui';
      export { AuthPage } from './src/pages/Auth';
      export { default as Auth } from './src/pages/Auth';
      export { default as Onboarding } from './src/pages/Onboarding';
      export { default as Overview } from './src/pages/Overview';
      export { default as Models } from './src/pages/Models';
      export { default as Settings } from './src/pages/Settings';
      export { default as Subscription } from './src/pages/Subscription';
      export { default as Admin } from './src/pages/Admin';
      export { default as NotFound } from './src/pages/NotFound';
      export { default as MotionVideo } from './src/pages/tools/MotionVideo';
      export { default as ImageToVideo } from './src/pages/tools/ImageToVideo';
      export { default as Backgrounds } from './src/pages/tools/Backgrounds';
      export { default as ImageToVector } from './src/pages/tools/ImageToVector';
      export { default as Metadata } from './src/pages/tools/Metadata';
      export { default as HtmlImage } from './src/pages/tools/HtmlImage';
      export { default as HtmlMp4 } from './src/pages/tools/HtmlMp4';
      export { HtmlVectorPage as HtmlEps } from './src/pages/tools/HtmlEps';
      export { default as BatchRender } from './src/pages/tools/BatchRender';
      export { default as HtmlRenderer } from './src/pages/tools/HtmlRenderer';
      export { default as VectorStudio } from './src/pages/tools/VectorStudio';
      export { default as UpscaleImage } from './src/pages/tools/UpscaleImage';
      export { default as UpscaleVideo } from './src/pages/tools/UpscaleVideo';
      export { default as RemoveBgImage } from './src/pages/tools/RemoveBgImage';
      export { default as RemoveBgVideo } from './src/pages/tools/RemoveBgVideo';
      export { default as MediaUpscaler } from './src/pages/tools/MediaUpscaler';
      export { default as MediaBackgroundRemover } from './src/pages/tools/MediaBackgroundRemover';
      export { default as ImageConverter } from './src/pages/tools/ImageConverter';
      export { default as PngToPsd } from './src/pages/tools/PngToPsd';
      export { default as AdobeStock } from './src/pages/tools/AdobeStock';
      export { default as VectorEps } from './src/pages/tools/VectorGenerator';
      export { createRoot } from 'react-dom/client';
      export { MemoryRouter } from 'react-router-dom';
      export { createElement } from 'react';
    `,
    resolveDir: ROOT,
    loader: 'tsx',
  },
  bundle: true, format: 'esm', platform: 'node', target: 'node20', jsx: 'automatic',
  external: ['onnxruntime-web'],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    'import.meta.env.VITE_SUPABASE_OFFLINE': '"1"',
    'import.meta.env.VITE_SUPABASE_URL': '""',
    'import.meta.env.VITE_SUPABASE_ANON_KEY': '""',
    'import.meta.env.VITE_LICENSE_PUBLIC_KEY': 'undefined',
    'import.meta.env.VITE_UPGRADE_URL': 'undefined',
    'import.meta.env.VITE_RESET_URL': 'undefined',
    'process.env.NODE_ENV': '"test"',
  },
  outfile, logLevel: 'silent',
  plugins: [{ name: 'assets', setup(b) {
    b.onResolve({ filter: /\.(css|woff2?)$|\?(url|worker&inline)$/ }, a => ({ path: a.path, namespace: 'asset' }));
    b.onLoad({ filter: /.*/, namespace: 'asset' }, a => ({ contents: /worker&inline/.test(a.path) ? 'export default class W{postMessage(){}terminate(){}}' : 'export default "data:application/octet-stream;base64,"', loader: 'js' }));
  }}],
});
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true, virtualConsole: new (await import('jsdom')).VirtualConsole() });
const { window } = dom;
const globals = {
  window, document: window.document, navigator: window.navigator, location: window.location,
  localStorage: window.localStorage, sessionStorage: window.sessionStorage,
  HTMLElement: window.HTMLElement, HTMLCanvasElement: window.HTMLCanvasElement,
  Element: window.Element, Node: window.Node, Event: window.Event, CustomEvent: window.CustomEvent,
  DOMParser: window.DOMParser, XMLSerializer: window.XMLSerializer,
  KeyboardEvent: window.KeyboardEvent, MouseEvent: window.MouseEvent, File: window.File, FileList: window.FileList,
  getComputedStyle: window.getComputedStyle,
  requestAnimationFrame: cb => setTimeout(() => cb(Date.now()), 16), cancelAnimationFrame: id => clearTimeout(id),
  matchMedia: () => ({ matches: false, addEventListener(){}, removeEventListener(){}, addListener(){}, removeListener(){} }),
  ResizeObserver: class { observe(){} unobserve(){} disconnect(){} },
  IntersectionObserver: class { observe(){} unobserve(){} disconnect(){} },
};
for (const [k,v] of Object.entries(globals)) if (!(k in globalThis)) Object.defineProperty(globalThis,k,{value:v,configurable:true,writable:true});
for (const k of ['window','document','navigator','localStorage','File','HTMLElement','HTMLCanvasElement','Element','Node']) {
  if (globalThis[k] !== globals[k]) { try { Object.defineProperty(globalThis,k,{value:globals[k],configurable:true,writable:true}); } catch {} }
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
window.URL.createObjectURL = () => 'blob:test';
window.URL.revokeObjectURL = () => undefined;
window.HTMLCanvasElement.prototype.getContext = function(){ return null; };
const React = await import('react');
const { act } = React;
const app = await import(pathToFileURL(outfile).href);
const fails = [];
const pass = (n, ok, d='') => { console.log(`${ok?'  ✓':'  ✗'} ${n}${!ok&&d?': '+d:''}`); if(!ok) fails.push(n); };
const wait = (ms=30) => new Promise(r=>setTimeout(r,ms));

/* provider catalogue */
const providerIds = new Set(app.PROVIDERS.map((provider) => provider.id));
pass('provider catalogue includes Gemini', providerIds.has('gemini'));
pass('provider catalogue includes Ollama', providerIds.has('ollama'));
pass('provider catalogue is free-tier only', app.PROVIDERS.every((provider) => provider.freeTier));
pass('every provider has a default model', app.PROVIDERS.every((provider) => provider.curated.length > 0));

/* state tests */
const s = app.useSession;
let r = await s.getState().signUp('bad', '123', '');
pass('reject invalid email', !r.ok, r.message);
r = await s.getState().signUp('Tester@Example.com', 'short', 'Tester');
pass('reject short password', !r.ok, r.message);
r = await s.getState().signUp('Tester@Example.com', 'LongEnough#1', 'Test User');
pass('sign-up is cloud-only', !r.ok && /account service/i.test(r.message), r.message);
pass('new account is free', s.getState().plan === 'free', s.getState().plan);
pass('no device-only session written', !localStorage.getItem('scale-motion.session.v1'));
await s.getState().signOut();
pass('sign-out anonymous', s.getState().status === 'anonymous' && !s.getState().user);
r = await s.getState().signIn('tester@example.com','wrong-pass');
pass('sign-in is cloud-only', !r.ok && /account service/i.test(r.message), r.message);
r = await s.getState().requestReset('tester@example.com');
pass('password reset is cloud-only', !r.ok && /account service/i.test(r.message), r.message);
pass('no device account store', !localStorage.getItem('scale-motion.accounts.v1'));

/* usage */
const u = app.useUsage;
u.getState().reset();
for (let i=0;i<5;i++) u.getState().consume('motion-video');
pass('daily limit reaches zero', app.checkGate('motion-video','free').allowed === false);
pass('pro bypasses daily limit', app.checkGate('motion-video','pro').allowed === true);
pass('pro-only blocked for free', app.checkGate('vector-generator','free').allowed === false);
pass('pro-only open for pro', app.checkGate('vector-generator','pro').allowed === true);

/* settings persistence */
const st = app.useSettings;
st.getState().setPreference('jpegQuality', 82);
st.getState().addCustomProvider({name:'Mine',baseUrl:'https://api.example.com/v1',apiKey:'',model:'m',vision:false});
const saved = JSON.parse(localStorage.getItem('scale-motion.settings.v1'));
pass('settings persisted', saved.jpegQuality === 82 && saved.customProviders.length === 1, JSON.stringify(saved).slice(0,80));
await wait();

/* render helpers */
const host = window.document.createElement('div');
window.document.body.appendChild(host);
async function render(Component, props={}, plan='pro', admin=false) {
  app.useSession.setState({ status:'authenticated', plan, user:{id:'qa',email:'qa@x.test',name:'QA Tester',avatar:undefined}, planName: plan==='pro'?'Pro':'Trial', planCode: plan==='pro'?'LF':'FR', admin, error:null });
  app.useSettings.setState({ onboardingDone: true });
  const el = window.document.createElement('div'); host.appendChild(el);
  const root = app.createRoot(el);
  const errors=[]; const old=console.error;
  console.error=(...a)=>{ const t=a.map(String).join(' '); if(!/not wrapped in act|not implemented/i.test(t)) errors.push(t); };
  await act(async()=>{ root.render(app.createElement(app.MemoryRouter,{initialEntries:['/app']},app.createElement(Component,props))); await wait(80); });
  console.error=old;
  return { el, root, errors, text: (el.textContent||'').replace(/\s+/g,' ').trim() };
}
const q = (el, sel) => Array.from(el.querySelectorAll(sel));
function audit(name, el, errors) {
  if (errors.length) pass(`${name}: no React errors`, false, errors.slice(0,2).join(' | ').slice(0,200));
  const unnamed = q(el,'button').filter(b => !(b.textContent||'').trim() && !b.getAttribute('aria-label') && !b.getAttribute('title'));
  pass(`${name}: buttons named`, unnamed.length===0, unnamed.map(b=>b.outerHTML.slice(0,100)).join(' ; '));
  const unlabeled = q(el,'input,select,textarea').filter(i => {
    if (i.type==='hidden' || i.type==='file' || i.hidden) return false;
    if (i.getAttribute('aria-label') || i.getAttribute('aria-labelledby')) return false;
    if (i.id && el.querySelector(`label[for="${i.id.replace(/"/g,'\\"')}"]`)) return false;
    return !i.closest('label');
  });
  pass(`${name}: fields labelled`, unlabeled.length===0, unlabeled.map(i=>i.outerHTML.slice(0,90)).join(' ; '));
  const imgs = q(el,'img').filter(i=>!i.getAttribute('alt') && i.getAttribute('role')!=='presentation' && i.getAttribute('aria-hidden')!=='true');
  pass(`${name}: images named or marked decorative`, imgs.length===0, imgs.map(i=>i.outerHTML.slice(0,90)).join(' ; '));
  const ids = q(el,'[id]').map(e=>e.id).filter(Boolean);
  const dup = ids.filter((id,i)=>ids.indexOf(id)!==i);
  pass(`${name}: unique ids`, dup.length===0, [...new Set(dup)].join(','));
  const emptyLinks = q(el,'a').filter(a=>!a.getAttribute('href') || a.getAttribute('href')==='#');
  pass(`${name}: links have targets`, emptyLinks.length===0, emptyLinks.map(a=>a.outerHTML.slice(0,80)).join(' ; '));
}

const proPages = [['Overview',app.Overview],['Models',app.Models],['Settings',app.Settings],['Subscription',app.Subscription],['Admin',app.Admin],['MotionVideo',app.MotionVideo],['ImageToVideo',app.ImageToVideo],['Backgrounds',app.Backgrounds],['ImageToVector',app.ImageToVector],['Metadata',app.Metadata],['HtmlImage',app.HtmlImage],['HtmlMp4',app.HtmlMp4],['HtmlEps',app.HtmlEps],['BatchRender',app.BatchRender],['VectorStudio',app.VectorStudio],['UpscaleImage',app.UpscaleImage],['UpscaleVideo',app.UpscaleVideo],['RemoveBgImage',app.RemoveBgImage],['RemoveBgVideo',app.RemoveBgVideo],['ImageConverter',app.ImageConverter],['PngToPsd',app.PngToPsd],['AdobeStock',app.AdobeStock],['NotFound',app.NotFound]];
for (const [name,C] of proPages) {
  const out = await render(C, name==='HtmlImage'?{format:'png'}:{}, 'pro', name==='Admin');
  audit(name, out.el, out.errors);
  if (name==='Admin') pass('Admin: search labelled', !!out.el.querySelector('input[aria-label="Search the admin desk"]'));
  if (name==='ImageConverter') pass('ImageConverter: output formats offered', /PNG/.test(out.text) && /WebP/i.test(out.text), out.text.slice(0,120));
  if (name==='PngToPsd') pass('PngToPsd: one convert control and one stack switch', q(out.el,'button').filter((b)=>(b.textContent||'').includes('Convert')).length === 1 && /Layers per file/.test(out.text) && !/What is a PSD/i.test(out.text), out.text.slice(0,120));
  if (name==='AdobeStock') pass('AdobeStock: niche search present', !!out.el.querySelector('input[aria-label="Search Adobe Stock"]'), out.text.slice(0,120));
  await act(async()=>out.root.unmount()); out.el.remove();
}
/* merged media tools: one heading, one image/video switch, both modes reachable */
for (const [name, Comp, title] of [['MediaUpscaler',app.MediaUpscaler,'Media Upscaler'],['MediaBackgroundRemover',app.MediaBackgroundRemover,'Media Background Remover']]) {
  for (const media of ['image','video']) {
    const merged = await render(Comp, { media }, 'pro');
    // Each mode is a separate lazy chunk, so the first paint can be the Suspense fallback.
    let shown = '';
    for (let i = 0; i < 20 && !shown.includes(title); i++) {
      await act(async()=>{ await wait(150); });
      shown = (merged.el.textContent||'').replace(/\s+/g,' ').trim();
    }
    pass(`${name}: ${media} renders the merged heading`, shown.includes(title), shown.slice(0,80) || 'nothing mounted');
    const group = q(merged.el,'div[role="group"]').find((g) => /Image/.test(g.textContent||'') && /Video/.test(g.textContent||''));
    pass(`${name}: ${media} offers both media kinds`, (group?.querySelectorAll('button').length ?? 0) === 2, `${merged.errors.length} errors`);
    const on = group?.querySelector('button[aria-pressed="true"]');
    pass(`${name}: ${media} selects the running mode`, (on?.textContent||'').includes(media==='video'?'Video':'Image'), on?.textContent||'none');
    audit(`${name}/${media}`, merged.el, merged.errors);
    await act(async()=>merged.root.unmount()); merged.el.remove();
  }
}
/* merged renderer: one heading, one format switch, and the picked output's own controls */
for (const [format, marker] of [['png','Render PNG'],['jpg','Render JPG'],['mp4','Render MP4'],['eps','Trace resolution'],['svg','Trace resolution'],['batch','500']]) {
  const merged = await render(app.HtmlRenderer, { format }, 'pro');
  // Each output is a separate lazy chunk, so the first paint can be the Suspense fallback.
  let shown = '';
  for (let i = 0; i < 20 && !shown.includes('HTML Renderer'); i++) {
    await act(async()=>{ await wait(150); });
    shown = (merged.el.textContent||'').replace(/\s+/g,' ').trim();
  }
  pass(`HtmlRenderer: ${format} renders the merged heading`, shown.includes('HTML Renderer'), shown.slice(0,80) || 'nothing mounted');
  pass(`HtmlRenderer: ${format} keeps its own controls`, shown.includes(marker), marker);
  const group = q(merged.el,'div[role="group"]').find((g) => /PNG/.test(g.textContent||'') && /Batch/.test(g.textContent||''));
  pass(`HtmlRenderer: ${format} offers all six outputs`, (group?.querySelectorAll('button').length ?? 0) === 6, `${group?.querySelectorAll('button').length ?? 0} buttons`);
  const on = group?.querySelector('button[aria-pressed="true"]');
  pass(`HtmlRenderer: ${format} selects the running output`, (on?.textContent||'').toUpperCase().includes(format.toUpperCase()), on?.textContent||'none');
  audit(`HtmlRenderer/${format}`, merged.el, merged.errors);
  await act(async()=>merged.root.unmount()); merged.el.remove();
}
for (const [name,C] of [['Overview',app.Overview],['Models',app.Models],['Settings',app.Settings],['Subscription',app.Subscription],['MotionVideo',app.MotionVideo],['ImageToVideo',app.ImageToVideo],['Backgrounds',app.Backgrounds],['ImageToVector',app.ImageToVector],['Metadata',app.Metadata],['HtmlImage',app.HtmlImage],['HtmlMp4',app.HtmlMp4],['HtmlEps',app.HtmlEps],['BatchRender',app.BatchRender],['VectorStudio',app.VectorStudio],['UpscaleImage',app.UpscaleImage],['UpscaleVideo',app.UpscaleVideo],['RemoveBgImage',app.RemoveBgImage],['RemoveBgVideo',app.RemoveBgVideo]]) {
  const out = await render(C, name==='HtmlImage'?{format:'png'}:{}, 'free');
  audit(`free ${name}`, out.el, out.errors);
  await act(async()=>out.root.unmount()); out.el.remove();
}
/* free gating */
let out = await render(app.VectorEps,{format:'eps'},'free');
pass('free EPS shows gate', out.text.includes('Included with Pro'), out.text.slice(0,120));
await act(async()=>out.root.unmount()); out.el.remove();
out = await render(app.MotionVideo,{},'free');
const runBtn = q(out.el,'button').find(b=>(b.textContent||'').includes('Render video'));
pass('free motion honour daily limit', Boolean(runBtn?.disabled), `disabled=${runBtn?.disabled}`);
pass('free motion explains limit', out.text.includes('Free plan limit reached'), out.text.slice(-160));
await act(async()=>out.root.unmount()); out.el.remove();

/* Metadata provider: Ollama no-key should allow testing */
out = await render(app.Metadata,{},'free');
const ownProvider = q(out.el,'button').find((button) => (button.textContent || '').trim() === 'My provider');
if (ownProvider) await act(async()=>{ ownProvider.dispatchEvent(new window.MouseEvent('click',{bubbles:true})); await wait(30); });
const details = out.el.querySelector('details.provider-picker');
if (details) await act(async()=>{ details.open = true; await wait(10); });
const ollamaBtn = q(out.el,'.provider-menu-item').find(b=>(b.textContent||'').includes('Ollama'));
if (ollamaBtn) await act(async()=>{ ollamaBtn.dispatchEvent(new window.MouseEvent('click',{bubbles:true})); await wait(30); });
const testBtn = q(out.el,'button').find(b=>(b.textContent||'').includes('Test key'));
const keyInput = q(out.el,'input[type=password]')[0];
pass('Ollama selected', (out.el.textContent || '').includes('Ollama'));
pass('Ollama test enabled without key', Boolean(testBtn && !testBtn.disabled), `disabled=${testBtn?.disabled} key=${keyInput?.value}`);
await act(async()=>out.root.unmount()); out.el.remove();

/* Avatar picker */
const avatarSettings = await render(app.Settings, {}, 'pro');
const avatarEdit = q(avatarSettings.el, '.settings-account button').find((button) => (button.textContent || '').trim() === 'Edit');
pass('settings avatar edit present', Boolean(avatarEdit));
if (avatarEdit) {
  await act(async () => { avatarEdit.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await wait(40); });
  const choices = q(avatarSettings.el, '.avatar-choice');
  pass('settings avatar picker offers multiple options', choices.length >= 8, String(choices.length));
  pass('settings avatar picker has an upload choice', choices.some((choice) => choice.classList.contains('avatar-upload')));
  const second = choices.find((choice) => !choice.classList.contains('avatar-upload') && !choice.classList.contains('is-active'));
  if (second) await act(async () => { second.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await wait(20); });
  pass('settings avatar choice becomes selected', Boolean(second?.classList.contains('is-active')) || choices.some((choice) => choice.classList.contains('is-active')));
}
await act(async () => avatarSettings.root.unmount()); avatarSettings.el.remove();

/* Auth UI */
app.useSession.setState({status:'anonymous',user:null,plan:'free'});
const auth = await render(app.Auth,{},'free');
const createBtn = q(auth.el,'button').find(b=>(b.textContent||'').trim()==='Create account');
pass('auth starts on sign in', auth.text.includes('Sign in') && Boolean(createBtn));
pass('auth has no device-account copy', !/local account|offline account|replay introduction/i.test(auth.text), auth.text.slice(0,160));
await act(async()=>{ createBtn.dispatchEvent(new window.MouseEvent('click',{bubbles:true})); await wait(10); });
pass('switch to create', (auth.el.textContent||'').includes('Confirm password') && (auth.el.textContent||'').includes('Create account'));
const inputs = q(auth.el,'input');
pass('create fields present', inputs.length >= 4, String(inputs.length));
await act(async()=>auth.root.unmount()); auth.el.remove();

/* HTML preview: the frame has to appear, and a stripped script has to be said out loud */
{
  const RealObserver = globalThis.ResizeObserver;
  // A real ResizeObserver reports asynchronously, and the frame reads
  // element.clientWidth synchronously right after observe().
  globalThis.ResizeObserver = class {
    constructor(callback) { this.callback = callback; }
    observe(element) { window.setTimeout(() => this.callback([{ target: element, contentRect: { width: 600, height: 400 } }], this), 0); }
    unobserve() {}
    disconnect() {}
  };
  app.useHtmlSession.getState().setSource('html-mp4', '<html><head><title>Preview</title></head><body><h1>Preview headline</h1><script>buildThePage()</script></body></html>');
  const preview = await render(app.HtmlMp4, {}, 'pro');
  const tab = q(preview.el, 'button').find((button) => (button.textContent || '').trim() === 'Preview');
  pass('the HTML source card offers a preview tab', Boolean(tab));
  if (tab) await act(async () => { tab.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await wait(60); });
  const live = () => (preview.el.textContent || '').replace(/\s+/g, ' ').trim();
  let frame = preview.el.querySelector('iframe[title="HTML preview"]');
  for (let attempt = 0; !frame && attempt < 40; attempt++) {
    await act(async () => { await wait(200); });
    frame = preview.el.querySelector('iframe[title="HTML preview"]');
  }
  const source = frame?.getAttribute('srcdoc') || '';
  pass('the preview mounts a rendered document', Boolean(frame), live().slice(0, 260));
  pass('the preview shows the pasted content', source.includes('Preview headline'), live().slice(0, 260));
  pass('the preview keeps scripts out', !source.includes('buildThePage'));
  pass('the preview scopes styles to the render root', source.includes('class="sm-root"'));
  pass('stripped scripts are reported instead of blanking the page', /Scripts are removed/.test(live()), live().slice(0, 260));
  await act(async () => preview.root.unmount()); preview.el.remove();
  globalThis.ResizeObserver = RealObserver;
}

/* Vector Studio storage: a damaged session is moved aside, never painted over */
{
  const KEY = 'scalmo:vector-studio:v1';
  const RECOVERY = 'scalmo:vector-studio:recovery';
  const text = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim();
  const artboardTitle = (el) => el.querySelector('svg[role="img"]')?.getAttribute('aria-label') || '';
  const corrupt = '{"version":1,"doc":{"width":1600,"shapes":[{"d":"M0 0H10"}]}';
  sessionStorage.clear();
  localStorage.removeItem(RECOVERY);
  localStorage.setItem(KEY, corrupt);
  const keptCopy = () => {
    try {
      return JSON.parse(localStorage.getItem(RECOVERY) || 'null')?.raw ?? null;
    } catch {
      return null;
    }
  };
  let studio = await render(app.VectorStudio, {}, 'pro');
  pass('studio: an unreadable session is announced', /could not be opened/.test(text(studio.el)), text(studio.el).slice(0, 140));
  pass('studio: the unreadable copy is kept', keptCopy() === corrupt, (keptCopy() || 'nothing kept').slice(0, 60));
  pass('studio: the damaged live slot is emptied', !localStorage.getItem(KEY), (localStorage.getItem(KEY) || '').slice(0, 60));
  pass('studio: damage still leaves a canvas', Boolean(studio.el.querySelector('svg[role="img"]')), text(studio.el).slice(0, 80));
  pass('studio: the kept copy can be downloaded', q(studio.el, 'button').some((b) => (b.textContent || '').includes('Download the copy')));
  const dismiss = q(studio.el, 'button').find((b) => b.getAttribute('aria-label') === 'Dismiss');
  await act(async () => { dismiss?.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await wait(40); });
  pass('studio: the notice can be dismissed', !studio.el.querySelector('.notice'), `dismiss button: ${Boolean(dismiss)}`);

  // A close that lands between two debounced autosaves must not drop the last edit.
  await act(async () => { await wait(800); });
  const elements = q(studio.el, '.studio-element');
  pass('studio: the element library is reachable', elements.length > 1, String(elements.length));
  await act(async () => { elements[0]?.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await wait(800); });
  const saved = JSON.parse(localStorage.getItem(KEY) || '{"doc":{"shapes":[]}}');
  const before = saved.doc.shapes.length;
  localStorage.removeItem(KEY);
  await act(async () => { elements[1]?.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
  await act(async () => { window.dispatchEvent(new window.Event('pagehide')); });
  const flushed = JSON.parse(localStorage.getItem(KEY) || 'null');
  pass('studio: closing the page flushes the pending edit', (flushed?.doc?.shapes?.length ?? 0) > before, `${before} → ${flushed?.doc?.shapes?.length}`);
  pass('studio: the flushed copy is a versioned envelope', flushed?.version === 1, JSON.stringify(flushed).slice(0, 60));
  pass('studio: the rescue copy outlives the new session', keptCopy() === corrupt, String(keptCopy()).slice(0, 60));
  await act(async () => studio.root.unmount()); studio.el.remove();

  /* a pre-version autosave opens, and the layer it cannot read is named */
  localStorage.setItem(KEY, JSON.stringify({ width: 1200, height: 900, background: '#ffffff', title: 'Legacy studio probe', shapes: [{ d: 'M0 0H100V100Z', fill: '#101010' }, { d: 42 }] }));
  studio = await render(app.VectorStudio, {}, 'pro');
  pass('studio: a pre-version autosave still opens', artboardTitle(studio.el) === 'Legacy studio probe', artboardTitle(studio.el));
  pass('studio: an unreadable layer is reported, not silently dropped', /1 layer in the saved session could not be read and was skipped/.test(text(studio.el)), text(studio.el).slice(0, 160));
  await act(async () => studio.root.unmount()); studio.el.remove();

  /* a healthy session opens quietly */
  localStorage.setItem(KEY, JSON.stringify({ version: 1, savedAt: Date.now(), doc: { width: 900, height: 900, background: '#ffffff', title: 'Healthy studio probe', shapes: [{ d: 'M0 0H50V50Z', fill: '#223344', name: 'square' }] } }));
  studio = await render(app.VectorStudio, {}, 'pro');
  pass('studio: a healthy session opens with its own artwork', artboardTitle(studio.el) === 'Healthy studio probe', artboardTitle(studio.el));
  pass('studio: a healthy session says nothing about damage', !studio.el.querySelector('.notice'), text(studio.el).slice(0, 140));
  await act(async () => studio.root.unmount()); studio.el.remove();
  localStorage.removeItem(KEY);
  localStorage.removeItem(RECOVERY);

  /* the generator's hand-off: consumed when understood, left alone when not */
  const autosaved = JSON.stringify({ version: 1, savedAt: Date.now(), doc: { width: 800, height: 600, background: '#ffffff', title: 'Last studio session', shapes: [{ d: 'M0 0H40V40Z', fill: '#445566' }] } });
  localStorage.setItem(KEY, autosaved);
  sessionStorage.setItem('scalmo:vector-doc', JSON.stringify({ width: 700, height: 500, background: '#ffffff', title: 'Generator hand-off', shapes: [{ d: 'M0 0H30V30Z', fill: '#1f6b52' }] }));
  studio = await render(app.VectorStudio, {}, 'pro');
  pass('studio: a readable hand-off wins over the autosave', artboardTitle(studio.el) === 'Generator hand-off', artboardTitle(studio.el));
  pass('studio: a consumed hand-off is cleared', sessionStorage.getItem('scalmo:vector-doc') === null, String(sessionStorage.getItem('scalmo:vector-doc')));
  await act(async () => studio.root.unmount()); studio.el.remove();

  const brokenHandoff = '{ "width": 700, "shapes": [';
  sessionStorage.setItem('scalmo:vector-doc', brokenHandoff);
  studio = await render(app.VectorStudio, {}, 'pro');
  pass('studio: an unreadable hand-off is not destroyed', sessionStorage.getItem('scalmo:vector-doc') === brokenHandoff, String(sessionStorage.getItem('scalmo:vector-doc')).slice(0, 40));
  pass('studio: an unreadable hand-off falls back to the saved session', artboardTitle(studio.el) === 'Last studio session', artboardTitle(studio.el));
  pass('studio: an unreadable hand-off says the artwork was not loaded', /could not be opened, so it was not loaded/.test(text(studio.el)), text(studio.el).slice(0, 160));
  await act(async () => studio.root.unmount()); studio.el.remove();
  sessionStorage.clear();
  localStorage.removeItem(KEY);
}

console.log(`\n${fails.length?'✗':'✓'} deep checks ${fails.length?`failed (${fails.length})`:'passed'}`);
if (fails.length) console.log('Failed checks:', fails.join(' | '));
await rm(dir,{recursive:true,force:true});
if (fails.length) process.exitCode=1;
