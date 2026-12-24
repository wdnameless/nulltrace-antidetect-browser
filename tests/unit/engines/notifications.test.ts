import { describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

describe('notification store', () => {
  it('persists, deduplicates and marks read', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nt-notifications-'));
    const old = process.env.ANTIDETECT_DATA_DIR;
    process.env.ANTIDETECT_DATA_DIR = dir;
    vi.resetModules();
    try {
      const mod = await import('../../../src/main/engines/notifications');
      mod.resetNotificationsForTests();
      const first = mod.addNotification({ kind: 'engine-update', title: 'Fury update', dedupeKey: 'fury:1' });
      const duplicate = mod.addNotification({ kind: 'engine-update', title: 'Fury update again', dedupeKey: 'fury:1' });
      expect(duplicate.id).toBe(first.id);
      expect(mod.listNotifications().unread).toBe(1);
      expect(mod.markNotificationsRead(first.id).unread).toBe(0);
      expect(mod.listNotifications().list[0].readAt).toBeTypeOf('number');
      expect(fs.existsSync(path.join(dir, 'notifications.json'))).toBe(true);
    } finally {
      if (old === undefined) delete process.env.ANTIDETECT_DATA_DIR;
      else process.env.ANTIDETECT_DATA_DIR = old;
      vi.resetModules();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
