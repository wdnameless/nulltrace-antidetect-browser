// Pure paths/probing for the two browser engines. No config or network import,
// so both `config.ts` (which locates an executable) and the updater can depend
// on it without closing an import cycle.
import * as fs from 'fs';
import * as path from 'path';

export type EngineId = 'fury' | 'camoucat';
export type EngineFamily = 'chromium' | 'firefox';

/** Chromium major version Fury's schema-v1 persona advertises. */
export const FURY_CHROME_MAJOR = 159;

export interface EngineDefinition {
  id: EngineId;
  label: string;
  family: EngineFamily;
  repo: string;
  /** Asset name template parameters: `{version}`, platform suffix comes from `assets`. */
  assets: Record<string, { prefix: string; suffix: string; archive: 'tar.xz' | 'zip' }>;
  releaseUrl: string;
}

export const ENGINE_DEFINITIONS: Record<EngineId, EngineDefinition> = {
  fury: {
    id: 'fury',
    label: 'Fury',
    family: 'chromium',
    repo: 'furyteamtop/fury-antidetect-browser',
    assets: {
      'win32-x64': { prefix: 'fury-core-', suffix: '-windows-x64.tar.xz', archive: 'tar.xz' },
      'darwin-arm64': { prefix: 'fury-core-', suffix: '-macos-arm64.tar.xz', archive: 'tar.xz' },
    },
    releaseUrl: 'https://github.com/furyteamtop/fury-antidetect-browser/releases',
  },
  camoucat: {
    id: 'camoucat',
    label: 'Camoucat',
    family: 'firefox',
    repo: 'daijro/camoucat',
    assets: {
      'win32-x64': { prefix: 'camoucat-', suffix: '-win.x86_64.zip', archive: 'zip' },
      'darwin-arm64': { prefix: 'camoucat-', suffix: '-mac.arm64.zip', archive: 'zip' },
      'darwin-x64': { prefix: 'camoucat-', suffix: '-mac.x86_64.zip', archive: 'zip' },
      'linux-x64': { prefix: 'camoucat-', suffix: '-lin.x86_64.zip', archive: 'zip' },
      'linux-arm64': { prefix: 'camoucat-', suffix: '-lin.arm64.zip', archive: 'zip' },
    },
    releaseUrl: 'https://github.com/daijro/camoucat/releases',
  },
};

export const ENGINE_IDS: EngineId[] = ['fury', 'camoucat'];

export function platformKey(platform: NodeJS.Platform = process.platform, arch: string = process.arch): string {
  const os = platform === 'win32' ? 'win32' : platform === 'darwin' ? 'darwin' : platform === 'linux' ? 'linux' : platform;
  const a = arch === 'ia32' ? 'x86' : arch;
  return `${os}-${a}`;
}

/** Newest-first ordering for the two version labels published upstream. */
export function compareEngineVersions(a: string, b: string): number {
  const tokenize = (v: string): Array<number | string> => {
    const clean = v.replace(/^v/i, '');
    const out: Array<number | string> = [];
    for (const part of clean.split(/[.\-+_]/)) {
      if (!part) continue;
      if (/^\d+$/.test(part)) out.push(Number(part));
      else out.push(part.toLowerCase());
    }
    return out;
  };
  const pa = tokenize(a);
  const pb = tokenize(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i];
    const y = pb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (typeof x === 'number' && typeof y === 'number') {
      if (x !== y) return x - y;
    } else if (typeof x === 'number') {
      return 1; // a release number is newer than a beta suffix at the same position
    } else if (typeof y === 'number') {
      return -1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

export function engineAssetName(engineId: EngineId, version: string, key: string = platformKey()): string | null {
  const asset = ENGINE_DEFINITIONS[engineId].assets[key];
  if (!asset) return null;
  return `${asset.prefix}${version}${asset.suffix}`;
}

export function engineVersionFromAsset(engineId: EngineId, name: string, key: string = platformKey()): string | null {
  const asset = ENGINE_DEFINITIONS[engineId].assets[key];
  if (!asset || !name.startsWith(asset.prefix) || !name.endsWith(asset.suffix)) return null;
  const version = name.slice(asset.prefix.length, name.length - asset.suffix.length);
  return version.length > 0 ? version : null;
}

export function getEngineRoot(chromiumDir: string, engineId: EngineId): string {
  return path.join(chromiumDir, 'engines', engineId);
}

export function getEngineVersionDir(chromiumDir: string, engineId: EngineId, version: string): string {
  return path.join(getEngineRoot(chromiumDir, engineId), version.replace(/[^A-Za-z0-9._-]/g, '_'));
}

export const ENGINE_VERSION_MARKER = '.engine-version.json';

export function writeEngineMarker(dir: string, engineId: EngineId, version: string): void {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, ENGINE_VERSION_MARKER),
      JSON.stringify({ engineId, version, installedAt: Date.now() }, null, 2),
      'utf8'
    );
  } catch { /* best effort */ }
}

