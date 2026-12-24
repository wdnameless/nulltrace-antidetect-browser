// Engine registry / updater for Fury (Chromium) and Camoucat (Firefox).
//
// The two engines publish installable archives on GitHub Releases. This module
// discovers the newest suitable asset for the host, verifies its SHA-256 when
// GitHub exposes one (or via Fury's SHA256SUMS), extracts into a versioned
// directory and records an update notification for the bell.
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { spawnSync } from 'child_process';
import fetch from 'node-fetch';
import AdmZip from 'adm-zip';
import { CHROMIUM_DIR } from '../config';
import { logger } from '../util/logger';
import { addNotification } from './notifications';
import {
  ENGINE_DEFINITIONS,
  ENGINE_IDS,
  type EngineId,
  compareEngineVersions,
  findEngineExecutable,
  getEngineRoot,
  getEngineVersionDir,
  getLatestInstalledEngine,
  platformKey,
  writeEngineMarker,
} from './engineLayout';

export interface EngineRelease {
  engineId: EngineId;
  version: string;
  tag: string;
  assetName: string;
  url: string;
  size: number;
  sha256?: string;
  releaseUrl: string;
  publishedAt?: string;
}

export interface EngineUpdateInfo {
  engineId: EngineId;
  label: string;
  platform: string;
  supported: boolean;
  installedVersion: string | null;
  latestVersion: string | null;
  updateAvailable: boolean;
  releaseUrl?: string;
  assetName?: string;
  assetSize?: number;
  publishedAt?: string;
  checkedAt: number;
  error?: string;
}

export interface EngineInstallProgress {
  running: boolean;
  engineId: EngineId;
  version: string;
  received: number;
  total: number;
  error?: string;
}

interface GhAsset {
  name?: string;
  size?: number;
  browser_download_url?: string;
  digest?: string | null;
}
interface GhRelease {
  tag_name?: string;
  html_url?: string;
  published_at?: string;
  prerelease?: boolean;
  draft?: boolean;
  assets?: GhAsset[];
}

const UA = 'antidetect-browser/engine-manager';
const RELEASE_CHECK: Record<EngineId, string> = {
  fury: 'https://api.github.com/repos/furyteamtop/fury-antidetect-browser/releases?per_page=10',
  camoucat: 'https://api.github.com/repos/daijro/camoucat/releases?per_page=10',
};

const lastChecks = new Map<EngineId, EngineUpdateInfo>();
const progress = new Map<EngineId, EngineInstallProgress>();
let checkTimer: NodeJS.Timeout | null = null;

function platform(): string {
  return platformKey();
}

function normalizedSha(digest: string | null | undefined): string | undefined {
  if (!digest) return undefined;
  const m = /^(?:sha256:)?([a-f0-9]{64})$/i.exec(digest.trim());
  return m ? m[1].toLowerCase() : undefined;
}

export function pickEngineRelease(
  engineId: EngineId,
  releases: GhRelease[],
  key: string = platform()
): EngineRelease | null {
  const def = ENGINE_DEFINITIONS[engineId];
  const assetSpec = def.assets[key];
  if (!assetSpec) return null;
  // The API is newest-first, but sort explicitly so a pinned/out-of-order list
  // cannot make an older build win. Camoucat publishes its whole 159 line as
  // prereleases, so prereleases are deliberately eligible.
  const ordered = [...releases]
    .filter((r) => !r.draft && typeof r.tag_name === 'string')
    .sort((a, b) => String(b.published_at ?? '').localeCompare(String(a.published_at ?? '')));
  for (const release of ordered) {
    const tag = String(release.tag_name ?? '');
    const version = tag.replace(/^v/i, '');
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const asset = assets.find(
      (a) =>
        typeof a.name === 'string' &&
        a.name.startsWith(assetSpec.prefix) &&
        a.name.endsWith(assetSpec.suffix)
    );
    if (!asset || !asset.name || !asset.browser_download_url) continue;
    // The version inside the asset name is authoritative: some tags carry a
    // build suffix (Fury) or a beta marker (Camoucat).
    const fromName = asset.name.slice(assetSpec.prefix.length, asset.name.length - assetSpec.suffix.length);
    const foundVersion = fromName.length > 0 ? fromName : version;
    if (!foundVersion) continue;
    return {
      engineId,
      version: foundVersion,
      tag,
      assetName: asset.name,
      url: asset.browser_download_url,
      size: typeof asset.size === 'number' ? asset.size : 0,
      sha256: normalizedSha(asset.digest),
      releaseUrl: release.html_url ?? def.releaseUrl,
      publishedAt: release.published_at,
    };
  }
  return null;
}

