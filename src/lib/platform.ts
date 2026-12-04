/**
 * Platform bridge.
 *
 * The renderer is written once and runs in two hosts: the packaged Electron
 * desktop shell (privileged capabilities over IPC) and a plain browser tab
 * (used for design review and the web preview). Everything degrades
 * explicitly instead of silently failing.
 */

export interface BridgeFile {
  path?: string;
  name: string;
  size: number;
  bytes: Uint8Array;
}

export interface AppInfo {
  version: string;
  name: string;
  platform: string;
  arch: string;
  electron: string;
  chrome: string;
  node: string;
  packaged: boolean;
  userData: string;
  modelsRoot: string;
}

export interface ModelProgress {
  id: string;
  status: 'connecting' | 'downloading' | 'complete' | 'cancelled' | 'error';
  received: number;
  total: number;
  percent?: number;
  host?: string;
  error?: string;
}

export interface InstalledModelRecord {
  id: string;
  fileName: string;
  url: string;
  sha256: string | null;
  installedAt: string;
  installedBytes: number;
  dir?: string;
}

export interface DesktopBridge {
  isDesktop: boolean;
  platform: string;
  versions: { electron: string; chrome: string };
  info: () => Promise<AppInfo>;
  openExternal: (url: string) => Promise<{ ok: boolean }>;
  openFiles: (options: {
    title?: string;
    multiple?: boolean;
    filters?: { name: string; extensions: string[] }[];
  }) => Promise<{ canceled: boolean; files: BridgeFile[] }>;
  chooseFolder: () => Promise<{ canceled: boolean; path?: string; name?: string }>;
  saveFileToFolder: (payload: {
    folder: string;
    name: string;
    bytes: Uint8Array;
  }) => Promise<{ ok: boolean; path?: string; name?: string; error?: string }>;
  saveFile: (payload: {
    defaultName: string;
    bytes: Uint8Array;
    filters?: { name: string; extensions: string[] }[];
  }) => Promise<{ canceled: boolean; path?: string; name?: string }>;
  writeTemp: (payload: { name: string; bytes: Uint8Array }) => Promise<{ path: string }>;
  readFile: (payload: { path: string }) => Promise<{ bytes: Uint8Array; name: string }>;
  engines: {
    list: () => Promise<{ id: string; executable: string; dir: string; installedAt: string }[]>;
    install: (payload: { engineId: string; url: string }) => Promise<{ ok: boolean; error?: string }>;
    remove: (id: string) => Promise<{ ok: boolean }>;
    installModel: (payload: {
      engineId: string;
      modelName: string;
      files: { url: string; fileName: string; size?: number }[];
    }) => Promise<{ ok: boolean; error?: string }>;
    run: (payload: {
      engineId: string;
      modelName: string;
      inputBytes: Uint8Array;
      inputName?: string;
      scale?: number;
      extraArgs?: string[];
    }) => Promise<{ ok: boolean; bytes?: Uint8Array; error?: string }>;
    onLog: (handler: (event: { engineId: string; line: string }) => void) => () => void;
  };
  models: {
    list: () => Promise<InstalledModelRecord[]>;
    download: (payload: {
      id: string;
      url: string;
      fileName: string;
      size?: number;
      sha256?: string;
    }) => Promise<{ ok: boolean; path?: string; error?: string; cancelled?: boolean }>;
    cancel: (id: string) => Promise<{ ok: boolean }>;
    read: (payload: { id: string; fileName?: string }) => Promise<{ fileName: string; bytes: Uint8Array }>;
    remove: (id: string) => Promise<{ ok: boolean }>;
    reveal: () => Promise<{ ok: boolean }>;
    onProgress: (handler: (event: ModelProgress) => void) => () => void;
  };
  storage: {
    free: () => Promise<{ bytes: number | null; path: string }>;
  };
  power: {
    get: () => Promise<{ onBattery: boolean }>;
    onChange: (handler: (state: { onBattery: boolean }) => void) => () => void;
  };
  focusWindow: () => Promise<{ ok: boolean }>;
}

/**
 * Bytes the model drive can still take, or null when the platform cannot say.
 * Downloads are refused before they start if the weights would not fit, because a
 * half-written 400 MB model is worse than a declined one.
 */
