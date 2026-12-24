import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, type NotificationItem } from '../api';
import { subscribeToEvents } from '../eventsStream';

function BellIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}

function kindLabel(kind: string): string {
  switch (kind) {
    case 'engine-update': return 'Core update';
    case 'engine-installed': return 'Core installed';
    case 'engine-error': return 'Core error';
    case 'app-update': return 'App update';
    case 'update-log': return 'Update log';
    default: return 'Notice';
  }
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return '';
  }
}

export function NotificationBell(): React.ReactElement {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await api.notificationsList(50);
      if (res.code === 0 && res.data) {
        setItems(res.data.list);
        setUnread(res.data.unread);
      }
    } catch {
      // The bell must not break the shell when the backend is restarting.
    }
  }, []);

  useEffect(() => {
    void refresh();
    const interval = setInterval(() => { void refresh(); }, 30_000);
    const unsubscribe = subscribeToEvents((msg) => {
      if (msg.type === 'notification') {
        const n = msg.notification as NotificationItem;
        setItems((prev) => {
          if (prev.some((x) => x.id === n.id)) return prev;
          return [n, ...prev].slice(0, 100);
        });
        if (!n.readAt) setUnread((n) => n + 1);
      }
    });
    return () => {
      clearInterval(interval);
      unsubscribe();
    };
  }, [refresh]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) setOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const markAllRead = async () => {
    try {
      const res = await api.notificationsRead();
      if (res.code === 0) {
        setUnread(res.data?.unread ?? 0);
        const now = Date.now();
        setItems((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? now })));
      }
    } catch { /* ignore */ }
  };

  const markRead = async (item: NotificationItem) => {
    if (item.readAt) return;
    try {
      await api.notificationsRead(item.id);
      setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, readAt: Date.now() } : n)));
      setUnread((u) => Math.max(0, u - 1));
    } catch { /* ignore */ }
  };

  const installEngine = async (item: NotificationItem) => {
    if (!item.action || item.action.type !== 'engine-install') return;
    setBusy(item.id);
    try {
      await api.engineInstall(item.action.engineId, item.action.version);
      await markRead(item);
    } catch (err) {
      setItems((prev) => [
        {
          id: `local-${Date.now()}`,
          kind: 'engine-error',
          title: 'Update failed to start',
          body: err instanceof Error ? err.message : String(err),
          createdAt: Date.now(),
        },
        ...prev,
      ]);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="notification-bell" ref={rootRef}>
      <button
        type="button"
        className="notification-bell__button"
        aria-label="Notifications"
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Notifications"
        data-testid="notification-bell"
        onClick={() => setOpen((v) => !v)}
      >
        <BellIcon size={17} />
        {unread > 0 ? (
          <span className="notification-bell__badge" aria-label={`${unread} unread`}>
            {unread > 99 ? '99+' : unread}
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="notification-panel" role="dialog" aria-label="Notifications">
          <div className="notification-panel__header">
            <strong>Notifications</strong>
            {unread > 0 ? (
              <button type="button" className="notification-panel__mark" onClick={() => { void markAllRead(); }}>
                Mark all read
              </button>
            ) : null}
          </div>
          <div className="notification-panel__list">
            {items.length === 0 ? (
              <div className="notification-panel__empty">No updates or notices yet.</div>
            ) : items.map((item) => (
              <div
                key={item.id}
                className={`notification-item ${item.readAt ? '' : 'notification-item--unread'}`}
                onClick={() => { void markRead(item); }}
              >
                <div className="notification-item__top">
                  <span className={`notification-item__kind notification-item__kind--${item.kind}`}>{kindLabel(item.kind)}</span>
                  <span className="notification-item__time">{formatTime(item.createdAt)}</span>
                </div>
                <div className="notification-item__title">{item.title}</div>
                {item.body ? <div className="notification-item__body">{item.body}</div> : null}
                {item.action?.type === 'engine-install' ? (
                  <button
                    type="button"
                    className="notification-item__action"
                    disabled={busy === item.id}
                    onClick={(ev) => { ev.stopPropagation(); void installEngine(item); }}
                  >
                    {busy === item.id ? 'Starting…' : `Install ${item.action.version}`}
                  </button>
                ) : null}
                {item.link ? (
                  <a
                    className="notification-item__link"
                    href={item.link}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(ev) => ev.stopPropagation()}
                  >
                    Open release page
                  </a>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
