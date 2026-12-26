# Fury + Camoucat browser engines

## Why

The Chromium-only kernel is pinned to an older fingerprint-chromium build. The user asked to
delegate the core to two actively maintained open-source engines (Fury for Chromium and
Camoucat for Firefox), track updates like AdsPower, surface updates in a top-right bell, and move
existing profiles to Fury without losing sessions.

## What Changes

- Add an engine registry/updater for Fury and Camoucat: GitHub Releases discovery, platform asset
  selection, SHA-256 verification, streaming download, extraction into versioned directories.
- Prefer Fury for `browser_type: 'chromium'` and Camoucat for `'firefox'`; keep legacy
  fingerprint-chromium as fallback.
- Add `furyConfig.ts`: schema-v1 config builder and inherited-file carrier (Unix fd and Windows
  HANDLE via a PowerShell/C# helper).
- Add persistent notifications and a top-right bell with unread badge, update logs, engine install
  action, and app-update notifications from the Tauri update event.
- Expose engine/notification APIs and add an engine panel in Settings → Updates.
- Existing Chromium profiles switch to Fury by installing it once; their `userDataDir` is unchanged,
  so cookies, localStorage, and session files carry over.

## Impact

- Backend: new `src/main/engines/*`, engine routes, launcher changes, background updater.
- Renderer: bell, Settings engine panel, profile browser selector.
- No database migration.
