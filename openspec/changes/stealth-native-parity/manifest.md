# Manifest — stealth-native-parity

Task: довести стелс до «полноценного пользователя»: нативные identity-конфиги
Fury и Camoucat, отказ от JS-расширения на Fury, устранение теллов JS-хуков и
нетрастед-событий автоматизации.

Sources: `openspec/changes/stealth-native-parity/proposal.md`,
`src/main/launcher/{furyConfig,camoucatConfig,chromium,firefox}.ts`,
`src/main/proxy/stealthInjection.ts`, `src/main/automation/fillVerify.ts`.

## Requirements

| ID | Requirement | Verbatim user quote |
|---|---|---|
| R01 | Fury (Chromium) остаётся основным Chromium-ядром, Camoucat (Firefox) — основным Firefox-ядром; legacy fingerprint-chromium/Camoufox остаются только fallback. | «А мы уже убрали старый on Google Chrome, и теперь у нас только Fury и этот firefox?» |
| R02 | Fury получает полный persona-конфиг (navigator/client hints/screen/WebGL/WebGPU/audio/voices/fonts/media devices/locale/noise/automation); JS-слой на Fury не загружается, чтобы не вносить JS-теллы и page/worker расхождения. | «Я хотел отойти от этого костыля, но при этом я не хочу пересобирать и вшивать в бинарник антидетект все эти штуки наши.» |
| R03 | Camoucat запускается с нативным `CAMOU_CONFIG_<n>` из seed/отпечатка профиля (Firefox UA, navigator, locale/timezone, screen, fonts, WebGL, voices, media devices, geolocation), persistent user-data-dir сохраняет сессию. | «чтобы была дополнительная защита и решения проблем описаных мной» |
| R04 | JS stealth-слой остаётся только fallback для стокового/legacy Chromium и для непокрытых поверхностей; его хуки имеют нативную форму: Proxy-based native toString, brand-check, методы на owning prototype (не own-свойства инстанса), дескрипторы WebIDL (`enumerable: true` у методов и геттеров, `toString` остаётся `enumerable: false`). | «все ограничения мы тоже как-то поправим, обойдем, допишем» |
| R05 | Автоматизация не создаёт заведомо неестественных событий: `browser.paste` использует доверенные пути (`document.execCommand('insertHTML')`, CDP `Input.insertText`) вместо синтетического `ClipboardEvent` с `isTrusted:false`; OS-буфер не затрагивается. | «Чтобы антифрод-система нас не распознавала как ботов, автоматизации и так далее.» |
| R06 | Онлайн-обновления Fury/Camoucat остаются совместимыми: движки качаются готовыми релизами, конфиги строятся в рантайме из профиля, пересборка бинарника не требуется. | «Я хочу пользоваться последними обновлениями этих браузеров» |
| R07 | Регрессионные проверки: unit-тесты Camoucat-конфига/launcher, Fury persona и отсутствия stealth-ext на Fury, дескрипторов/прототипов JS-хуков, trusted paste round-тестов; typecheck main. | «давай это все реализовывать» |
