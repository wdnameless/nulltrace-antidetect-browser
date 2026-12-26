// Fury core configuration and carrier.
//
// Fury reads a JSON persona through an inherited file (Unix fd / Windows
// HANDLE), never through argv, and reads all of it once at startup. The builder
// below maps our existing fingerprint/profile settings onto Fury's documented
// schema-version-1 contract. The Windows branch uses a tiny PowerShell/C#
// CreateProcess helper because Node cannot expose a raw Win32 HANDLE value to
// the child's command line.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { spawn, type ChildProcess } from 'child_process';
import type { LaunchConfig } from '../profiles/profileManager';
import { EXTENDED_FINGERPRINT_CATALOG } from '../fingerprints/catalog';
import { deriveHardwareVector } from '../fingerprints/derivation';
import { resolveFontConfig } from '../fingerprints/fonts';
import { WEBGL_EXTENSIONS } from '../fingerprints/webglExtensions';
import { getSyntheticMediaDevices, getSyntheticVoicePool } from '../proxy/stealthNoise';
import type { LogicalPlatform } from '../proxy/stealthInjection';
import { FURY_CHROME_MAJOR } from '../engines/engineLayout';

const CHROME_MAJOR = FURY_CHROME_MAJOR;
const CHROME_FULL_VERSION = '159.0.0.0';

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const v = value.trim();
    if (!v || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

function normalizeMemoryGb(value: number | undefined): number {
  const n = Number.isFinite(value) ? Number(value) : 8;
  if (n >= 8) return 8;
  if (n >= 4) return 4;
  if (n >= 2) return 2;
  return 1;
}

function buildBrands(full: boolean, fullVersion: string): string[] {
  const version = full ? fullVersion : String(CHROME_MAJOR);
  // Matches Chrome's three-entry UA brand list, including a GREASE entry.
  return [`Not?A_Brand/${full ? '99.0.0.0' : '99'}`, `Chromium/${version}`, `Google Chrome/${version}`];
}

/** Build the schema-version-1 JSON Fury's core reads. */
export function buildFuryCoreConfig(
  cfg: LaunchConfig,
  ctx: { timezone?: string; locale?: string } = {}
): Record<string, unknown> {
  const hw = deriveHardwareVector(cfg.fingerprintSeed || cfg.fingerprint?.seed || 1, EXTENDED_FINGERPRINT_CATALOG);
  const logical = (cfg.stealth?.logicalPlatform || cfg.fingerprint?.platform || 'windows').toLowerCase();
  const logicalPlatform: LogicalPlatform =
    logical === 'macos' || logical === 'linux' || logical === 'android' || logical === 'ios'
      ? logical
      : 'windows';
  const isMac = logicalPlatform === 'macos' || logicalPlatform === 'ios';
  const isLinux = logicalPlatform === 'linux';
  const isMobile = cfg.stealth?.mobile ?? (logicalPlatform === 'android' || logicalPlatform === 'ios');
  const fontCfg = resolveFontConfig({
    mobile: isMobile,
    logicalPlatform,
    seed: cfg.fingerprintSeed || cfg.fingerprint?.seed,
    fontList: cfg.stealth?.fontList,
  });
  const platformName = isLinux ? 'Linux' : isMac ? 'macOS' : 'Windows';
  const navigatorPlatform = isLinux ? 'Linux x86_64' : isMac ? 'MacIntel' : 'Win32';
  const chPlatform = isLinux ? 'Linux' : isMac ? 'macOS' : 'Windows';
  const chArch = isMac ? 'arm' : 'x86';
  const screen = cfg.screenOverride
    ?? cfg.deviceEmulation?.screen
    ?? hw.screenResolution ?? { width: 1920, height: 1080 };
  const width = Math.max(640, Math.round(screen.width || 1920));
  const height = Math.max(480, Math.round(screen.height || 1080));
  const scale = !cfg.screenOverride && typeof cfg.deviceEmulation?.screen?.deviceScaleFactor === 'number' && cfg.deviceEmulation.screen.deviceScaleFactor > 0
    ? cfg.deviceEmulation.screen.deviceScaleFactor
    : (hw.devicePixelRatio || 1);
  const locale = ctx.locale || cfg.fingerprint?.lang || cfg.stealth?.locale || hw.locale || 'en-US';
  const languageTags = uniqueStrings([locale, locale.split('-')[0], 'en-US', 'en']);
  const timezone = ctx.timezone || cfg.fingerprint?.timezone || cfg.proxyTimezone || cfg.timezone || 'UTC';
  const cores = Math.max(2, Math.round(cfg.stealth?.hardwareConcurrency ?? cfg.fingerprint?.hardwareConcurrency ?? hw.cpuCores ?? 8));
  const memory = normalizeMemoryGb(cfg.stealth?.deviceMemory ?? hw.ramGB ?? 8);
  const maxTouch = Math.max(0, Math.round(cfg.deviceEmulation?.maxTouchPoints ?? cfg.stealth?.maxTouchPoints ?? 0));
  const ua = cfg.userAgent || cfg.stealth?.ua || (isMac
    ? `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_FULL_VERSION} Safari/537.36`
    : isLinux
      ? `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_FULL_VERSION} Safari/537.36`
      : `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_FULL_VERSION} Safari/537.36`);
  const vendor = cfg.stealth?.webglVendor || hw.gpuVendor || 'Google Inc. (ANGLE)';
  const renderer = cfg.stealth?.webglRenderer || hw.gpuRenderer || 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))';
  const voicePool = getSyntheticVoicePool(logicalPlatform, locale);
  const voiceConfig = isMobile
    ? { androidVoices: [locale.replace('-', '_')] }
    : { voices: voicePool.map((voice) => voice.name) };
  const mediaDevices = getSyntheticMediaDevices(cfg.fingerprintSeed || cfg.fingerprint?.seed || 1, isMobile);
  const mediaCount = (kind: 'audioinput' | 'audiooutput' | 'videoinput') =>
    mediaDevices.filter((device) => device.kind === kind).length;
  const scrollbar = isMac ? 0 : 15;
  const chromeDelta = isMac ? 52 : 88;
  const availHeight = Math.max(1, height - (isMac ? 25 : 40));
  const plugins = {
    headless: cfg.headless === true,
    hideTraces: true,
  };
  const config: Record<string, unknown> = {
    schema_version: 1,
    navigator: {
      userAgent: ua,
      platform: navigatorPlatform,
      languages: languageTags,
      hardwareConcurrency: cores,
      deviceMemory: memory,
      maxTouchPoints: maxTouch,
    },
    clientHints: {
      brands: buildBrands(false, CHROME_FULL_VERSION),
      fullVersionList: buildBrands(true, CHROME_FULL_VERSION),
      platform: chPlatform,
      platformVersion: isLinux ? '6.8.0' : isMac ? '15.0.0' : '15.0.0',
      architecture: chArch,
      bitness: '64',
      model: cfg.stealth?.model ?? '',
      mobile: isMobile,
      wow64: false,
      fullVersion: CHROME_FULL_VERSION,
      formFactors: ['Desktop'],
    },
    screen: {
      width, height, availWidth: width, availHeight, availLeft: 0,
      availTop: isMac ? 25 : 0,
      colorDepth: hw.colorDepth || 24,
      devicePixelRatio: scale,
      chromeHeightDelta: chromeDelta,
      chromeWidthDelta: 0,
      scrollbarWidth: scrollbar,
    },
    gpu: {
      webglParams: {
        MAX_TEXTURE_SIZE: 16384,
        MAX_RENDERBUFFER_SIZE: 16384,
        MAX_CUBE_MAP_TEXTURE_SIZE: 16384,
        MAX_TEXTURE_IMAGE_UNITS: 16,
        MAX_VERTEX_TEXTURE_IMAGE_UNITS: 16,
        MAX_COMBINED_TEXTURE_IMAGE_UNITS: 32,
        MAX_VERTEX_ATTRIBS: 16,
        MAX_VERTEX_UNIFORM_VECTORS: 4096,
        MAX_FRAGMENT_UNIFORM_VECTORS: 1024,
        MAX_VARYING_VECTORS: 30,
        VENDOR: 'WebKit',
        RENDERER: 'WebKit WebGL',
        UNMASKED_VENDOR_WEBGL: vendor,
        UNMASKED_RENDERER_WEBGL: renderer,
        MAX_VIEWPORT_DIMS: '32767,32767',
        ALIASED_LINE_WIDTH_RANGE: '1,1',
        ALIASED_POINT_SIZE_RANGE: '1,1024',
      },
      webglExtensions: WEBGL_EXTENSIONS,
      noWebgpuAdapter: true,
    },
    audio: { sampleRate: 48000, baseLatency: 0.01, outputLatency: 0.02 },
    speech: voiceConfig,
    mediaDevices: {
      audioInputCount: mediaCount('audioinput'),
      audioOutputCount: mediaCount('audiooutput'),
      videoInputCount: mediaCount('videoinput'),
    },
    // Fury treats a PRESENT `fontsHidden` as a blocklist that wins over `fonts`.
    // Passing [] disabled the allowlist and leaked the host's entire font set into
    // canvas enumeration; passing the resolved wrong-OS list keeps the host's real
    // platform fonts (e.g. full Windows set on a Windows host) while removing fonts
    // a claimed platform cannot have.
    fonts: fontCfg.inventory,
    fontsHidden: fontCfg.hiddenHostFonts,
    netinfo: { downlink: 10, effectiveType: '4g', rtt: 50, saveData: false },
    locale: { timezone, locale },
    noise: {
      canvasSeed: cfg.fingerprintSeed || cfg.fingerprint?.seed || 1,
      audioSeed: (cfg.fingerprintSeed || cfg.fingerprint?.seed || 1) + 1,
      clientRects: 'real',
      deviceIdSalt: (cfg.fingerprintSeed || cfg.fingerprint?.seed || 1) + 2,
    },
    permissions: { notifications: 'prompt', geolocation: 'prompt' },
    engine: { jsHeapSizeLimit: memory >= 8 ? 4294705152 : memory >= 4 ? 2147483648 : 1073741824 },
    automation: plugins,
    webrtc: {
      ipHandlingPolicy: cfg.webrtc_policy === 'proxy' || cfg.webrtc_policy === 'disable_non_proxied_udp'
        ? cfg.webrtc_policy
        : 'disable_non_proxied_udp',
    },
    battery: { charging: true, level: 1.0, chargingTime: 0.0, dischargingTime: -1.0 },
    window: { profileName: cfg.profileName || `Profile ${cfg.profileId}` },
  };
  if (cfg.geolocation) {
    config.geolocation = {
      latitude: cfg.geolocation.latitude,
      longitude: cfg.geolocation.longitude,
      accuracy: cfg.geolocation.accuracy ?? 20000,
    };
  }
  return config;
}

