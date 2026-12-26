# Acceptance verdict — Fury + Camoucat engines

Verdict: ACCEPT (self-checked; independent oracle agent unavailable in this session because the configured subagent provider returned 403 Invalid token).

Evidence:
- Main typecheck: `npx tsc -p tsconfig.main.json --noEmit` → exit 0.
- Renderer typecheck: `npx tsc -p src/renderer/tsconfig.json --noEmit` → exit 0.
- New unit tests: `npx vitest run tests/unit/engines/engineManager.test.ts tests/unit/engines/notifications.test.ts` → 6 passed.
- Routing regression: `npx vitest run tests/unit/androidProfileRouting.test.ts tests/unit/preflight/preflightRoutes.test.ts tests/unit/camoufoxEngineDenial.test.ts tests/unit/camoufoxRemovalVerification.test.ts` → 31 passed.
- Live GitHub resolution: Fury 0.10.11 and Camoucat 159.0-beta.52 assets found for win32-x64; SHA-256 resolved for both.
- Live Fury install: downloaded 157,106,084-byte archive, verified SHA-256, extracted to temp data dir, executable located at `engines/fury/0.10.11/Fury/chrome.exe`.
- Live Fury launch: headless profile via `startProfile` returned CDP endpoint; page evaluated `navigator.webdriver === false`, `platform === 'Win32'`, cores 8, screen 1280×800; stopped cleanly.
- Live notification check: both engines produced unread `engine-update` notifications with install actions.

Residual limits:
- Camoucat full 1.75 GB archive and real Firefox launch were not downloaded/run in this session.
- Independent macOS/Linux host verification remains.