async function resolveFurySha(release: GhRelease, asset: GhAsset): Promise<string | undefined> {
  const direct = normalizedSha(asset.digest);
  if (direct) return direct;
  const sums = (release.assets ?? []).find((a) => a.name === 'SHA256SUMS' && a.browser_download_url);
  if (!sums?.browser_download_url || !asset.name) return undefined;
  try {
    const res = await fetch(sums.browser_download_url, { headers: { 'User-Agent': UA }, timeout: 15000 });
    if (!res.ok) return undefined;
    const text = await res.text();
    const line = text.split(/\r?\n/).find((l) => l.trim().endsWith(`  ${asset.name}`) || l.trim().endsWith(` *${asset.name}`));
    if (!line) return undefined;
    return normalizedSha(line.trim().split(/\s+/)[0]);
  } catch {
    return undefined;
  }
}

export async function fetchEngineRelease(engineId: EngineId): Promise<EngineRelease | null> {
  const key = platform();
  const res = await fetch(RELEASE_CHECK[engineId], {
    headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json' },
    timeout: 20000,
  });
  if (!res.ok) throw new Error(`GitHub releases HTTP ${res.status}`);
  const releases = (await res.json()) as GhRelease[];
  if (!Array.isArray(releases)) throw new Error('GitHub returned an unexpected releases payload');
  const picked = pickEngineRelease(engineId, releases, key);
  if (!picked) return null;
  const gh = releases.find((r) => r.tag_name === picked.tag);
  const asset = gh?.assets?.find((a) => a.name === picked.assetName);
  if (gh && asset) {
    picked.sha256 = await resolveFurySha(gh, asset);
  }
  return picked;
}

export function getEngineInstallProgress(engineId: EngineId): EngineInstallProgress | null {
  return progress.get(engineId) ?? null;
}

export function getInstalledEngineInfo(engineId: EngineId): {
  installedVersion: string | null;
  executablePath: string | null;
  dir: string | null;
} {
  const item = getLatestInstalledEngine(CHROMIUM_DIR, engineId);
  return {
    installedVersion: item?.version ?? null,
    executablePath: item?.executablePath ?? null,
    dir: item?.dir ?? null,
  };
}

export async function checkEngineUpdate(engineId: EngineId): Promise<EngineUpdateInfo> {
  const def = ENGINE_DEFINITIONS[engineId];
  const key = platform();
  const installed = getInstalledEngineInfo(engineId).installedVersion;
  const supported = Boolean(def.assets[key]);
  const base: EngineUpdateInfo = {
    engineId,
    label: def.label,
    platform: key,
    supported,
    installedVersion: installed,
    latestVersion: null,
    updateAvailable: false,
    checkedAt: Date.now(),
  };
  if (!supported) {
    lastChecks.set(engineId, base);
    return base;
  }
  try {
    const release = await fetchEngineRelease(engineId);
    if (!release) {
      const info = { ...base, error: 'no matching release asset for this platform' };
      lastChecks.set(engineId, info);
      return info;
    }
    const updateAvailable = !installed || compareEngineVersions(release.version, installed) > 0;
    const info: EngineUpdateInfo = {
      ...base,
      latestVersion: release.version,
      updateAvailable,
      releaseUrl: release.releaseUrl,
      assetName: release.assetName,
      assetSize: release.size,
      publishedAt: release.publishedAt,
    };
    lastChecks.set(engineId, info);
    return info;
  } catch (err) {
    const info: EngineUpdateInfo = {
      ...base,
      error: err instanceof Error ? err.message : String(err),
    };
    lastChecks.set(engineId, info);
    return info;
  }
}

export function getCachedEngineUpdate(engineId: EngineId): EngineUpdateInfo | null {
  return lastChecks.get(engineId) ?? null;
}

export function listEngineStatuses(): Array<EngineUpdateInfo & { executablePath: string | null; progress: EngineInstallProgress | null }> {
  return ENGINE_IDS.map((id) => {
    const def = ENGINE_DEFINITIONS[id];
    const installed = getInstalledEngineInfo(id);
    const cached = lastChecks.get(id);
    const key = platform();
    return {
      engineId: id,
      label: def.label,
      platform: key,
      supported: Boolean(def.assets[key]),
      installedVersion: installed.installedVersion,
      latestVersion: cached?.latestVersion ?? null,
      updateAvailable: cached?.updateAvailable ?? false,
      releaseUrl: cached?.releaseUrl ?? def.releaseUrl,
      assetName: cached?.assetName,
      assetSize: cached?.assetSize,
      publishedAt: cached?.publishedAt,
      checkedAt: cached?.checkedAt ?? 0,
      error: cached?.error,
      executablePath: installed.executablePath,
      progress: progress.get(id) ?? null,
    };
  });
}