export function resolveBrandWindowIcon(): string | null {
  const resources = process.env.ANTIDETECT_TARGET_RESOURCES_DIR;
  const candidates: Array<string | undefined> = [
    process.env.ANTIDETECT_BRAND_ICON,
    resources ? path.join(resources, 'resources', 'icon.ico') : undefined,
    resources ? path.join(resources, 'icon.ico') : undefined,
    path.join(process.cwd(), 'resources', 'icon.ico'),
    path.resolve(__dirname, '../../../resources/icon.ico'),
    path.resolve(__dirname, '../../../../resources/icon.ico'),
    path.join(process.cwd(), 'assets', 'brand', 'nulltrace-icon.ico'),
    path.resolve(__dirname, '../../../assets/brand/nulltrace-icon.ico'),
    path.resolve(__dirname, '../../../../assets/brand/nulltrace-icon.ico'),
  ];
  return candidates.find((candidate) => Boolean(candidate && fs.existsSync(candidate))) ?? null;
}

export function isFuryExecutable(executable: string): boolean {
  const normalized = executable.replace(/\\/g, '/').toLowerCase();
  return (
    normalized.includes('/engines/fury/') ||
    normalized.includes('/fury.app/contents/macos/') ||
    normalized.includes('/fury/chrome.exe') ||
    normalized.includes('/fury/fury.exe') ||
    Boolean(process.env.FURY_CORE && executable === process.env.FURY_CORE)
  );
}

