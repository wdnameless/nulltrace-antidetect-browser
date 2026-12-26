// Native Camoucat (Firefox) MaskConfig builder.
//
// Camoucat reads its identity from the chunked CAMOU_CONFIG_<n> environment
// variables and applies it in C++ — the page gets native values rather than
// JavaScript overrides. This builder maps the same NullTrace profile seed and
// fingerprint data that drive Fury's native persona onto Camoucat's documented
// properties.json contract, so a Firefox profile also launches with a real
// native identity and never needs the Chromium stealth extension.
import type { LaunchConfig } from '../profiles/profileManager';
import { EXTENDED_FINGERPRINT_CATALOG } from '../fingerprints/catalog';
import { deriveHardwareVector } from '../fingerprints/derivation';
import { resolveFontConfig } from '../fingerprints/fonts';
import { WEBGL_EXTENSIONS } from '../fingerprints/webglExtensions';
import { getSyntheticMediaDevices, getSyntheticVoicePool } from '../proxy/stealthNoise';

export interface CamoucatConfigContext {
  locale?: string;
  timezone?: string;
  firefoxMajor?: number;
}

export type CamoucatProfileInput = Partial<LaunchConfig> & { profileId: string };

const FIREFOX_FALLBACK_MAJOR = 159;
const WINDOWS_HOST_CHROME_DELTA = 88;
const MACOS_HOST_CHROME_DELTA = 52;

function validTimeZone(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return value;
  } catch {
    return undefined;
  }
}

/** Firefox UA matching the profile's claimed platform and the installed engine major. */
function firefoxUserAgent(platform: 'windows' | 'macos' | 'linux', major: number, explicit?: string): string {
  if (explicit && explicit.trim().length > 0) return explicit.trim();
  const rv = `${major}.0`;
  if (platform === 'macos') {
    return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:${rv}) Gecko/20100101 Firefox/${rv}`;
  }
  if (platform === 'linux') {
    return `Mozilla/5.0 (X11; Linux x86_64; rv:${rv}) Gecko/20100101 Firefox/${rv}`;
  }
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:${rv}) Gecko/20100101 Firefox/${rv}`;
}

function normalizeLogicalPlatform(raw: string | undefined): 'windows' | 'macos' | 'linux' {
  const value = (raw ?? 'windows').toLowerCase();
  if (value === 'macos' || value === 'ios') return 'macos';
  if (value === 'linux' || value === 'android') return 'linux';
  return 'windows';
}

function splitLocale(locale: string): { language: string; region: string } {
  const parts = locale.replace('_', '-').split('-');
  const language = parts[0] || 'en';
  const region = parts.slice(1).find((p) => /^[A-Za-z]{2}$/.test(p)) || (language === 'en' ? 'US' : '');
  return { language, region: region.toUpperCase() };
}

