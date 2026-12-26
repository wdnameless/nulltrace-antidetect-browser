# Interfaces — stealth-native-parity

## Boundaries

- `src/main/launcher/camoucatConfig.ts` (new): pure profile → Camoucat
  `CAMOU_CONFIG` object and chunked env builder; no filesystem/network.
  - `buildCamoucatConfig(cfg, { locale?, timezone?, firefoxMajor? }): Record<string, unknown>`
  - `buildCamoucatEnv(config, baseEnv?, osName?): Record<string, string>`
- `src/main/launcher/firefox.ts`: owns Firefox/Camoucat process lifecycle.
  - accepts full `LaunchConfig` (partial-compatible) including fingerprint,
    stealth, geolocation, screen override, proxy, locale, timezone;
  - passes `env` with `CAMOU_CONFIG_*` to `firefox.launchPersistentContext`.
- `src/main/launcher/chromium.ts`:
  - `buildChromiumArgs(cfg, proxyServer?, transportFlags?, opts?: { nativeEngine?: boolean })`;
  - `nativeEngine: true` produces no stealth extension (`stealthCfg` is
    undefined) and preserves `--load-extension` only for operator extensions.
- `src/main/launcher/furyConfig.ts`:
  - `buildFuryCoreConfig(cfg, { timezone?, locale? })` now also emits
    `speech.*`, `mediaDevices.*`, and `clientHints.mobile` from the profile.
- `src/main/proxy/stealthInjection.ts` (fallback only):
  - `hookMethod` emits `{writable:true, enumerable:true, configurable:true}`;
  - `hookInstanceMethod` walks to the owning prototype; receiver brand checks
    use the native getter / constructor.
- `src/main/automation/fillVerify.ts`:
  - `INSERT_HTML_FN` (trusted DOM editing command); synthetic paste helper
    removed.
- `src/main/scripts/scriptEngine.ts`:
  - `browser.paste` returns `{ pasted, outcome, verified, fallbackUsed }` with
    trusted insertion and read-back verification.

## Contracts preserved

- `LaunchConfig` shape and profile storage unchanged.
- Firefox managed API (`startFirefox/navigate/evaluate/getTitle/stopFirefox`)
  unchanged.
- Round facade `app.browser.*` verbs/signatures unchanged; paste envelope same
  fields with more truthful delivery (`fallbackUsed` means HTML command failed
  and trusted text insert was used).
- No new runtime dependency; engines remain upstream prebuilt archives.