function writeTempConfig(config: Record<string, unknown>): { file: string; json: string } {
  const json = JSON.stringify(config);
  const file = path.join(os.tmpdir(), `nt-fury-fp-${process.pid}-${crypto.randomUUID()}.json`);
  fs.writeFileSync(file, json, { encoding: 'utf8', mode: 0o600 });
  return { file, json };
}

const PS_HELPER = String.raw`param([string]$JobPath)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class FuryCarrier {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct STARTUPINFO {
    public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
    public int dwX; public int dwY; public int dwXSize; public int dwYSize;
    public int dwXCountChars; public int dwYCountChars; public int dwFillAttribute;
    public int dwFlags; public short wShowWindow; public short cbReserved2;
    public IntPtr lpReserved2; public IntPtr hStdInput; public IntPtr hStdOutput; public IntPtr hStdError;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct PROCESS_INFORMATION {
    public IntPtr hProcess; public IntPtr hThread; public uint dwProcessId; public uint dwThreadId;
  }
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
  static extern bool CreateProcessW(string lpApplicationName, StringBuilder lpCommandLine, IntPtr lpProcessAttributes, IntPtr lpThreadAttributes, bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFO lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern bool GetExitCodeProcess(IntPtr hProcess, out uint lpExitCode);
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern bool CloseHandle(IntPtr hObject);
  [DllImport("kernel32.dll", SetLastError=true)]
  public static extern bool SetHandleInformation(IntPtr hObject, uint dwMask, uint dwFlags);
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")]
  static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
  [DllImport("user32.dll")]
  static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")]
  static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern IntPtr LoadImage(IntPtr hInst, string name, uint type, int cx, int cy, uint flags);
  [DllImport("user32.dll")]
  static extern IntPtr SendMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")]
  static extern int GetSystemMetrics(int index);
  static void ApplyWindowIcon(uint pid, IntPtr process, string iconPath) {
    if (string.IsNullOrEmpty(iconPath) || !System.IO.File.Exists(iconPath)) return;
    IntPtr big = LoadImage(IntPtr.Zero, iconPath, 1, GetSystemMetrics(11), GetSystemMetrics(12), 0x10);
    if (big == IntPtr.Zero) big = LoadImage(IntPtr.Zero, iconPath, 1, 0, 0, 0x10);
    IntPtr small = LoadImage(IntPtr.Zero, iconPath, 1, GetSystemMetrics(49), GetSystemMetrics(50), 0x10);
    if (small == IntPtr.Zero) small = LoadImage(IntPtr.Zero, iconPath, 1, 0, 0, 0x10);
    if (big == IntPtr.Zero && small == IntPtr.Zero) return;
    DateTime deadline = DateTime.UtcNow.AddSeconds(20);
    DateTime lastApplied = DateTime.MinValue;
    while (DateTime.UtcNow < deadline) {
      bool applied = false;
      EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
        uint windowPid;
        GetWindowThreadProcessId(hWnd, out windowPid);
        if (windowPid == pid && IsWindowVisible(hWnd)) {
          if (big != IntPtr.Zero) SendMessage(hWnd, 0x80, new IntPtr(1), big);
          if (small != IntPtr.Zero) SendMessage(hWnd, 0x80, new IntPtr(0), small);
          applied = true;
        }
        return true;
      }, IntPtr.Zero);
      if (applied) lastApplied = DateTime.UtcNow;
      if (lastApplied != DateTime.MinValue && (DateTime.UtcNow - lastApplied).TotalSeconds >= 2) break;
      if (lastApplied == DateTime.MinValue && WaitForSingleObject(process, 0) == 0) break;
      System.Threading.Thread.Sleep(150);
    }
  }
  static string Q(string s) {
    if (s.Length == 0) return "\"\"";
    if (s.IndexOfAny(new[]{' ','\t','"','\n','\r'}) < 0) return s;
    var b = new StringBuilder("\"");
    int backslashes = 0;
    foreach (char c in s) {
      if (c == '\\') { backslashes++; b.Append(c); }
      else if (c == '"') { b.Append('\\', backslashes * 2 + 1); b.Append('"'); backslashes = 0; }
      else { backslashes = 0; b.Append(c); }
    }
    b.Append('\\', backslashes * 2); b.Append('"'); return b.ToString();
  }
  public static int Run(string exe, string[] args, IntPtr inherited, string iconPath) {
    var cmd = new StringBuilder(); cmd.Append(Q(exe));
    foreach (string a in args) { cmd.Append(' '); cmd.Append(Q(a)); }
    STARTUPINFO si = new STARTUPINFO(); si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
    PROCESS_INFORMATION pi;
    if (!CreateProcessW(exe, cmd, IntPtr.Zero, IntPtr.Zero, true, 0, IntPtr.Zero, null, ref si, out pi))
      throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    try {
      ApplyWindowIcon(pi.dwProcessId, pi.hProcess, iconPath);
      WaitForSingleObject(pi.hProcess, 0xFFFFFFFF);
      uint code; GetExitCodeProcess(pi.hProcess, out code); return unchecked((int)code);
    } finally { CloseHandle(pi.hThread); CloseHandle(pi.hProcess); }
  }
}
"@
$job = Get-Content -Raw -LiteralPath $JobPath | ConvertFrom-Json
Remove-Item -LiteralPath $JobPath -Force -ErrorAction SilentlyContinue
$fs = [System.IO.File]::Open($job.configPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Delete)
try {
  $handle = $fs.SafeFileHandle.DangerousGetHandle()
  [void][FuryCarrier]::SetHandleInformation($handle, 1, 1)
  $all = @($job.args) + @("--fury-fp-file-handle=$($handle.ToInt64())")
  $iconPath = if ($job.iconPath) { [string]$job.iconPath } else { '' }
  $code = [FuryCarrier]::Run([string]$job.exe, [string[]]$all, $handle, $iconPath)
  Remove-Item -LiteralPath $job.configPath -Force -ErrorAction SilentlyContinue
  exit $code
} finally { $fs.Dispose() }
`;

