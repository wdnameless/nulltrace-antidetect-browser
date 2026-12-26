import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { launchPersistentContext } = vi.hoisted(() => ({
  launchPersistentContext: vi.fn(),
}));

vi.mock('playwright', () => ({
  firefox: { launchPersistentContext },
}));

import { startFirefox, stopFirefox } from '../../../src/main/launcher/firefox';

const fakePage = {
  title: async () => 'Example',
  url: () => 'https://example.test/',
  goto: async () => undefined,
};
const fakeContext = {
  browser: () => undefined,
  pages: () => [fakePage],
  newPage: async () => fakePage,
  close: async () => undefined,
};

function rejoinedEnv(env: Record<string, string>): string {
  return Object.entries(env)
    .filter(([key]) => /^CAMOU_CONFIG_\d+$/.test(key))
    .sort((a, b) => Number(a[0].split('_').pop()) - Number(b[0].split('_').pop()))
    .map(([, value]) => value)
    .join('');
}

describe('Firefox launcher native Camoucat config', () => {
  const previousPath = process.env.CAMOUCAT_PATH;

  beforeEach(() => {
    process.env.CAMOUCAT_PATH = '/opt/camoucat/camoucat';
    launchPersistentContext.mockReset();
    launchPersistentContext.mockResolvedValue(fakeContext);
  });

  afterEach(async () => {
    await stopFirefox('firefox-test-profile');
    if (previousPath === undefined) delete process.env.CAMOUCAT_PATH;
    else process.env.CAMOUCAT_PATH = previousPath;
  });

  it('passes CAMOU_CONFIG from the profile fingerprint and launches persistent context', async () => {
    const result = await startFirefox({
      profileId: 'firefox-test-profile',
      userDataDir: '/tmp/firefox-profile',
      browserType: 'firefox',
      lang: 'en-US',
      fingerprintSeed: 321,
      fingerprint: {
        seed: 321,
        platform: 'macos',
        brand: 'Firefox',
        hardwareConcurrency: 8,
        lang: 'en-US',
      },
      stealth: {
        mobile: false,
        logicalPlatform: 'macos',
        hardwareConcurrency: 8,
        deviceMemory: 8,
        locale: 'en-US',
      },
      proxyServer: 'http://127.0.0.1:8888',
      proxyAuth: { username: 'u', password: 'p' },
    });

    expect(result.ok).toBe(true);
    expect(launchPersistentContext).toHaveBeenCalledTimes(1);
    const [dir, options] = launchPersistentContext.mock.calls[0];
    expect(dir).toBe('/tmp/firefox-profile');
    expect(options.locale).toBe('en-US');
    expect(options.proxy).toEqual({ server: 'http://127.0.0.1:8888', username: 'u', password: 'p' });
    const config = JSON.parse(rejoinedEnv(options.env));
    expect(config['navigator.platform']).toBe('MacIntel');
    expect(config['navigator.userAgent']).toContain('Firefox/');
    expect(config['navigator.userAgent']).toContain('Macintosh');
    expect(config['screen.width']).toBeGreaterThanOrEqual(640);
    expect(Array.isArray(config.fonts)).toBe(true);
    expect(Array.isArray(config.voices)).toBe(true);
    expect(config['webGl:renderer']).toBeTruthy();
  });
});
