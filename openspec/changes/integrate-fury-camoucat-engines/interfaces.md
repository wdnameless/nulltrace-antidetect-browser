# Interfaces — engine boundaries

## Engine layout
- File: `src/main/engines/engineLayout.ts`
- Owner: backend engine slice
- Exports: `ENGINE_DEFINITIONS`, `platformKey`, `engineAssetName`, `findEngineExecutable`, `listInstalledEngines`, `getLatestInstalledEngine`.

## Engine updater
- File: `src/main/engines/engineManager.ts`
- Exports: `fetchEngineRelease`, `checkEngineUpdate`, `checkAllEngineUpdatesAndNotify`, `installEngine`, `listEngineStatuses`, `getEngineInstallProgress`, `startEngineUpdater`.
- Routes (`src/main/api/routes/engines.ts`): `GET /api/v1/engines`, `POST /api/v1/engines/check`, `POST /api/v1/engines/:id/check`, `POST /api/v1/engines/:id/install`.

## Notifications
- File: `src/main/engines/notifications.ts`
- Exports: `addNotification`, `listNotifications`, `markNotificationsRead`, `subscribeNotifications`.
- Routes: `GET /api/v1/notifications`, `POST /api/v1/notifications/read`, `POST /api/v1/notifications`; SSE event `{ type: 'notification', notification }`.

## Fury carrier/config
- File: `src/main/launcher/furyConfig.ts`
- Exports: `buildFuryCoreConfig(cfg, ctx)`, `isFuryExecutable(path)`, `spawnFuryProcess(exe, args, config)`.
- Contract: schema version 1 JSON through inherited file; Unix `--fury-fp-fd=3`, Windows `--fury-fp-file-handle=<HANDLE>`.

## Camoucat launcher
- File: `src/main/launcher/firefox.ts`
- Contract: `startFirefox(opts)` uses `firefox.launchPersistentContext(userDataDir, ...)`; `stopFirefox(id)` closes the context.
