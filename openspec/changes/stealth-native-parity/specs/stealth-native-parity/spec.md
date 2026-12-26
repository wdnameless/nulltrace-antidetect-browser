# Stealth native parity — requirements

## ADDED Requirements

### Requirement: Fury launches without the JavaScript stealth extension

A native Fury launch SHALL pass the persona via the inherited-file carrier and
SHALL NOT generate or load the per-profile JS stealth extension. Operator
extensions SHALL remain loadable via `--load-extension`.

#### Scenario: Fury native launch has no stealth-ext
- **WHEN** `buildChromiumArgs` is called with `nativeEngine: true` and a
  fingerprint-profile stealth config
- **THEN** no `stealth-ext` directory is written
- **AND** `--load-extension` contains only operator extensions

#### Scenario: legacy fallback keeps its extension
- **WHEN** the same profile launches without `nativeEngine`
- **THEN** the stealth extension is generated and passed in `--load-extension`

### Requirement: Camoucat receives a native CAMOU_CONFIG identity

A Camoucat (Firefox) launch SHALL derive `CAMOU_CONFIG_<n>` chunks from the
profile's seed/fingerprint/stealth/geolocation data and pass them in the
launch environment. The config SHALL contain a platform-consistent Firefox UA,
navigator platform/cores/touch, locale, screen geometry, fonts, WebGL
vendor/renderer/extensions, voices, media-device counts, and geolocation when
present. The persistent user-data-dir, locale, timezone, proxy credentials and
start URLs SHALL be preserved.

#### Scenario: macOS profile maps to a Firefox macOS identity
- **WHEN** a Firefox profile has `platform: macos`
- **THEN** `navigator.platform` is `MacIntel`, the UA contains Macintosh and
  `Firefox/<major>.0`, and `screen.availHeight` follows the macOS chrome delta

#### Scenario: invalid timezone is not sent
- **WHEN** the profile timezone is not an IANA zone
- **THEN** `timezone` is omitted from the Camoucat config instead of failing
  the Chromium/Firefox launch; a valid timezone is forwarded

#### Scenario: env chunking is lossless and isolates stale chunks
- **WHEN** the serialized config exceeds one chunk
- **THEN** `CAMOU_CONFIG_1..n` join to the exact JSON and any inherited
  `CAMOU_CONFIG_*` keys are replaced

### Requirement: Fury persona covers voices and media devices natively

`buildFuryCoreConfig` SHALL include `speech` voices coherent with the profile
platform/locale (desktop `speech.voices`, mobile `speech.androidVoices`) and
`mediaDevices` input/output/video counts from the deterministic synthetic
device set. Client Hints SHALL report the profile's mobile flag and model.

#### Scenario: desktop Fury persona carries speech and media counts
- **WHEN** `buildFuryCoreConfig` builds a Windows desktop profile
- **THEN** `speech.voices` is non-empty and `mediaDevices.audioInputCount`,
  `audioOutputCount`, and `videoInputCount` are present

### Requirement: Fallback JS stealth hooks have native shape

For non-native fallback launches, hooked prototype methods SHALL be defined on
the owning prototype with `{writable:true, enumerable:true, configurable:true}`,
getters with `{enumerable:true, configurable:true}`, and `Function.prototype.toString`
with `enumerable:false`; instance methods SHALL never become own properties on
the instance. Hooked functions SHALL brand-check receivers and render as
`[native code]` even through a fresh realm's toString.

#### Scenario: hooked method descriptor matches WebIDL
- **WHEN** a fallback stealth script has hooked
  `CanvasRenderingContext2D.prototype.getImageData`
- **THEN** its descriptor is writable, enumerable, configurable and has a value

#### Scenario: inherited method hooks the owning prototype
- **WHEN** an instance inherits a method from a base prototype
- **THEN** the base prototype holds the hook, the subclass and instance hold
  no own hook, and the hooked call still works with a valid receiver

### Requirement: Paste automation uses trusted insertion

`app.browser.paste` SHALL insert rich HTML through the browser's own editing
command (`document.execCommand('insertHTML')`) and plain text through CDP
`Input.insertText`, verify the control by reading it back, and SHALL NOT
dispatch a synthetic `ClipboardEvent` (`isTrusted:false`) or write the OS
clipboard.

#### Scenario: HTML insert uses execCommand and reports verified outcome
- **WHEN** the round calls `app.browser.paste(..., { html })`
- **THEN** the CDP call invokes the trusted HTML-insert function, the result
  is verified from the control's value, and no key stream is emitted

#### Scenario: refused HTML falls back to trusted text insertion
- **WHEN** `execCommand('insertHTML')` returns false
- **THEN** the text is inserted via `keyboard.insertText`, the envelope has
  `fallbackUsed: true`, and the read-back result is reported
