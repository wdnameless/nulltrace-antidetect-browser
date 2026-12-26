import { describe, it, expect } from 'vitest';
import { buildCamoucatConfig, buildCamoucatEnv } from '../../../src/main/launcher/camoucatConfig';
import type { LaunchConfig } from '../../../src/main/profiles/profileManager';

function sampleConfig(overrides: Partial<LaunchConfig> = {}): LaunchConfig {
  return {
    profileId: 'p1',
    userDataDir: '/tmp/p1',
    browserType: 'firefox',
    fingerprintSeed: 1234,
    fingerprint: {
      seed: 1234,
      platform: 'windows',
      brand: 'Firefox',
      hardwareConcurrency: 8,
      lang: 'en-US',
      timezone: 'America/New_York',
    },
    stealth: {
      mobile: false,
      logicalPlatform: 'windows',
      hardwareConcurrency: 8,
      deviceMemory: 8,
      locale: 'en-US',
    },
    screenOverride: { width: 1920, height: 1080 },
    profileName: 'Test',
    ...overrides,
  } as LaunchConfig;
}

describe('Camoucat native MaskConfig builder', () => {
  it('maps profile fingerprint/stealth data to documented CAMOU_CONFIG keys', () => {
    const cfg = buildCamoucatConfig(sampleConfig(), { locale: 'en-US', timezone: 'America/New_York', firefoxMajor: 159 });
    expect(cfg['navigator.platform']).toBe('Win32');
    expect(cfg['navigator.appVersion']).toBe('5.0 (Windows)');
    expect(cfg['navigator.userAgent']).toContain('Windows NT 10.0');
    expect(cfg['navigator.userAgent']).toContain('Firefox/159.0');
    expect(cfg['navigator.hardwareConcurrency']).toBe(8);
    expect(cfg['navigator.language']).toBe('en-US');
    expect(cfg['locale:language']).toBe('en');
    expect(cfg['locale:region']).toBe('US');
    expect(cfg['screen.width']).toBe(1920);
    expect(cfg['screen.height']).toBe(1080);
    expect(cfg['font'] ?? cfg.fonts).toBeDefined();
    expect(Array.isArray(cfg.fonts)).toBe(true);
    expect(Array.isArray(cfg.voices)).toBe(true);
    expect((cfg.voices as unknown[]).length).toBeGreaterThan(0);
    expect(cfg['mediaDevices:enabled']).toBe(true);
    expect(cfg['mediaDevices:micros']).toBeGreaterThan(0);
    expect(cfg['mediaDevices:speakers']).toBeGreaterThan(0);
    expect(cfg['webGl:renderer']).toBeDefined();
    expect(cfg['webGl:vendor']).toBeDefined();
    expect(cfg.timezone).toBe('America/New_York');
    // Firefox does not implement navigator.deviceMemory; do not emit a Chrome-only key.
    expect(cfg).not.toHaveProperty('navigator.deviceMemory');
  });

  it('builds platform-correct Firefox identities for macOS and Linux', () => {
    const mac = buildCamoucatConfig(
      sampleConfig({
        fingerprint: { seed: 7, platform: 'macos', brand: 'Firefox', lang: 'en-US' },
        stealth: { mobile: false, logicalPlatform: 'macos', locale: 'en-US' },
      }),
      { firefoxMajor: 159 }
    );
    expect(mac['navigator.platform']).toBe('MacIntel');
    expect(mac['navigator.userAgent']).toContain('Macintosh; Intel Mac OS X 10.15');
    expect(mac['screen.availHeight']).toBe(1080 - 25);

    const linux = buildCamoucatConfig(
      sampleConfig({
        fingerprint: { seed: 8, platform: 'linux', brand: 'Firefox', lang: 'en-US' },
        stealth: { mobile: false, logicalPlatform: 'linux', locale: 'en-US' },
      }),
      { firefoxMajor: 159 }
    );
    expect(linux['navigator.platform']).toBe('Linux x86_64');
    expect(linux['navigator.userAgent']).toContain('X11; Linux x86_64');
  });

  it('keeps geolocation out unless the profile defines it, and rejects invalid timezones', () => {
    const cfg = buildCamoucatConfig(
      sampleConfig({
        fingerprint: { seed: 9, platform: 'windows', brand: 'Firefox', timezone: 'Not/AZone' },
        geolocation: { latitude: 55.75, longitude: 37.61, accuracy: 500 },
      })
    );
    expect(cfg['geolocation:latitude']).toBe(55.75);
    expect(cfg['geolocation:longitude']).toBe(37.61);
    expect(cfg['geolocation:accuracy']).toBe(500);
    expect(cfg.timezone).toBeUndefined();
  });

  it('chunks CAMOU_CONFIG on code points and strips stale chunks from inherited env', () => {
    const big = { fonts: Array.from({ length: 200 }, (_, i) => `Font Family Number ${i} ${'x'.repeat(20)}`) };
    const env = buildCamoucatEnv(big, { OLD: 'keep', CAMOU_CONFIG_1: 'stale' }, 'win32');
    expect(env.OLD).toBe('keep');
    expect(env.CAMOU_CONFIG_1.length).toBeLessThanOrEqual(2047);
    const keys = Object.keys(env).filter((k) => k.startsWith('CAMOU_CONFIG_')).sort((a, b) => {
      return Number(a.split('_').pop()) - Number(b.split('_').pop());
    });
    expect(keys.length).toBeGreaterThan(1);
    const reconstructed = keys.map((k) => env[k]).join('');
    expect(JSON.parse(reconstructed)).toEqual(big);
  });
});