export async function freeDiskBytes(): Promise<number | null> {
  if (!desktop) return null;
  try {
    const info = await desktop.storage.free();
    return typeof info?.bytes === 'number' && info.bytes > 0 ? info.bytes : null;
  } catch {
    return null;
  }
}

const globalRef = globalThis as unknown as { scaleMotion?: DesktopBridge };

export const desktop: DesktopBridge | null = globalRef.scaleMotion?.isDesktop ? globalRef.scaleMotion : null;
export const isDesktop = Boolean(desktop);

export async function getAppInfo(): Promise<AppInfo> {
  if (desktop) return desktop.info();
  return {
    version: __APP_VERSION__,
    name: 'Scalmo',
    platform: navigator.platform || 'web',
    arch: 'web',
    electron: 'n/a',
    chrome: navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1] ?? 'n/a',
    node: 'n/a',
    packaged: false,
    userData: 'n/a',
    modelsRoot: 'IndexedDB · browser sandbox',
  };
}

export async function openExternal(url: string): Promise<void> {
  if (desktop) {
    await desktop.openExternal(url);
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export interface PickedFile {
  name: string;
  size: number;
  mime: string;
  path?: string;
  bytes: Uint8Array;
  file: File;
}

function guessMime(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    bmp: 'image/bmp',
    avif: 'image/avif',
    tif: 'image/tiff',
    tiff: 'image/tiff',
    svg: 'image/svg+xml',
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
    mkv: 'video/x-matroska',
    html: 'text/html',
    htm: 'text/html',
    eps: 'application/postscript',
    ai: 'application/postscript',
    txt: 'text/plain',
    json: 'application/json',
  };
  return map[ext] || 'application/octet-stream';
}

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'tif', 'tiff'];

/** Opens the native dialog when available, otherwise a browser file input. */
export async function pickFiles(options: {
  multiple?: boolean;
  accept?: string;
  title?: string;
}): Promise<PickedFile[]> {
  if (desktop) {
    const result = await desktop.openFiles({
      multiple: options.multiple,
      title: options.title,
      filters: options.accept
        ? [{ name: 'Supported files', extensions: options.accept.split(',').map((a) => a.trim().replace(/^\./, '')) }]
        : undefined,
    });
    if (result.canceled) return [];
    return Promise.all(
      result.files.map(async (f) => {
        const file = new File([f.bytes as BlobPart], f.name, { type: guessMime(f.name) });
        return { name: f.name, size: f.size, mime: guessMime(f.name), path: f.path, bytes: f.bytes, file };
      }),
    );
  }

  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = options.accept || '';
    input.multiple = Boolean(options.multiple);
    input.style.display = 'none';
    document.body.appendChild(input);
    input.addEventListener(
      'change',
      async () => {
        const files = Array.from(input.files || []);
        const picked = await Promise.all(
          files.map(async (file) => ({
            name: file.name,
            size: file.size,
            mime: file.type || guessMime(file.name),
            bytes: new Uint8Array(await file.arrayBuffer()),
            file,
          })),
        );
        input.remove();
        resolve(picked);
      },
      { once: true },
    );
    input.addEventListener('cancel', () => {
      input.remove();
      resolve([]);
    });
    input.click();
  });
}

export async function saveBlob(
  blob: Blob,
  defaultName: string,
  filters?: { name: string; extensions: string[] }[],
): Promise<{ canceled: boolean; path?: string; name?: string }> {
  if (desktop) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return desktop.saveFile({ defaultName, bytes, filters });
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = defaultName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { canceled: false, name: defaultName };
}

export async function saveBytes(
  bytes: Uint8Array,
  defaultName: string,
  filters?: { name: string; extensions: string[] }[],
): Promise<{ canceled: boolean; path?: string; name?: string }> {
  const blob = new Blob([bytes as BlobPart], { type: guessMime(defaultName) });
  return saveBlob(blob, defaultName, filters);
}

export function extensionOf(name: string): string {
  return (name.split('.').pop() || '').toLowerCase();
}

export function isImageFile(name: string, type?: string): boolean {
  if (type?.startsWith('image/')) return true;
  return IMAGE_EXT.includes(extensionOf(name));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** index;
  return `${value >= 100 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0 s';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
