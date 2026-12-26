# Tasks — stealth-native-parity

- [ ] 1. Build native Camoucat config (`CAMOU_CONFIG` chunking) from profile
  fingerprint/stealth/geolocation/fonts/voices/media devices, and launch
  Camoucat persistent context with it (Firefox UA from installed engine major).
- [ ] 2. Skip stealth extension generation/loading for Fury native launches,
  keep user extensions; keep legacy/stock fallback path unchanged.
- [ ] 3. Complete Fury persona: speech voices/androidVoices, media device
  counts, mobile client hint flag.
- [ ] 4. Fallback JS-layer shape: owning prototype hook, enumerable WebIDL
  method descriptors, `toString` unchanged descriptor, inherited-method test.
- [ ] 5. Trusted paste: replace synthetic `ClipboardEvent` with
  `execCommand('insertHTML')` / CDP `insertText`, update round tests and guide.
- [ ] 6. Verify: `tsc -p tsconfig.main.json --noEmit`, targeted unit suites,
  round integration tests; no OS clipboard write; no stealth-ext on Fury.