function extractEngineArchive(engineId: EngineId, archive: string, target: string): void {
  const def = ENGINE_DEFINITIONS[engineId];
  const key = platform();
  const kind = def.assets[key]?.archive;
  if (kind === 'zip') {
    // Large archives (Camoucat is >1.7 GB) must be streamed by the host tool
    // rather than loaded into Node's heap. Windows and macOS ship bsdtar;
    // Linux normally has unzip. Fall back to AdmZip only when neither works.
    const tool = process.platform === 'linux' ? 'unzip' : 'tar';
    const args = process.platform === 'linux' ? ['-q', archive, '-d', target] : ['-xf', archive, '-C', target];
    const r = spawnSync(tool, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    if (!r.error && r.status === 0) return;
    const zip = new AdmZip(archive);
    zip.extractAllTo(target, true);
    return;
  }
  if (kind === 'tar.xz') {
    // Windows 10+, macOS and modern Linux all ship tar; bsdtar reads xz.
    const r = spawnSync('tar', ['-xJf', archive, '-C', target], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    if (r.error) throw new Error(`tar is required to unpack ${path.basename(archive)}: ${r.error.message}`);
    if (r.status !== 0) throw new Error(`tar failed (${r.status}): ${(r.stderr || '').trim()}`);
    return;
  }
  throw new Error(`unsupported engine archive type for ${engineId}`);
}

async function downloadFile(
  url: string,
  dest: string,
  engineId: EngineId,
  version: string,
  expectedSha: string | undefined,
  expectedSize: number
): Promise<void> {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA },
    redirect: 'follow',
    timeout: 30 * 60 * 1000,
  });
  if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status} ${res.statusText}`);
  const total = Number(res.headers.get('content-length')) || expectedSize || 0;
  const hash = crypto.createHash('sha256');
  let received = 0;
  const out = fs.createWriteStream(dest);
  progress.set(engineId, { running: true, engineId, version, received: 0, total });
  const { promise: written, resolve, reject } = Promise.withResolvers<void>();
  res.body!.on('data', (chunk: Buffer) => {
    received += chunk.length;
    hash.update(chunk);
    const ok = out.write(chunk);
    const cur = progress.get(engineId);
    if (cur) progress.set(engineId, { ...cur, received, total });
    if (!ok) {
      res.body!.pause();
      out.once('drain', () => res.body!.resume());
    }
  });
  res.body!.on('error', (err: Error) => reject(err));
  out.on('error', (err: Error) => reject(err));
  res.body!.on('end', () => { out.end(); });
  out.on('finish', () => resolve());
  await written;
  if (expectedSha && hash.digest('hex').toLowerCase() !== expectedSha.toLowerCase()) {
    throw new Error(`SHA-256 mismatch for ${path.basename(dest)}`);
  }
  if (expectedSize > 0 && received !== expectedSize) {
    throw new Error(`truncated download: received ${received} of ${expectedSize} bytes`);
  }
}

export async function installEngine(engineId: EngineId, desiredVersion?: string): Promise<EngineUpdateInfo> {
  const def = ENGINE_DEFINITIONS[engineId];
  const existing = progress.get(engineId);
  if (existing?.running) throw new Error(`${def.label} install is already running`);
  let release: EngineRelease | null = null;
  try {
    release = await fetchEngineRelease(engineId);
    if (!release) throw new Error(`No ${def.label} release asset for ${platform()}`);
    if (desiredVersion && release.version !== desiredVersion) {
      throw new Error(`Latest ${def.label} release is ${release.version}, not ${desiredVersion}`);
    }
    const installed = getInstalledEngineInfo(engineId);
    if (installed.installedVersion && compareEngineVersions(installed.installedVersion, release.version) >= 0) {
      const info = await checkEngineUpdate(engineId);
      progress.delete(engineId);
      return info;
    }
    if (!release.sha256) {
      throw new Error(`${def.label} asset has no SHA-256 digest; refusing an unverifiable core`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const version = release?.version ?? desiredVersion ?? 'unknown';
    progress.set(engineId, {
      running: false,
      engineId,
      version,
      received: 0,
      total: release?.size ?? 0,
      error: message,
    });
    addNotification({
      kind: 'engine-error',
      title: `${def.label} update failed`,
      body: message,
      dedupeKey: `engine-error:${engineId}:${version}:${message}`,
    });
    throw err;
  }
  if (!release) throw new Error(`No ${def.label} release asset for ${platform()}`);

  const root = getEngineRoot(CHROMIUM_DIR, engineId);
  fs.mkdirSync(root, { recursive: true });
  const versionDir = getEngineVersionDir(CHROMIUM_DIR, engineId, release.version);
  const archive = path.join(root, `.download-${engineId}-${Date.now()}.tmp`);
  const extractDir = path.join(root, `.extract-${engineId}-${Date.now()}`);
  progress.set(engineId, { running: true, engineId, version: release.version, received: 0, total: release.size });
  try {
    await downloadFile(release.url, archive, engineId, release.version, release.sha256, release.size);
    fs.rmSync(extractDir, { recursive: true, force: true });
    fs.mkdirSync(extractDir, { recursive: true });
    extractEngineArchive(engineId, archive, extractDir);
    const executable = findEngineExecutable(engineId, extractDir);
    if (!executable) throw new Error(`No ${def.label} executable found after extraction`);
    if (process.platform !== 'win32') {
      try { fs.chmodSync(executable, 0o755); } catch { /* best effort */ }
    }
    fs.rmSync(versionDir, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(versionDir), { recursive: true });
    fs.renameSync(extractDir, versionDir);
    writeEngineMarker(versionDir, engineId, release.version);
    const finalExe = findEngineExecutable(engineId, versionDir);
    if (!finalExe) throw new Error(`${def.label} installed but executable was not found in ${versionDir}`);
    progress.set(engineId, { running: false, engineId, version: release.version, received: release.size, total: release.size });
    addNotification({
      kind: 'engine-installed',
      title: `${def.label} ${release.version} installed`,
      body: `${def.label} is ready for ${def.family === 'chromium' ? 'Chromium' : 'Firefox'} profiles.`,
      dedupeKey: `engine-installed:${engineId}:${release.version}`,
      action: undefined,
    });
    addNotification({
      kind: 'update-log',
      title: `${def.label} core updated`,
      body: `Installed ${release.version} from GitHub Releases.`,
      dedupeKey: `update-log:${engineId}:${release.version}`,
      link: release.releaseUrl,
    });
    logger.info('engine installed', { engineId, version: release.version, executablePath: finalExe });
    return await checkEngineUpdate(engineId);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    progress.set(engineId, { running: false, engineId, version: release.version, received: 0, total: release.size, error: message });
    addNotification({
      kind: 'engine-error',
      title: `${def.label} update failed`,
      body: message,
      dedupeKey: `engine-error:${engineId}:${release.version}:${message}`,
    });
    throw err;
  } finally {
    try { fs.rmSync(archive, { force: true }); } catch { /* ignore */ }
    try { fs.rmSync(extractDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

export async function checkAllEngineUpdatesAndNotify(): Promise<EngineUpdateInfo[]> {
  const results: EngineUpdateInfo[] = [];
  for (const id of ENGINE_IDS) {
    const info = await checkEngineUpdate(id);
    results.push(info);
    if (!info.supported || info.error || !info.latestVersion) continue;
    const needsInstall = !info.installedVersion || info.updateAvailable;
    if (!needsInstall) continue;
    const def = ENGINE_DEFINITIONS[id];
    const title = info.installedVersion
      ? `${def.label} ${info.latestVersion} is available`
      : `${def.label} core is available`;
    const body = info.installedVersion
      ? `Installed ${info.installedVersion}; newest release is ${info.latestVersion}.`
      : `Install ${def.label} ${info.latestVersion} to use ${def.family === 'chromium' ? 'Chromium' : 'Firefox'} profiles.`;
    addNotification({
      kind: 'engine-update',
      title,
      body,
      dedupeKey: `engine-update:${id}:${info.latestVersion}`,
      action: { type: 'engine-install', engineId: id, version: info.latestVersion },
      link: info.releaseUrl,
    });
  }
  return results;
}

export function startEngineUpdater(): void {
  if (checkTimer) return;
  const tick = () => {
    void checkAllEngineUpdatesAndNotify().catch((err) => {
      logger.warn('engine update check failed', { error: err instanceof Error ? err.message : String(err) });
    });
  };
  // Let the service finish booting first; the timer is unref'd so it never
  // holds a CLI process open.
  const first = setTimeout(tick, 5000);
  first.unref?.();
  checkTimer = setInterval(tick, 6 * 60 * 60 * 1000);
  checkTimer.unref?.();
}

export function stopEngineUpdater(): void {
  if (!checkTimer) return;
  clearInterval(checkTimer);
  checkTimer = null;
}

/** Used by tests to inject a release list without the network. */
export function __setEngineReleaseForTest(engineId: EngineId, releases: GhRelease[]): EngineRelease | null {
  return pickEngineRelease(engineId, releases, platform());
}