export function readEngineMarker(dir: string): { engineId?: string; version?: string } | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, ENGINE_VERSION_MARKER), 'utf8'));
  } catch {
    return null;
  }
}

function isExecutableFile(file: string): boolean {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return false;
    if (process.platform === 'win32') return /\.(exe|cmd|bat)$/i.test(file);
    return true;
  } catch {
    return false;
  }
}

function executableScore(engineId: EngineId, file: string): number {
  const base = path.basename(file).toLowerCase();
  const norm = file.replace(/\\/g, '/').toLowerCase();
  if (engineId === 'fury') {
    if (norm.endsWith('/fury.app/contents/macos/fury')) return 100;
    if (norm.endsWith('/chromium.app/contents/macos/chromium')) return 90;
    if (base === 'fury.exe') return 100;
    if (base === 'chrome.exe') return 80;
  } else {
    if (base === 'camoucat.exe' || base === 'camoucat') return 100;
    if (norm.endsWith('.app/contents/macos/camoucat')) return 100;
    if (norm.endsWith('.app/contents/macos/firefox')) return 80;
    if (base === 'firefox' || base === 'firefox.exe') return 60;
  }
  return 0;
}

/** Recursively find the browser executable in an extracted engine directory. */
export function findEngineExecutable(engineId: EngineId, root: string, depth = 0): string | null {
  if (depth > 8 || !fs.existsSync(root)) return null;
  let best: { file: string; score: number } | null = null;
  const visit = (dir: string, level: number): void => {
    if (level > 8) return;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name === '__MACOSX' || entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full, level + 1);
      } else if (entry.isFile()) {
        const score = executableScore(engineId, full);
        if (score > 0 && isExecutableFile(full) && (!best || score > best.score)) {
          best = { file: full, score };
        }
      }
    }
  };
  visit(root, depth);
  return best ? (best as { file: string }).file : null;
}

export interface InstalledEngine {
  engineId: EngineId;
  version: string;
  dir: string;
  executablePath: string;
}

/** Find every installed version under `<chromiumDir>/engines/<id>/`. */
export function listInstalledEngines(chromiumDir: string, engineId: EngineId): InstalledEngine[] {
  const root = getEngineRoot(chromiumDir, engineId);
  if (!fs.existsSync(root)) return [];
  const out: InstalledEngine[] = [];
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return []; }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const dir = path.join(root, entry.name);
    const marker = readEngineMarker(dir);
    const version = marker?.version || entry.name;
    const exe = findEngineExecutable(engineId, dir);
    if (exe) out.push({ engineId, version, dir, executablePath: exe });
  }
  out.sort((a, b) => compareEngineVersions(b.version, a.version));
  return out;
}

export function getLatestInstalledEngine(chromiumDir: string, engineId: EngineId): InstalledEngine | null {
  return listInstalledEngines(chromiumDir, engineId)[0] ?? null;
}
