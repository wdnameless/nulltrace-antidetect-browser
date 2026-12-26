# Proposal — stealth-native-parity

## Why

Fury and Camoucat already do kernel/native fingerprint spoofing, but the
Chromium launcher still loaded the JavaScript stealth extension on Fury even
though Fury's persona covers the same surfaces. That reintroduced detectable
JS patches and page/worker disagreement. Camoucat launched through Playwright
with only locale/timezone/proxy and received no profile fingerprint at all,
so Firefox profiles were not a coherent full user identity. The round layer
also produced an `isTrusted:false` synthetic paste event.

## What Changes

- Build a native Camoucat `CAMOU_CONFIG_<n>` from the same profile seed and
  fingerprint data used for Fury, and pass it to the persistent Firefox launch.
- Skip the JS stealth extension for Fury native launches; keep it strictly as
  fallback for legacy/stock Chromium and uncovered surfaces.
- Extend the Fury persona with native speech voices and media-device counts
  (already supported by Fury core patches) and correct mobile client hint fields.
- Make remaining fallback JS hooks native-shaped: own the hook on the owning
  prototype, make WebIDL method descriptors enumerable like native, keep the
  native-valued `toString` descriptor, and brand-check receivers.
- Replace the synthetic paste event with trusted editing commands
  (`execCommand('insertHTML')`, CDP `Input.insertText`) while preserving
  read-back verification and never touching the OS clipboard.
- Add unit and integration tests for every above behavior.

## Impact

`src/main/launcher/camoucatConfig.ts` (new), `src/main/launcher/firefox.ts`,
`src/main/launcher/furyConfig.ts`, `src/main/launcher/chromium.ts`,
`src/main/fingerprints/webglExtensions.ts` (new),
`src/main/proxy/stealthInjection.ts`,
`src/main/automation/fillVerify.ts`, `src/main/scripts/scriptEngine.ts`,
`skills/nulltrace-browser/references/round-guide.md`, tests.

## Non-goals

No browser rebuild, no new binary patching, no OS clipboard borrowing, no new
third-party launcher dependency for Camoucat.
