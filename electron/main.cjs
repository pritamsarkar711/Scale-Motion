'use strict';

/**
 * Scalmo: Electron main process.
 *
 * Security posture:
 *  - renderer is sandboxed, context isolated, no node integration
 *  - every privileged capability is an explicit, validated IPC channel
 *  - navigation and window creation are denied; https links open externally
 *  - model downloads are streamed and checksum-verified in the main process
 */

const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  shell,
  session,
  nativeTheme,
  powerMonitor,
  Menu,
  net,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const engine = require('./engine.cjs');

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);
const DEV_URL = process.env.VITE_DEV_SERVER_URL || 'http://127.0.0.1:5173';
const APP_ID = 'com.pritamsarkar.scalemotion';

app.setAppUserModelId(APP_ID);
if (process.platform === 'win32') app.setAppLogsPath();

const userData = app.getPath('userData');
const modelsRoot = path.join(userData, 'models');
const tmpRoot = path.join(userData, 'downloads');

const outputFoldersFile = path.join(userData, 'output-folders.json');
let allowedOutputFolders = null;

async function getAllowedOutputFolders() {
  if (allowedOutputFolders) return allowedOutputFolders;
  const folders = new Set();
  try {
    const parsed = JSON.parse(await fsp.readFile(outputFoldersFile, 'utf8'));
    if (Array.isArray(parsed)) {
      for (const folder of parsed) {
        if (typeof folder === 'string' && folder) folders.add(path.resolve(folder));
      }
    }
  } catch {
    /* No remembered folders yet. */
  }
  allowedOutputFolders = folders;
  return folders;
}

async function rememberOutputFolder(folder) {
  const folders = await getAllowedOutputFolders();
  const resolved = path.resolve(folder);
  if (folders.has(resolved)) return;
  folders.add(resolved);
  try {
    await fsp.writeFile(outputFoldersFile, JSON.stringify([...folders], null, 2), 'utf8');
  } catch {
    /* The folder still works for this session. */
  }
}

fs.mkdirSync(modelsRoot, { recursive: true });
fs.mkdirSync(tmpRoot, { recursive: true });

/** @type {BrowserWindow | null} */
let mainWindow = null;
const activeDownloads = new Map();

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

/**
 * Power facts for the performance governor.
 *
 * Chromium deprecated the Battery Status API and the packaged renderer cannot
 * count on it, so `powerMonitor` answers instead. It exposes the cable state
 * only — no percentage — and Windows documents just the AC transition event, so
 * the value is polled as well as pushed. A desktop machine without a battery
 * reports "plugged in" and the governor stays out of the way.
 */
function readPower() {
  try {
    return { onBattery: Boolean(powerMonitor.isOnBatteryPower()) };
  } catch {
    return { onBattery: false };
  }
}

/** @type {{ onBattery: boolean } | null} */
let lastPower = null;

function pushPower() {
  const state = readPower();
  if (lastPower && lastPower.onBattery === state.onBattery) return;
  lastPower = state;
  send('power:change', state);
}

/** Called once the app is ready; `powerMonitor` requires a live session. */
function watchPowerState() {
  pushPower();
  for (const event of ['on-ac', 'on-battery', 'resume', 'unlock-screen']) {
    try {
      powerMonitor.on(event, pushPower);
    } catch {
      /* Not every platform emits every transition. */
    }
  }
  const timer = setInterval(pushPower, 15000);
  timer.unref?.();
}

function safeName(value) {
  return String(value || '')
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .slice(0, 96);
}

function assertInsideModelRoot(target) {
  const resolved = path.resolve(target);
  if (!resolved.startsWith(path.resolve(modelsRoot) + path.sep)) {
    throw new Error('Path outside the model store');
  }
  return resolved;
}

async function sha256File(file) {
  const hash = crypto.createHash('sha256');
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', resolve);
    stream.on('error', reject);
  });
  return hash.digest('hex');
}

function bytesToUint8(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return new Uint8Array(value);
}

/* ------------------------------------------------------------------ */
/* window                                                              */
/* ------------------------------------------------------------------ */

