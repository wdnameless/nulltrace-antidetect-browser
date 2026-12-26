import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  compareEngineVersions,
  engineAssetName,
  findEngineExecutable,
  platformKey,
} from '../../../src/main/engines/engineLayout';
import { pickEngineRelease } from '../../../src/main/engines/engineManager';
import { buildFuryCoreConfig } from '../../../src/main/launcher/furyConfig';
import type { LaunchConfig } from '../../../src/main/profiles/profileManager';

describe('engine registry', () => {
  it('maps platform keys and asset names', () => {
    expect(platformKey('win32', 'x64')).toBe('win32-x64');
    expect(platformKey('darwin', 'arm64')).toBe('darwin-arm64');
    expect(engineAssetName('fury', '0.10.11', 'win32-x64')).toBe(
      'fury-core-0.10.11-windows-x64.tar.xz'
    );
    expect(engineAssetName('camoucat', '159.0-beta.52', 'win32-x64')).toBe(
      'camoucat-159.0-beta.52-win.x86_64.zip'
    );
    expect(engineAssetName('fury', '0.10.11', 'linux-x64')).toBeNull();
  });

  it('orders engine versions including beta suffixes', () => {
    expect(compareEngineVersions('0.10.11', '0.10.10')).toBeGreaterThan(0);
    expect(compareEngineVersions('159.0-beta.52', '159.0-beta.48')).toBeGreaterThan(0);
    expect(compareEngineVersions('159.0-beta.48', '159.0-beta.48')).toBe(0);
  });

  it('picks the newest release carrying an asset for the host', () => {
    const releases = [
      {
        tag_name: 'v0.10.11',
        html_url: 'https://example.test/r/latest',
        published_at: '2026-12-23T15:02:14Z',
        assets: [
          {
            name: 'fury-core-0.10.11-windows-x64.tar.xz',
            browser_download_url: 'https://example.test/fury.tar.xz',
            size: 157106084,
            digest: 'sha256:' + 'a'.repeat(64),
          },
        ],
      },
      {
        tag_name: 'v0.10.10',
        html_url: 'https://example.test/r/old',
        published_at: '2026-12-20T15:02:14Z',
        assets: [
          {
            name: 'fury-core-0.10.10-windows-x64.tar.xz',
            browser_download_url: 'https://example.test/old.tar.xz',
            size: 1,
            digest: 'sha256:' + 'b'.repeat(64),
          },
        ],
      },
    ];
    const picked = pickEngineRelease('fury', releases, 'win32-x64');
    expect(picked?.version).toBe('0.10.11');
    expect(picked?.sha256).toBe('a'.repeat(64));
    expect(picked?.url).toBe('https://example.test/fury.tar.xz');
  });

  it('finds the branded executable in each engine archive layout', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nt-engine-layout-'));
    try {
      const engine: 'fury' | 'camoucat' = 'fury';
      const exePath = process.platform === 'win32'
        ? path.join(tmp, 'Fury', 'chrome.exe')
        : path.join(tmp, 'Fury.app', 'Contents', 'MacOS', 'Fury');
      fs.mkdirSync(path.dirname(exePath), { recursive: true });
      fs.writeFileSync(exePath, 'binary');
      expect(findEngineExecutable(engine, tmp)).toBe(exePath);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('Fury config builder', () => {
  it('writes the schema-v1 config keys the Fury core reads', () => {
    const cfg: LaunchConfig = {
      profileId: 'p1',
      userDataDir: '/tmp/p1',
      fingerprintSeed: 1234,
      fingerprint: { seed: 1234, platform: 'windows', brand: 'Chrome', hardwareConcurrency: 8 },
      stealth: { mobile: false, logicalPlatform: 'windows', hardwareConcurrency: 8, deviceMemory: 8, locale: 'en-US' },
      screenOverride: { width: 1920, height: 1080 },
      profileName: 'Test profile',
    };
    const config = buildFuryCoreConfig(cfg, { timezone: 'America/New_York', locale: 'en-US' });
    expect(config.schema_version).toBe(1);
    const read = (p: string): unknown =>
      p.split('.').reduce<Record<string, unknown> | undefined>((node, key) => node?.[key] as Record<string, unknown> | undefined, config);
    for (const key of [
      'navigator.userAgent', 'navigator.platform', 'navigator.languages',
      'navigator.hardwareConcurrency', 'navigator.deviceMemory', 'navigator.maxTouchPoints',
      'clientHints.brands', 'clientHints.fullVersionList', 'clientHints.formFactors',
      'screen.width', 'screen.height', 'screen.availHeight', 'screen.scrollbarWidth',
      'gpu.webglExtensions', 'gpu.webglParams.UNMASKED_RENDERER_WEBGL', 'gpu.noWebgpuAdapter',
      'audio.sampleRate', 'audio.baseLatency', 'audio.outputLatency', 'fonts', 'fontsHidden',
      'locale.timezone', 'locale.locale', 'noise.canvasSeed', 'noise.audioSeed',
      'speech.voices', 'mediaDevices.audioInputCount', 'mediaDevices.audioOutputCount',
      'mediaDevices.videoInputCount',
      'permissions.notifications', 'permissions.geolocation', 'engine.jsHeapSizeLimit',
      'automation.hideTraces', 'webrtc.ipHandlingPolicy', 'battery.level', 'window.profileName',
    ]) {
      expect(read(key), key).not.toBeUndefined();
    }
    expect(Array.isArray(config.fontsHidden)).toBe(true);
    expect((config.fontsHidden as string[]).length).toBeGreaterThan(0);
    expect(read('locale.timezone')).toBe('America/New_York');
    expect(read('navigator.hardwareConcurrency')).toBe(8);
    expect(read('navigator.deviceMemory')).toBe(8);
    expect((read('speech.voices') as string[]).length).toBeGreaterThan(0);
    expect(read('mediaDevices.audioInputCount')).toBeGreaterThan(0);
    expect(read('mediaDevices.audioOutputCount')).toBeGreaterThan(0);
    expect(read('mediaDevices.videoInputCount')).toBeGreaterThan(0);
    expect(read('screen.width')).toBe(1920);
  });
});
