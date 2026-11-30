'use strict';

/**
 * Optional GPU engine packs (NCNN Vulkan binaries such as Real-ESRGAN and
 * Real-CUGAN). Packs are downloaded on demand, extracted into userData and run
 * as short-lived child processes. Nothing is bundled with the installer.
 */

const fsp = require('node:fs/promises');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { unzipSync } = require('fflate');

const EXE_NAMES = {
  'realesrgan-ncnn': 'realesrgan-ncnn-vulkan',
  'realcugan-ncnn': 'realcugan-ncnn-vulkan',
};

function safeId(value) {
  return String(value || '').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 64);
}

/** Recursively finds the engine executable inside an extracted pack. */
async function findExecutable(dir, expected) {
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    const entries = await fsp.readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (process.platform === 'win32') {
        if (entry.name.toLowerCase() === `${expected}.exe`) return full;
      } else if (entry.name === expected) {
        return full;
      }
    }
  }
  return null;
}

async function extractZip(buffer, targetDir) {
  const root = path.resolve(targetDir);
  const files = unzipSync(new Uint8Array(buffer));
  for (const [name, data] of Object.entries(files)) {
    if (name.endsWith('/') || name.includes('\0')) continue;
    const normalized = path.normalize(name).replace(/^([.]{2}[\\/])+/, '');
    const dest = path.resolve(root, normalized);
    // Containment must be checked on the resolved path: a prefix test lets
    // `/packs/engine-evil/x` pass for `/packs/engine`.
    const inside = path.relative(root, dest);
    if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) continue;
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, Buffer.from(data));
  }
}

async function ensureExecutable(file) {
  if (process.platform === 'win32') return;
  try {
    await fsp.chmod(file, 0o755);
    // macOS packs ship a quarantine flag; strip it when the tool is present.
    const { execFile } = require('node:child_process');
    execFile('xattr', ['-dr', 'com.apple.quarantine', path.dirname(file)], () => undefined);
  } catch {
    /* best effort */
  }
}

async function installEngine({ engineId, url, root }) {
  const id = safeId(engineId);
  if (!id) throw new Error('Invalid engine id');
  if (!/^https:\/\//i.test(url)) throw new Error('Engine packs must be served over https');
  const dir = path.join(root, 'engines', id);
  await fsp.rm(dir, { recursive: true, force: true });
  await fsp.mkdir(dir, { recursive: true });

  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`Engine download failed with HTTP ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  await extractZip(buffer, dir);

  const executable = await findExecutable(dir, EXE_NAMES[id] || id);
  if (!executable) throw new Error('The downloaded pack did not contain the expected executable');
  await ensureExecutable(executable);

  const manifest = { id, executable, installedAt: new Date().toISOString(), source: url };
  await fsp.writeFile(path.join(dir, 'scale-motion-engine.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

async function engineManifest(root, engineId) {
  const dir = path.join(root, 'engines', safeId(engineId));
  const file = path.join(dir, 'scale-motion-engine.json');
  try {
    const manifest = JSON.parse(await fsp.readFile(file, 'utf8'));
    if (!fs.existsSync(manifest.executable)) return null;
    return { ...manifest, dir };
  } catch {
    return null;
  }
}

async function listEngines(root) {
  const dir = path.join(root, 'engines');
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  const out = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const manifest = await engineManifest(root, entry.name);
    if (manifest) out.push(manifest);
  }
  return out;
}

/**
 * Installs .param/.bin model files into an engine's models folder and returns
 * the model name the engine expects.
 */
async function installEngineModel({ root, engineId, modelName, files, download }) {
  const manifest = await engineManifest(root, engineId);
  if (!manifest) throw new Error('Install the engine pack first');
  const modelsDir = path.join(manifest.dir, 'models');
  await fsp.mkdir(modelsDir, { recursive: true });
  const installed = [];
  for (const file of files || []) {
    const result = await download({
      id: `${safeId(engineId)}--${safeId(modelName)}`,
      url: file.url,
      fileName: file.fileName,
      size: file.size,
      targetDir: modelsDir,
    });
    if (!result.ok) return result;
    installed.push(file.fileName);
  }
  // The engine resolves models by base name, so both files must share it.
  return { ok: true, modelName, installed };
}

function runEnginePack({ executable, args, cwd, onData }) {
  return new Promise((resolve) => {
    const child = spawn(executable, args, {
      cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    let stdout = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      if (stdout.length > 8000) stdout = stdout.slice(-8000);
      onData?.(chunk.toString());
    });
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      stderr += text;
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
      onData?.(text);
    });
    child.on('error', (error) => resolve({ ok: false, error: String(error.message || error) }));
    child.on('close', (code) => {
      if (code === 0) resolve({ ok: true, stdout, stderr });
      else resolve({ ok: false, code, error: stderr.trim() || `Engine exited with code ${code}` });
    });
    return child;
  });
}

module.exports = {
  installEngine,
  engineManifest,
  listEngines,
  installEngineModel,
  runEnginePack,
  safeId,
  extractZip,
};