/** Builds the raw Camoucat config object (the thing CAMOU_CONFIG points to). */
export function buildCamoucatConfig(
  cfg: CamoucatProfileInput,
  ctx: CamoucatConfigContext = {}
): Record<string, unknown> {
  const seed = cfg.fingerprint?.seed ?? cfg.fingerprintSeed ?? 1;
  const hw = deriveHardwareVector(seed, EXTENDED_FINGERPRINT_CATALOG);
  const logicalPlatform = normalizeLogicalPlatform(cfg.stealth?.logicalPlatform ?? cfg.fingerprint?.platform);
  const mobile = cfg.stealth?.mobile ?? (logicalPlatform === 'linux' && (cfg.stealth?.logicalPlatform ?? '').toLowerCase() === 'android');

  const locale = ctx.locale || cfg.fingerprint?.lang || cfg.stealth?.locale || hw.locale || 'en-US';
  const { language, region } = splitLocale(locale);
  const timezone = validTimeZone(
    ctx.timezone || cfg.fingerprint?.timezone || cfg.proxyTimezone || cfg.timezone
  );
  const major = Number.isFinite(ctx.firefoxMajor) && (ctx.firefoxMajor as number) > 0
    ? Math.floor(ctx.firefoxMajor as number)
    : FIREFOX_FALLBACK_MAJOR;

  const fontCfg = resolveFontConfig({
    mobile,
    logicalPlatform,
    seed,
    fontList: cfg.stealth?.fontList,
  });

  const screenOverride = cfg.screenOverride;
  const emuScreen = cfg.deviceEmulation?.screen;
  const screen = screenOverride
    ?? (emuScreen ? { width: emuScreen.width, height: emuScreen.height } : undefined)
    ?? hw.screenResolution
    ?? { width: 1920, height: 1080 };
  const width = Math.max(640, Math.round(screen.width || 1920));
  const height = Math.max(480, Math.round(screen.height || 1080));
  const isMac = logicalPlatform === 'macos';
  const availHeight = Math.max(1, height - (isMac ? 25 : 40));
  const scale = !screenOverride && typeof emuScreen?.deviceScaleFactor === 'number' && emuScreen.deviceScaleFactor > 0
    ? emuScreen.deviceScaleFactor
    : hw.devicePixelRatio || 1;

  const platform = isMac ? 'MacIntel' : logicalPlatform === 'linux' ? 'Linux x86_64' : 'Win32';
  const oscpu = isMac ? 'Intel Mac OS X 10.15' : logicalPlatform === 'linux' ? 'Linux x86_64' : 'Windows NT 10.0; Win64; x64';
  // Firefox derives navigator.appVersion from the platform/UA: leaving the
  // host value would leak the host OS when the persona claims another one.
  const appVersion = isMac ? '5.0 (Macintosh)' : logicalPlatform === 'linux' ? '5.0 (X11)' : '5.0 (Windows)';
  const ua = firefoxUserAgent(logicalPlatform, major, cfg.userAgent);
  const cores = Math.max(2, Math.round(cfg.stealth?.hardwareConcurrency ?? cfg.fingerprint?.hardwareConcurrency ?? hw.cpuCores ?? 8));
  const maxTouch = Math.max(0, Math.round(cfg.deviceEmulation?.maxTouchPoints ?? cfg.stealth?.maxTouchPoints ?? 0));

  const voices = getSyntheticVoicePool(
    logicalPlatform,
    locale
  ).map((v) => ({
    name: v.name,
    lang: v.lang,
    voiceUri: v.voiceURI,
    isDefault: v.default,
    isLocalService: v.localService,
  }));
  const media = getSyntheticMediaDevices(seed, mobile);
  const countKind = (kind: 'audioinput' | 'audiooutput' | 'videoinput') =>
    media.filter((device) => device.kind === kind).length;

  const vendor = cfg.stealth?.webglVendor || hw.gpuVendor || 'Google Inc. (ANGLE)';
  const renderer = cfg.stealth?.webglRenderer || hw.gpuRenderer || 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))';

  const config: Record<string, unknown> = {
    'navigator.userAgent': ua,
    'navigator.platform': platform,
    'navigator.oscpu': oscpu,
    'navigator.appVersion': appVersion,
    'navigator.language': locale,
    'navigator.hardwareConcurrency': cores,
    'navigator.maxTouchPoints': maxTouch,
    'locale:language': language,
    'locale:region': region,
    'headers.Accept-Language': `${locale},${language};q=0.9`,
    'headers.User-Agent': ua,
    'screen.width': width,
    'screen.height': height,
    'screen.availWidth': width,
    'screen.availHeight': availHeight,
    'screen.availLeft': 0,
    'screen.availTop': isMac ? 25 : 0,
    'screen.colorDepth': hw.colorDepth || 24,
    'screen.pixelDepth': hw.colorDepth || 24,
    'window.innerWidth': width,
    'window.innerHeight': Math.max(240, height - (isMac ? MACOS_HOST_CHROME_DELTA : WINDOWS_HOST_CHROME_DELTA)),
    'window.outerWidth': width,
    'window.outerHeight': height,
    'window.devicePixelRatio': scale,
    fonts: fontCfg.inventory,
    'webGl:vendor': vendor,
    'webGl:renderer': renderer,
    'webGl:supportedExtensions': WEBGL_EXTENSIONS,
    'webGl2:supportedExtensions': WEBGL_EXTENSIONS,
    'mediaDevices:enabled': true,
    'mediaDevices:micros': countKind('audioinput'),
    'mediaDevices:webcams': countKind('videoinput'),
    'mediaDevices:speakers': countKind('audiooutput'),
  };

  if (timezone) config.timezone = timezone;
  if (voices.length > 0) config.voices = voices;
  if (cfg.geolocation) {
    config['geolocation:latitude'] = cfg.geolocation.latitude;
    config['geolocation:longitude'] = cfg.geolocation.longitude;
    config['geolocation:accuracy'] = cfg.geolocation.accuracy ?? 20000;
  }
  if (mobile) config['input:windowsKeyboard'] = false;

  return config;
}

/**
 * Encodes a Camoucat config into the chunked environment variables its
 * camoucat.cfg / MaskConfig reads at startup. Chunk sizes follow the upstream
 * driver (2047 code points on Windows, 32767 elsewhere). Any pre-existing
 * CAMOU_CONFIG_* keys are replaced so an inherited environment cannot splice a
 * stale persona into this launch.
 */
export function buildCamoucatEnv(
  config: Record<string, unknown>,
  baseEnv: NodeJS.ProcessEnv = process.env,
  osName: NodeJS.Platform = process.platform
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (typeof value === 'string' && !key.startsWith('CAMOU_CONFIG_')) env[key] = value;
  }
  const json = JSON.stringify(config);
  const chunkSize = osName === 'win32' ? 2047 : 32767;
  const codePoints = Array.from(json);
  for (let offset = 0, index = 1; offset < codePoints.length; offset += chunkSize, index += 1) {
    env[`CAMOU_CONFIG_${index}`] = codePoints.slice(offset, offset + chunkSize).join('');
  }
  return env;
}
