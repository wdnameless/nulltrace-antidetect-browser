import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, type EngineStatus, type NotificationItem } from '../api';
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

function formatProgressBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / 1024 / 1024;
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

export function NotificationBell(): React.ReactElement {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [installing, setInstalling] = useState<Record<string, { notificationId: string; version: string }>>({});
  const installingRef = useRef<Record<string, { notificationId: string; version: string }>>({});
  installingRef.current = installing;
  const [engineStatuses, setEngineStatuses] = useState<Record<string, EngineStatus>>({});
  const [engineErrors, setEngineErrors] = useState<Record<string, string>>({});
  const rootRef = useRef<HTMLDivElement | null>(null);
  const installingCount = Object.keys(installing).length;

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
    if (!open && installingCount === 0) return;
    let cancelled = false;
    const tick = async () => {
      try {
        const res = await api.engines();
        if (cancelled || res.code !== 0 || !res.data) return;
        const statuses = res.data.engines || [];
        setEngineStatuses((prev) => {
          const next = { ...prev };
          for (const status of statuses) next[status.engineId] = status;
          return next;
        });
        const current = installingRef.current;
        const finished: Array<{ engineId: string; error?: string }> = [];
        for (const [engineId, target] of Object.entries(current)) {
          const status = statuses.find((s) => s.engineId === engineId);
          if (!status) continue;
          const p = status.progress;
          if (p && !p.running && p.error) {
            finished.push({ engineId, error: p.error });
          } else if (status.installedVersion === target.version) {
            finished.push({ engineId });
          } else if (p && !p.running && p.total > 0 && p.received >= p.total) {
            finished.push({ engineId });
          }
        }
        if (finished.length > 0) {
          setInstalling((prev) => {
            const next = { ...prev };
            for (const done of finished) delete next[done.engineId];
            return next;
          });
          const failures = finished.filter((f) => f.error);
          if (failures.length > 0) {
            setEngineErrors((prev) => {
              const next = { ...prev };
              for (const failure of failures) next[failure.engineId] = failure.error || 'Update failed';
              return next;
            });
          }
        }
      } catch {
        // A transient status error should not hide the in-flight download.
      }
    };
    void tick();
    const interval = setInterval(() => { void tick(); }, 1000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [open, installingCount]);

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
    const { engineId, version } = item.action;
    setEngineErrors((prev) => {
      if (!(engineId in prev)) return prev;
      const next = { ...prev };
      delete next[engineId];
      return next;
    });
    setInstalling((prev) => ({
      ...prev,
      [engineId]: { notificationId: item.id, version },
    }));
    void markRead(item);
    try {
      await api.engineInstall(engineId, version);
    } catch (err) {
      setInstalling((prev) => {
        const next = { ...prev };
        delete next[engineId];
        return next;
      });
      const message = err instanceof Error ? err.message : String(err);
      setEngineErrors((prev) => ({ ...prev, [engineId]: message }));
      setItems((prev) => [
        {
          id: `local-${Date.now()}`,
          kind: 'engine-error',
          title: 'Update failed to start',
          body: message,
          createdAt: Date.now(),
        },
        ...prev,
      ]);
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
                {item.action?.type === 'engine-install' ? (() => {
                  const action = item.action;
                  if (!action || action.type !== 'engine-install') return null;
                  const { engineId, version } = action;
                  const status = engineStatuses[engineId];
                  const progress = status?.progress;
                  const error = engineErrors[engineId] ?? (progress && !progress.running ? progress.error : undefined);
                  const isInstalling = Boolean(installing[engineId]);
                  const installed = status?.installedVersion === version;
                  if (isInstalling) {
                    const total = progress?.total && progress.total > 0 ? progress.total : 0;
                    const received = Math.max(0, progress?.received ?? 0);
                    const percent = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : null;
                    const label = !progress
                      ? `Preparing ${version}…`
                      : percent !== null && percent >= 100
                        ? `Installing ${version}…`
                        : `Downloading ${version}…`;
                    return (
                      <div className="notification-item__progress" data-testid="engine-progress">
                        <div className="notification-item__progress-info">
                          <span>{label}</span>
                          <span>
                            {total > 0 ? `${percent}% · ${formatProgressBytes(received)} / ${formatProgressBytes(total)}` : '…'}
                          </span>
                        </div>
                        <div className="notification-item__progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined} aria-label={`Installing ${version}`}>
                          <div
                            className={`notification-item__progress-fill${percent === null ? ' notification-item__progress-fill--indeterminate' : ''}`}
                            style={percent !== null ? { width: `${percent}%` } : undefined}
                          />
                        </div>
                      </div>
                    );
                  }
                  if (error) {
                    return (
                      <>
                        <div className="notification-item__progress-error" role="alert">{error}</div>
                        <button
                          type="button"
                          className="notification-item__action"
                          onClick={(ev) => { ev.stopPropagation(); void installEngine(item); }}
                        >
                          Retry {version}
                        </button>
                      </>
                    );
                  }
                  if (installed) {
                    return <div className="notification-item__installed">Installed {version}</div>;
                  }
                  return (
                    <button
                      type="button"
                      className="notification-item__action"
                      onClick={(ev) => { ev.stopPropagation(); void installEngine(item); }}
                    >
                      Install {version}
                    </button>
                  );
                })() : null}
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
