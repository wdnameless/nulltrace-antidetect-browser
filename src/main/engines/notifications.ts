// Persistent in-app notification centre (bell). Stores update notices for the
// browser engines and the desktop shell; the renderer subscribes over SSE and
// can also poll the list route. Kept as a small JSON file beside the database
// so it survives restarts without a schema migration.
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { DATA_DIR } from '../config';

export type NotificationKind =
  | 'engine-update'
  | 'engine-installed'
  | 'engine-error'
  | 'app-update'
  | 'update-log'
  | 'info';

export interface NotificationAction {
  type: 'engine-install';
  engineId: string;
  version: string;
}

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  createdAt: number;
  readAt?: number;
  dedupeKey?: string;
  action?: NotificationAction;
  link?: string;
}

export interface AddNotificationInput {
  kind: NotificationKind;
  title: string;
  body?: string;
  dedupeKey?: string;
  action?: NotificationAction;
  link?: string;
}

const FILE = path.join(DATA_DIR, 'notifications.json');
const MAX_NOTIFICATIONS = 100;
let cache: AppNotification[] | null = null;
const listeners = new Set<(n: AppNotification) => void>();

function load(): AppNotification[] {
  if (cache) return cache;
  try {
    const raw = fs.readFileSync(FILE, 'utf8');
    const parsed = JSON.parse(raw);
    cache = Array.isArray(parsed)
      ? parsed.filter((n): n is AppNotification => Boolean(n && typeof n.id === 'string' && typeof n.title === 'string'))
      : [];
  } catch {
    cache = [];
  }
  return cache;
}

function persist(): void {
  if (!cache) return;
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = `${FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(cache, null, 2), 'utf8');
    try {
      fs.renameSync(tmp, FILE);
    } catch {
      fs.writeFileSync(FILE, JSON.stringify(cache, null, 2), 'utf8');
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    }
  } catch {
    // Notification persistence must never break a launch or an update check.
  }
}

export function addNotification(input: AddNotificationInput): AppNotification {
  const items = load();
  if (input.dedupeKey) {
    const existing = items.find((n) => n.dedupeKey === input.dedupeKey);
    if (existing) return existing;
  }
  const item: AppNotification = {
    id: crypto.randomUUID(),
    kind: input.kind,
    title: input.title,
    body: input.body ?? '',
    createdAt: Date.now(),
    dedupeKey: input.dedupeKey,
    action: input.action,
    link: input.link,
  };
  items.unshift(item);
  if (items.length > MAX_NOTIFICATIONS) items.length = MAX_NOTIFICATIONS;
  persist();
  for (const listener of listeners) {
    try { listener(item); } catch { /* isolate */ }
  }
  return item;
}

export function listNotifications(limit = 50): { list: AppNotification[]; unread: number } {
  const items = load();
  return {
    list: items.slice(0, Math.max(1, Math.min(200, limit))),
    unread: items.filter((n) => !n.readAt).length,
  };
}

export function markNotificationsRead(id?: string): { unread: number } {
  const items = load();
  const now = Date.now();
  for (const item of items) {
    if (!id || item.id === id) {
      if (!item.readAt) item.readAt = now;
    }
  }
  persist();
  return { unread: items.filter((n) => !n.readAt).length };
}

export function subscribeNotifications(listener: (n: AppNotification) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Test hook: drop the in-memory cache and subscriptions. */
export function resetNotificationsForTests(): void {
  cache = null;
  listeners.clear();
}
