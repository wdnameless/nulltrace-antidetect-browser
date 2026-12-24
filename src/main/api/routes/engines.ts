import { Router, Request, Response } from 'express';
import {
  checkAllEngineUpdatesAndNotify,
  checkEngineUpdate,
  getEngineInstallProgress,
  installEngine,
  listEngineStatuses,
} from '../../engines/engineManager';
import { ENGINE_DEFINITIONS, ENGINE_IDS, type EngineId } from '../../engines/engineLayout';
import { addNotification, listNotifications, markNotificationsRead } from '../../engines/notifications';
import { logger } from '../../util/logger';

const router = Router();
const inflight = new Map<EngineId, Promise<void>>();

function isEngineId(value: string): value is EngineId {
  return (ENGINE_IDS as string[]).includes(value);
}

router.get(['/api/v1/engines', '/api/v1/engines/status'], (_req: Request, res: Response) => {
  res.json({
    code: 0,
    msg: 'success',
    data: {
      engines: listEngineStatuses(),
      progress: ENGINE_IDS.map((id) => getEngineInstallProgress(id)).filter(Boolean),
    },
  });
});

router.post('/api/v1/engines/check', async (_req: Request, res: Response) => {
  try {
    await checkAllEngineUpdatesAndNotify();
    res.json({ code: 0, msg: 'success', data: { engines: listEngineStatuses() } });
  } catch (err) {
    res.status(502).json({ code: -1, msg: err instanceof Error ? err.message : String(err), data: {} });
  }
});

router.post('/api/v1/engines/:id/install', async (req: Request, res: Response) => {
  const id = String(req.params.id || '').toLowerCase();
  if (!isEngineId(id)) {
    res.status(400).json({ code: -1, msg: `unknown engine '${id}'`, data: {} });
    return;
  }
  if (inflight.has(id)) {
    res.json({ code: 0, msg: 'success', data: { started: true, alreadyRunning: true, engineId: id } });
    return;
  }
  const desiredVersion = typeof req.body?.version === 'string' ? req.body.version : undefined;
  const task = installEngine(id, desiredVersion)
    .then(() => {
      logger.info('engine update finished', { engineId: id });
    })
    .catch((err) => {
      logger.warn('engine update failed', { engineId: id, error: err instanceof Error ? err.message : String(err) });
    })
    .finally(() => {
      inflight.delete(id);
    });
  inflight.set(id, task);
  res.json({
    code: 0,
    msg: 'success',
    data: { started: true, engineId: id, label: ENGINE_DEFINITIONS[id].label },
  });
});

router.post('/api/v1/engines/:id/check', async (req: Request, res: Response) => {
  const id = String(req.params.id || '').toLowerCase();
  if (!isEngineId(id)) {
    res.status(400).json({ code: -1, msg: `unknown engine '${id}'`, data: {} });
    return;
  }
  const info = await checkEngineUpdate(id);
  res.json({ code: 0, msg: 'success', data: info });
});

router.get('/api/v1/notifications', (req: Request, res: Response) => {
  const limitRaw = Number(req.query.limit);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(200, Math.floor(limitRaw)) : 50;
  const data = listNotifications(limit);
  res.json({ code: 0, msg: 'success', data });
});

router.post('/api/v1/notifications/read', (req: Request, res: Response) => {
  const id = typeof req.body?.id === 'string' && req.body.id.length > 0 ? req.body.id : undefined;
  res.json({ code: 0, msg: 'success', data: markNotificationsRead(id) });
});

/**
 * Internal producer used by the desktop shell (app updates) and diagnostics.
 * Dedupe key prevents an update event replay from filling the bell.
 */
router.post('/api/v1/notifications', (req: Request, res: Response) => {
  const kind = String(req.body?.kind || 'info');
  const allowed = new Set(['app-update', 'update-log', 'info']);
  if (!allowed.has(kind)) {
    res.status(400).json({ code: -1, msg: 'unsupported notification kind', data: {} });
    return;
  }
  const title = String(req.body?.title || '').trim();
  if (!title) {
    res.status(400).json({ code: -1, msg: 'title is required', data: {} });
    return;
  }
  const item = addNotification({
    kind: kind as 'app-update' | 'update-log' | 'info',
    title,
    body: typeof req.body?.body === 'string' ? req.body.body : '',
    dedupeKey: typeof req.body?.dedupeKey === 'string' ? req.body.dedupeKey : undefined,
    link: typeof req.body?.link === 'string' ? req.body.link : undefined,
  });
  res.json({ code: 0, msg: 'success', data: item });
});

export default router;
