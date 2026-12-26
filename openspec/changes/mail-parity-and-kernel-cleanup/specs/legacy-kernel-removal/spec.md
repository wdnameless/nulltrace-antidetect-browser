## ADDED Requirements

### Requirement: Legacy fingerprint-chromium kernel surface is gone
The Settings → Updates section MUST NOT render the old
`Browser Kernel (fingerprint-chromium)` panel, and the app MUST NOT expose
`/api/v1/kernel/*` endpoints or use fingerprint-chromium as a Chromium executable fallback.

#### Scenario: Settings only offers Fury/Camoucat
- **WHEN** Settings → Updates is opened
- **THEN** the Browser Engines (Fury & Camoucat) panel is shown and no
  `Browser Kernel (fingerprint-chromium)` heading, version, update check or download button
  exists

#### Scenario: Legacy kernel API is absent
- **WHEN** a client requests `/api/v1/kernel/info` or `/api/v1/kernel/install`
- **THEN** the router has no such route (404), and no module imports `kernelAcquire`,
  `kernelUpdate` or `kernelLayout`

#### Scenario: Chromium resolution skips fingerprint-chromium
- **GIVEN** the only binary under `data/chromium` is `fingerprint-chromium`
- **WHEN** `getChromiumPath()` resolves a Chromium executable without `CHROMIUM_PATH`
- **THEN** the fingerprint-chromium binary is not selected