function hardenWebContents(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    const allowed = isDev ? DEV_URL : pathToFileURL(path.join(__dirname, '..', 'dist', 'index.html')).href;
    if (!url.startsWith(allowed)) {
      event.preventDefault();
      if (/^https:\/\//i.test(url)) shell.openExternal(url);
    }
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
  // The studio owns its window title. A document title must never make the
  // desktop app look like a tab embedded inside another product.
  contents.on('page-title-updated', (event) => event.preventDefault());
  // A real right-click menu in every field, including the prompt boxes. Native
  // paste is what makes Ctrl+V and "Paste" work inside the desktop shell.
  contents.on('context-menu', (_event, params) => {
    const owner = BrowserWindow.fromWebContents(contents) ?? mainWindow ?? undefined;
    const template = [];
    if (params.isEditable) {
      template.push(
        { role: 'undo', enabled: params.editFlags.canUndo },
        { role: 'redo', enabled: params.editFlags.canRedo },
        { type: 'separator' },
        { role: 'cut', enabled: params.editFlags.canCut },
        { role: 'copy', enabled: params.editFlags.canCopy },
        { role: 'paste', enabled: params.editFlags.canPaste },
        { type: 'separator' },
        { role: 'selectAll', enabled: params.editFlags.canSelectAll },
      );
    } else if (params.selectionText && params.selectionText.trim()) {
      template.push({ role: 'copy' });
    } else {
      template.push(
        { role: 'copy', enabled: false },
        { role: 'paste', enabled: params.editFlags.canPaste },
      );
    }
    Menu.buildFromTemplate(template).popup({ window: owner });
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 620,
    show: false,
    backgroundColor: '#F6F6F4',
    title: 'Scalmo',
    autoHideMenuBar: true,
    // Windows draws the window buttons over our own top bar, so the native
    // "Scalmo" caption never appears a second time. macOS keeps its traffic
    // lights; Linux keeps its native frame and close button.
    ...(process.platform === 'win32'
      ? {
          titleBarStyle: 'hidden',
          titleBarOverlay: { color: '#F6F6F4', symbolColor: '#0E1113', height: 44 },
        }
      : process.platform === 'darwin'
        ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 18 } }
        : {}),
    icon: path.join(__dirname, '..', 'resources', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      autoplayPolicy: 'no-user-gesture-required',
      // Renders keep running when the window is hidden or another app is in
      // front; throttling here stalls rAF-based work and background jobs.
      backgroundThrottling: false,
    },
  });

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'File',
        submenu: [
          { role: 'quit' },
        ],
      },
      {
        label: 'Edit',
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
        ],
      },
      {
        label: 'View',
        submenu: [
          { role: 'reload' },
          { role: 'toggleDevTools' },
          { type: 'separator' },
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { type: 'separator' },
          { role: 'togglefullscreen' },
        ],
      },
    ]),
  );

  hardenWebContents(mainWindow.webContents);

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  if (isDev) {
    mainWindow.loadURL(DEV_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  return mainWindow;
}

/* ------------------------------------------------------------------ */
/* downloads                                                           */
/* ------------------------------------------------------------------ */

/**
 * Bytes the drive holding `dir` can still take, or null when the platform
 * cannot say. `bavail` rather than `bfree` so reserved blocks are not promised
 * to a model download the user would then watch fail.
 */
async function freeBytesFor(dir) {
  try {
    const stats = await fsp.statfs(dir);
    const block = stats.bsize || 1;
    return Number(stats.bavail) * Number(block);
  } catch {
    return null;
  }
}

async function downloadModel({ id, url, fileName, size, sha256, targetDir }) {
  const safeId = safeName(id);
  if (!safeId) throw new Error('Invalid model id');
  const host = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      throw new Error('Invalid model URL');
    }
  })();
  if (!/^https:\/\//i.test(url)) throw new Error('Models must be served over https');
  const destination = targetDir
    ? path.resolve(targetDir)
    : assertInsideModelRoot(path.join(modelsRoot, safeId));
  if (!destination.startsWith(path.resolve(userData))) throw new Error('Invalid download destination');
  const finalFileName = safeName(fileName || path.basename(new URL(url).pathname)) || 'model.onnx';
  const dest = path.join(destination, finalFileName);
  const part = path.join(tmpRoot, `${safeId}-${finalFileName}.part`);
  await fsp.mkdir(destination, { recursive: true });

  const onDisk = fs.existsSync(dest) ? fs.statSync(dest).size : 0;
  // The catalogue's sizeMB is the rounded figure the model host prints, so the
  // byte count derived from it is never exact, and an exact comparison made the
  // app push the whole file down the line again on every install. dest only ever
  // appears by renaming a finished download, so a close-enough size means it is
  // ours; a truncated file stays far enough away to be refetched.
  if (onDisk && (!size || Math.abs(onDisk - size) <= Math.max(onDisk, size) * 0.15)) {
    const digest = await sha256File(dest);
    if (!sha256 || digest === sha256.toLowerCase()) {
      send('models:progress', { id: safeId, status: 'complete', received: onDisk, total: onDisk, host });
      return { ok: true, path: dest, sha256: digest };
    }
    await fsp.rm(dest, { force: true });
  }

  const controller = new AbortController();
  activeDownloads.set(safeId, controller);
  let startAt = 0;
  try {
    startAt = fs.statSync(part).size;
  } catch {
    startAt = 0;
  }

  // A weights file that fills the drive mid-transfer loads as a corrupt model and
  // is worse to clean up than a refused install, so the remaining bytes are
  // checked against the drive before the first chunk is written.
  if (size) {
    const remaining = Math.max(0, size - startAt);
    const free = await freeBytesFor(destination);
    if (free !== null && free < remaining + 32 * 1024 * 1024) {
      activeDownloads.delete(safeId);
      throw new Error(
        `Not enough free space: ${(remaining / 1048576).toFixed(0)} MB is still needed and ${(free / 1048576).toFixed(0)} MB is free.`,
      );
    }
  }

  send('models:progress', { id: safeId, status: 'connecting', received: startAt, total: size || 0, host });

  let response;
  try {
    response = await net.fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: startAt > 0 ? { Range: `bytes=${startAt}-` } : {},
    });
  } catch (error) {
    activeDownloads.delete(safeId);
    if (controller.signal.aborted) {
      send('models:progress', { id: safeId, status: 'cancelled', received: startAt, total: size || 0, host });
      return { ok: false, cancelled: true };
    }
    throw new Error(`Download failed: ${error?.message || error}`);
  }

  if (!response.ok && response.status !== 206) {
    activeDownloads.delete(safeId);
    throw new Error(`Download failed with HTTP ${response.status}`);
  }

  if (response.status !== 206) startAt = 0;
  const lengthHeader = Number(response.headers.get('content-length') || 0);
  const total = size || (lengthHeader ? lengthHeader + startAt : 0);

  const stream = response.body;
  if (!stream) throw new Error('Empty response body');
  const out = fs.createWriteStream(part, { flags: startAt > 0 ? 'a' : 'w' });
  let received = startAt;
  let lastEmit = 0;

  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (controller.signal.aborted) throw new Error('cancelled');
      received += value.byteLength;
      if (!out.write(Buffer.from(value))) {
        await new Promise((resolve) => out.once('drain', resolve));
      }
      const now = Date.now();
      if (now - lastEmit > 120) {
        lastEmit = now;
        send('models:progress', {
          id: safeId,
          status: 'downloading',
          received,
          total,
          host,
          percent: total ? Math.round((received / total) * 100) : 0,
        });
      }
    }
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
  } catch (error) {
    out.destroy();
    activeDownloads.delete(safeId);
    if (controller.signal.aborted) {
      send('models:progress', { id: safeId, status: 'cancelled', received, total, host });
      return { ok: false, cancelled: true };
    }
    if (error?.code === 'ENOSPC') {
      await fsp.rm(part, { force: true });
      throw new Error('The drive filled up during the download. Free some space and try again.');
    }
    throw new Error(`Transfer interrupted: ${error?.message || error}`);
  }
  activeDownloads.delete(safeId);

  try {
    await fsp.rename(part, dest);
  } catch {
    await fsp.copyFile(part, dest);
    await fsp.rm(part, { force: true });
  }

  // The digest is recorded even when nothing was promised: it is what lets a
  // later read tell a silently truncated or edited weight file apart from the
  // copy this machine actually downloaded.
  const digest = await sha256File(dest);
  if (sha256 && digest !== sha256.toLowerCase()) {
    await fsp.rm(dest, { force: true });
    throw new Error('Checksum mismatch: the download was corrupted, please retry');
  }

  send('models:progress', { id: safeId, status: 'complete', received, total: total || received, host, percent: 100 });
  return { ok: true, path: dest, sha256: digest };
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