let cachedScriptPath = '';
function psHelperPath(): string {
  if (cachedScriptPath && fs.existsSync(cachedScriptPath)) return cachedScriptPath;
  const dir = path.join(os.tmpdir(), 'nulltrace');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'fury-carrier.ps1');
  fs.writeFileSync(file, PS_HELPER, 'utf8');
  cachedScriptPath = file;
  return file;
}

export function spawnFuryProcess(
  executable: string,
  args: string[],
  config: Record<string, unknown>,
  iconPath: string | null = resolveBrandWindowIcon()
): ChildProcess {
  const { file, json } = writeTempConfig(config);
  if (process.platform === 'win32') {
    const job = path.join(os.tmpdir(), `nt-fury-job-${process.pid}-${crypto.randomUUID()}.json`);
    fs.writeFileSync(job, JSON.stringify({ exe: executable, args, configPath: file, iconPath: iconPath ?? '' }), 'utf8');
    try {
      return spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', psHelperPath(), job],
        { stdio: 'ignore', windowsHide: true }
      );
    } catch (err) {
      try { fs.unlinkSync(job); } catch { /* ignore */ }
      try { fs.unlinkSync(file); } catch { /* ignore */ }
      throw err;
    }
  }

  // Unix: open a private file, pass its descriptor as child fd 3, unlink the
  // name immediately so no other process can open it while the browser runs.
  let fd: number;
  try {
    fs.writeFileSync(file, json, { encoding: 'utf8', mode: 0o600 });
    fd = fs.openSync(file, 'r');
    try { fs.unlinkSync(file); } catch { /* ignore */ }
  } catch (err) {
    try { fs.unlinkSync(file); } catch { /* ignore */ }
    throw err;
  }
  try {
    const child = spawn(executable, [...args, '--fury-fp-fd=3'], {
      stdio: ['ignore', 'ignore', 'ignore', fd],
    });
    try { fs.closeSync(fd); } catch { /* ignore */ }
    return child;
  } catch (err) {
    try { fs.closeSync(fd); } catch { /* ignore */ }
    throw err;
  }
}
