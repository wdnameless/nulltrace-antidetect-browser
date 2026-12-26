# Requirements manifest — Fury + Camoucat engines, updates, bell, migration

Change: `openspec/changes/integrate-fury-camoucat-engines`
Lane: T2. User message 2026-12-24.

| ID | Verbatim user statement | Acceptance evidence |
|---|---|---|
| R01 | «Окей, давай тогда подключать к кому Cat и Fury.» | `engineLayout.ts` + `engineManager.ts` install Fury (Chromium 159/0.10.11) and Camoucat (Firefox 159); `getChromiumPath` selects Fury, `getCamoucatPath` selects Camoucat. |
| R02 | «Настрой также автообновление, чтобы оно было как ADS Power. То есть, когда выходит новая версия, мы бы ее трекали.» | Background `startEngineUpdater()` checks GitHub Releases on start and every 6h; `checkEngineUpdate` compares installed/latest; notifications carry an `engine-install` action; `/api/v1/engines/:id/install` installs on demand. |
| R03 | «нужно реализовать, кстати, да, наши мантики справа сверху колокольчик, где пользователь бы читал логи обновлений, и плюс ему бы приходили уведомления об обновлениях браузеров, там самого приложения и так далее.» | `NotificationBell` in the topbar with unread badge, persisted `notifications.json`, SSE `notification` events, `GET/POST /api/v1/notifications`, app-update notification from `onUpdateStatus`, engine-available/installed/error notifications. |
| R04 | «как нам перенести все профили сразу на фьюри, чтобы мы не теряли сессии текущие и так далее.» | Fury is the preferred Chromium executable; existing profiles keep their `userDataDir` (`data/profiles/<id>`), so cookies/storage/sessions are reused. Installing Fury switches all Chromium profiles at once; no per-profile data rewrite. |
| R05 | «чтобы у пользователя был выбор, каким браузером пользоваться, на каком браузере создавать профиль» | Profile create/edit selector exposes `Fury (Chromium)` and `Camoucat (Firefox)` alongside Android; `browser_type: 'firefox'` routes to the Camoucat launcher. |
| R06 | «нужно, чтобы ядро браузера поддерживалось разными операционками, то есть macOS, Linux, Window» | Engine asset matrix in `engineLayout.ts`: Fury Windows x64 + macOS arm64; Camoucat Windows x64, macOS arm64/x64, Linux x64/arm64. Unsupported host/platform is shown explicitly, not silently downloaded. |

## Notes
- Fury core is launched with a schema-v1 JSON config carried through an inherited file (Unix fd / Windows HANDLE), never argv; `buildFuryCoreConfig` maps existing profile fingerprint data.
- `SHA-256` is verified before extraction. Missing digest fails closed.
- `fingerprint-chromium` remains the fallback if Fury is not installed; no profile data is deleted.