function registerIpc() {
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    name: app.getName(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    packaged: app.isPackaged,
    userData,
    modelsRoot,
    theme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
  }));

  ipcMain.handle('power:state', () => readPower());

  ipcMain.handle('app:open-external', async (_event, url) => {
    if (typeof url !== 'string' || !/^https:\/\//i.test(url)) return { ok: false };
    await shell.openExternal(url);
    return { ok: true };
  });

  ipcMain.handle('dialog:open', async (_event, options = {}) => {
    const filters = Array.isArray(options.filters) ? options.filters : [];
    const result = await dialog.showOpenDialog(mainWindow, {
      title: options.title || 'Open file',
      properties: options.multiple ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: filters.length ? filters : undefined,
    });
    if (result.canceled || !result.filePaths.length) return { canceled: true, files: [] };
    const files = [];
    for (const filePath of result.filePaths.slice(0, 60)) {
      const stat = await fsp.stat(filePath);
      if (stat.size > 4 * 1024 * 1024 * 1024) continue;
      files.push({
        path: filePath,
        name: path.basename(filePath),
        size: stat.size,
        bytes: new Uint8Array(await fsp.readFile(filePath)),
      });
    }
    return { canceled: false, files };
  });

  ipcMain.handle('dialog:choose-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose an output folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths.length) return { canceled: true };
    const folder = result.filePaths[0];
    await rememberOutputFolder(folder);
    return { canceled: false, path: folder, name: path.basename(folder) };
  });

  ipcMain.handle('file:save-to-folder', async (_event, { folder, name, bytes } = {}) => {
    try {
      const dir = path.resolve(String(folder || ''));
      const allowed = await getAllowedOutputFolders();
      if (!allowed.has(dir)) return { ok: false, error: 'Choose this output folder again.' };
      const info = await fsp.stat(dir).catch(() => null);
      if (!info?.isDirectory()) return { ok: false, error: 'Choose a valid output folder.' };
      const safe = safeName(name) || 'upscaled.png';
      const ext = path.extname(safe);
      const base = path.basename(safe, ext) || 'upscaled';
      let target = path.join(dir, safe);
      for (let index = 1; index < 1000; index++) {
        const exists = await fsp.stat(target).then(() => true).catch(() => false);
        if (!exists) break;
        target = path.join(dir, `${base} (${index})${ext}`);
      }
      if (!path.resolve(target).startsWith(dir + path.sep)) {
        return { ok: false, error: 'Invalid output file name.' };
      }
      await fsp.writeFile(target, Buffer.from(bytesToUint8(bytes)));
      return { ok: true, path: target, name: path.basename(target) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Could not write to that folder.' };
    }
  });

  ipcMain.handle('file:save', async (_event, { defaultName, bytes, filters } = {}) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Save export',
      defaultPath: path.join(app.getPath('downloads'), safeName(defaultName) || 'scale-motion-export'),
      filters: Array.isArray(filters) ? filters : undefined,
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    await fsp.writeFile(result.filePath, Buffer.from(bytesToUint8(bytes)));
    return { canceled: false, path: result.filePath, name: path.basename(result.filePath) };
  });

  ipcMain.handle('file:write-temp', async (_event, { name, bytes } = {}) => {
    const dir = path.join(app.getPath('temp'), 'scale-motion');
    await fsp.mkdir(dir, { recursive: true });
    const file = path.join(dir, `${Date.now()}-${safeName(name) || 'export.bin'}`);
    await fsp.writeFile(file, Buffer.from(bytesToUint8(bytes)));
    return { path: file };
  });

  ipcMain.handle('models:progress-snapshot', () => []);

  // Model weights are downloaded in one piece, so the renderer needs to know how
  // much room the drive actually has before it commits to a 400 MB download.
  ipcMain.handle('storage:free', async () => {
    const bytes = await freeBytesFor(modelsRoot);
    return { bytes, path: modelsRoot };
  });

  ipcMain.handle('models:list', async () => {
    const entries = await fsp.readdir(modelsRoot, { withFileTypes: true }).catch(() => []);
    const out = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(modelsRoot, entry.name);
      const manifestPath = path.join(dir, 'manifest.json');
      let manifest = null;
      try {
        manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf8'));
      } catch {
        manifest = null;
      }
      if (!manifest) continue;
      let bytes = 0;
      for (const file of await fsp.readdir(dir).catch(() => [])) {
        try {
          bytes += (await fsp.stat(path.join(dir, file))).size;
        } catch {
          /* ignore */
        }
      }
      out.push({ ...manifest, id: entry.name, installedBytes: bytes, dir });
    }
    return out;
  });

  ipcMain.handle('models:download', async (_event, payload = {}) => {
    try {
      const result = await downloadModel(payload);
      if (result.ok) {
        const dir = assertInsideModelRoot(path.join(modelsRoot, safeName(payload.id)));
        const manifest = {
          id: safeName(payload.id),
          fileName: result.path ? path.basename(result.path) : '',
          url: payload.url,
          sha256: result.sha256 || payload.sha256 || null,
          installedAt: new Date().toISOString(),
        };
        await fsp.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
      }
      return result;
    } catch (error) {
      send('models:progress', {
        id: String(payload.id || ''),
        status: 'error',
        error: String(error?.message || error),
        received: 0,
        total: Number(payload.size) || 0,
      });
      return { ok: false, error: String(error?.message || error) };
    }
  });

  ipcMain.handle('models:cancel', async (_event, id) => {
    const controller = activeDownloads.get(safeName(id));
    if (controller) controller.abort();
    return { ok: true };
  });

  ipcMain.handle('models:read', async (_event, { id, fileName } = {}) => {
    const dir = assertInsideModelRoot(path.join(modelsRoot, safeName(id)));
    const files = await fsp.readdir(dir).catch(() => []);
    const chosen =
      (fileName && files.includes(safeName(fileName)) ? safeName(fileName) : null) ||
      files.find((f) => /\.(onnx|ort|bin|tflite|param|pth)$/i.test(f));
    if (!chosen) throw new Error('Model file not found');
    const file = path.join(dir, chosen);
    let expected = null;
    try {
      const manifest = JSON.parse(await fsp.readFile(path.join(dir, 'manifest.json'), 'utf8'));
      if (typeof manifest?.sha256 === 'string' && manifest.sha256) expected = manifest.sha256.toLowerCase();
    } catch {
      /* A model installed before digests were recorded simply skips the check. */
    }
    if (expected && (await sha256File(file)) !== expected) {
      throw new Error(`"${safeName(id)}" no longer matches the copy that was installed. Remove it and install it again.`);
    }
    const bytes = new Uint8Array(await fsp.readFile(file));
    return { fileName: chosen, bytes };
  });

  ipcMain.handle('models:remove', async (_event, id) => {
    const dir = assertInsideModelRoot(path.join(modelsRoot, safeName(id)));
    await fsp.rm(dir, { recursive: true, force: true });
    return { ok: true };
  });

  ipcMain.handle('models:reveal', async () => {
    await shell.openPath(modelsRoot);
    return { ok: true };
  });

  ipcMain.handle('file:read', async (_event, { path: filePath } = {}) => {
    const resolved = path.resolve(String(filePath || ''));
    const allowedRoots = [path.join(app.getPath('temp'), 'scale-motion'), modelsRoot];
    if (!allowedRoots.some((root) => resolved.startsWith(path.resolve(root)))) {
      throw new Error('File is outside the permitted folders');
    }
    const bytes = new Uint8Array(await fsp.readFile(resolved));
    return { bytes, name: path.basename(resolved) };
  });

  ipcMain.handle('engine:list', () => engine.listEngines(userData));

  ipcMain.handle('engine:install', async (_event, { engineId, url } = {}) => {
    try {
      const manifest = await engine.installEngine({ engineId, url, root: userData });
      return { ok: true, manifest };
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
  });

  ipcMain.handle('engine:remove', async (_event, engineId) => {
    const dir = path.join(userData, 'engines', engine.safeId(engineId));
    await fsp.rm(dir, { recursive: true, force: true });
    return { ok: true };
  });

  ipcMain.handle('engine:model', async (_event, { engineId, modelName, files } = {}) => {
    try {
      const result = await engine.installEngineModel({
        root: userData,
        engineId,
        modelName,
        files,
        download: downloadModel,
      });
      return result;
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
  });

  ipcMain.handle('engine:run', async (_event, { engineId, modelName, inputBytes, inputName, scale, extraArgs } = {}) => {
    try {
      const manifest = await engine.engineManifest(userData, engineId);
      if (!manifest) return { ok: false, error: 'Engine pack is not installed' };
      const dir = path.join(app.getPath('temp'), 'scale-motion');
      await fsp.mkdir(dir, { recursive: true });
      const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const inputPath = path.join(dir, `in-${stamp}.png`);
      const outputPath = path.join(dir, `out-${stamp}.png`);
      await fsp.writeFile(inputPath, Buffer.from(bytesToUint8(inputBytes)));
      const args = ['-i', inputPath, '-o', outputPath, '-n', String(modelName || '')];
      if (scale) args.push('-s', String(scale));
      args.push('-f', 'png');
      if (Array.isArray(extraArgs)) args.push(...extraArgs.map(String).slice(0, 8));
      const result = await engine.runEnginePack({
        executable: manifest.executable,
        args,
        cwd: manifest.dir,
        onData: (text) => send('engine:log', { engineId, line: text }),
      });
      if (!result.ok) {
        await fsp.rm(inputPath, { force: true });
        return { ok: false, error: result.error };
      }
      const output = new Uint8Array(await fsp.readFile(outputPath));
      await fsp.rm(inputPath, { force: true });
      await fsp.rm(outputPath, { force: true });
      return { ok: true, bytes: output, name: inputName || 'engine-output.png' };
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
  });

  ipcMain.handle('window:focus', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    return { ok: true };
  });
}

/* ------------------------------------------------------------------ */
/* app lifecycle                                                       */
/* ------------------------------------------------------------------ */

/**
 * Update checks use the published GitHub release channel generated by
 * electron-builder. Failures are silent: an offline machine must never see a
 * modal it cannot resolve.
 *
 * The installer is about a hundred megabytes, so the download is offered rather
 * than started. `autoDownload` stays off until the user says yes.
 */
function setupUpdates() {
  if (!app.isPackaged || isDev) return;
  let autoUpdater;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch {
    return;
  }
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('error', () => undefined);
  autoUpdater.on('update-available', (info) => {
    const bytes = (info?.files ?? []).map((file) => file?.size).find((size) => Number(size) > 0);
    const about = bytes ? ` (${Math.round(bytes / 1048576)} MB)` : '';
    dialog
      .showMessageBox(mainWindow ?? undefined, {
        type: 'info',
        title: 'Update available',
        message: `Scalmo ${info.version} is available${about}.`,
        detail: 'Download it in the background? Scalmo keeps working either way.',
        buttons: ['Download', 'Later'],
        defaultId: 1,
        cancelId: 1,
      })
      .then(({ response }) => {
        if (response === 0) autoUpdater.downloadUpdate().catch(() => undefined);
      })
      .catch(() => undefined);
  });
  autoUpdater.on('update-downloaded', (info) => {
    dialog
      .showMessageBox(mainWindow ?? undefined, {
        type: 'info',
        title: 'Update ready',
        message: `Scalmo ${info.version} is ready to install.`,
        detail: 'Restart now to apply the update. Your projects and models stay untouched.',
        buttons: ['Restart now', 'Later'],
        defaultId: 0,
        cancelId: 1,
      })
      .then(({ response }) => {
        if (response === 0) autoUpdater.quitAndInstall();
      })
      .catch(() => undefined);
  });
  autoUpdater.checkForUpdates().catch(() => undefined);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen'].includes(permission));
    });
    session.defaultSession.setPermissionCheckHandler((_wc, permission) =>
      ['clipboard-read', 'clipboard-sanitized-write', 'fullscreen'].includes(permission),
    );

    // Cross-origin isolation enables multi-threaded WASM inference.
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Cross-Origin-Opener-Policy': ['same-origin'],
          'Cross-Origin-Embedder-Policy': ['credentialless'],
          'Cross-Origin-Resource-Policy': ['cross-origin'],
        },
      });
    });

    registerIpc();
    createWindow();
    setupUpdates();
    watchPowerState();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
