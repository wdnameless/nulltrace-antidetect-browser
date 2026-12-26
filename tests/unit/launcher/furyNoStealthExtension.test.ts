import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildChromiumArgs } from '../../../src/main/launcher/chromium';
import type { LaunchConfig } from '../../../src/main/profiles/profileManager';

const dirs: string[] = [];
function tmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nt-fury-args-'));
  dirs.push(dir);
  return dir;
}

function stealthCfg(userDataDir: string, extensionPaths?: string[]): LaunchConfig {
  return {
    profileId: 'p',
    userDataDir,
    fingerprintSeed: 55,
    fingerprint: { seed: 55, platform: 'windows', brand: 'Chrome' },
    stealth: {
      mobile: false,
      logicalPlatform: 'windows',
      hardwareConcurrency: 8,
      deviceMemory: 8,
      locale: 'en-US',
    },
    extensionPaths,
  };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('Fury native engine does not load the JS stealth extension', () => {
  it('keeps the extension for legacy/stock Chromium launches', async () => {
    const dir = tmpDir();
    const args = await buildChromiumArgs(stealthCfg(dir));
    const load = args.find((arg) => arg.startsWith('--load-extension='));
    expect(load).toBeDefined();
    expect(load).toContain('stealth-ext');
    expect(fs.existsSync(path.join(dir, 'stealth-ext', 'stealth.js'))).toBe(true);
  });

  it('omits stealth-ext on a native Fury launch while still loading user extensions', async () => {
    const dir = tmpDir();
    const args = await buildChromiumArgs(stealthCfg(dir, ['/opt/user-ext']), undefined, [], {
      nativeEngine: true,
    });
    const load = args.find((arg) => arg.startsWith('--load-extension='));
    expect(load).toBe('--load-extension=/opt/user-ext');
    expect(load).not.toContain('stealth-ext');
    expect(fs.existsSync(path.join(dir, 'stealth-ext'))).toBe(false);
  });
});
