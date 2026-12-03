// Drives the packaged-style Electron app (file:// origin) over CDP so Render
// bugs that only appear in the desktop build can be reproduced and verified.
//
//   node scripts/qa/app-drive.mjs <steps-file.mjs>
//
// A steps file default-exports an async function that receives `run(expression)`
// and returns anything JSON-serialisable.

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';

const require = createRequire(import.meta.url);
const electronBin = require('electron');
const port = 9333;
const stepsFile = process.argv[2];
if (!stepsFile) throw new Error('usage: node scripts/qa/app-drive.mjs <steps-file.mjs>');

const child = spawn(electronBin, ['.', `--remote-debugging-port=${port}`], {
  cwd: process.cwd(),
  stdio: ['ignore', 'pipe', 'pipe'],
});
const noise = [];
child.stdout.on('data', (chunk) => noise.push(String(chunk)));
child.stderr.on('data', (chunk) => noise.push(String(chunk)));

async function findTarget() {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await response.json();
      const pages = targets.filter((entry) => entry.type === 'page');
      const page =
        pages.find((entry) => /^file:.*index\.html/.test(entry.url)) ||
        pages.find((entry) => /index\.html/.test(entry.url));
      if (page) return page;
      if (pages.length) throw new Error(`no app page yet: ${pages.map((entry) => entry.url).join(', ')}`);
    } catch (error) {
      if (String(error).startsWith('no app page yet:')) console.log(String(error));
    }
    await delay(500);
  }
  throw new Error('the app window never exposed a CDP target');
}

const target = await findTarget();
console.log(JSON.stringify({ attached: { url: target.url, title: target.title, type: target.type } }));
const socket = new WebSocket(target.webSocketDebuggerUrl, { perMessageDeflate: false });
await new Promise((resolve, reject) => {
  socket.once('open', resolve);
  socket.once('error', reject);
});

let nextId = 1;
const waiting = new Map();
socket.on('message', (raw) => {
  const message = JSON.parse(String(raw));
  if (message.id && waiting.has(message.id)) {
    const settle = waiting.get(message.id);
    waiting.delete(message.id);
    settle(message);
  }
});

function send(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    waiting.set(id, (message) => (message.error ? reject(new Error(`${method}: ${message.error.message}`)) : resolve(message.result)));
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function run(expression) {
  const result = await send('Runtime.evaluate', {
    expression: `(async () => { ${expression} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    throw new Error(`page script failed: ${result.exceptionDetails.exception?.description || result.exceptionDetails.text}`);
  }
  return result.result.value;
}

await send('Runtime.enable');
await send('Page.enable');
await send('Log.enable').catch(() => {});

// Console output and uncaught errors are how a silent failure becomes visible;
// they are collected for every steps file and printed with the report.
const events = [];
socket.on('message', (raw) => {
  const message = JSON.parse(String(raw));
  if (!message.method) return;
  if (message.method === 'Runtime.consoleAPICalled') {
    const { type, args } = message.params;
    const text = (args || [])
      .map((entry) => entry.value ?? entry.description ?? entry.unserializableValue ?? '')
      .join(' ')
      .slice(0, 400);
    if (type === 'error' || type === 'warning') events.push({ kind: type, text });
  } else if (message.method === 'Runtime.exceptionThrown') {
    const details = message.params.exceptionDetails;
    events.push({ kind: 'exception', text: String(details.exception?.description || details.text).slice(0, 600) });
  } else if (message.method === 'Log.entryAdded') {
    const entry = message.params.entry;
    if (entry.level === 'error' || entry.level === 'warning') {
      events.push({ kind: `log:${entry.source}`, text: String(entry.text).slice(0, 400) });
    }
  }
});

// The window reports about:blank until dist/index.html has committed.
for (let attempt = 0; attempt < 60; attempt++) {
  const href = await run('return String(location.href);');
  if (/index\.html/.test(href) && href !== 'about:blank') break;
  await delay(500);
}

const moduleUrl = pathToFileURL(path.resolve(stepsFile)).href;
const steps = (await import(moduleUrl)).default;
try {
  const report = await steps(run, { delay, events });
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  console.log(JSON.stringify({ error: String(error && error.message || error), log: noise.join('').slice(-4000) }, null, 2));
} finally {
  const counts = events.reduce((acc, entry) => ({ ...acc, [entry.kind]: (acc[entry.kind] ?? 0) + 1 }), {});
  console.log(JSON.stringify({ pageEvents: { total: events.length, counts, last: events.slice(-12) } }, null, 2));
  socket.close();
  child.kill();
}
