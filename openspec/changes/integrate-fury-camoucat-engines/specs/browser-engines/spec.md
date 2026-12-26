## Purpose

Two delegated browser engines (Fury Chromium, Camoucat Firefox), background update tracking, an
in-app notification bell, and session-preserving migration of Chromium profiles to Fury.

## ADDED Requirements

### Requirement: Engine installation and selection
The backend MUST resolve Fury as the Chromium engine and Camoucat as the Firefox engine when their installed executables are present, falling back to legacy fingerprint-chromium for Chromium and legacy Camoufox layout for Firefox.

#### Scenario: Existing Chromium profile switches to Fury
- **GIVEN** a profile with `browser_type = 'chromium'` and an existing `data/profiles/<id>` directory
- **WHEN** Fury is installed under `data/chromium/engines/fury/<version>` and the profile starts
- **THEN** the launcher MUST spawn Fury with the same `--user-data-dir`
- **AND** cookies, storage and session files in that directory MUST be reused without rewriting the profile row.

### Requirement: Update tracking and verification
The backend MUST check GitHub Releases for Fury and Camoucat on startup and periodically, compare the newest platform asset to the installed version, and install only after matching the published SHA-256 digest.

#### Scenario: New core release appears
- **GIVEN** an installed Fury `0.10.10` and a newer `0.10.11` release asset
- **WHEN** the updater check runs
- **THEN** an `engine-update` notification MUST be created with an install action for `0.10.11`.

### Requirement: Notification bell
The renderer MUST show a top-right bell with an unread count, a list of engine/app update logs, and an install action for engine-update notifications.

#### Scenario: App update event
- **GIVEN** the desktop shell emits `update-available`
- **WHEN** the renderer receives the event
- **THEN** the bell MUST receive an `app-update` notification once per version (deduplicated).
