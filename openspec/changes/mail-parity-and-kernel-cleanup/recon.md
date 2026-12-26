# Recon — mail-parity-and-kernel-cleanup

## What exists (verified)
- **Kernel surface**: `src/main/api/routes/kernel.ts` (`/api/v1/kernel/info|check-update|status|install`)
  mounted in `src/main/api/server.ts`; helpers `src/main/util/kernelAcquire.ts` (downloads
  fingerprint-chromium 148.0.7778.215), `kernelUpdate.ts` (GitHub latest check),
  `kernelLayout.ts`. `config.ts` has `kernelBaseDirs()`, `findFingerprintChromium()` and
  `getChromiumPath()` falling back to that kernel and scanning `data/chromium`.
  `extensions/webstore.ts` reads `getInstalledKernelVersion()` for Chrome Web Store
  `prodversion`. Renderer `Settings.tsx` renders `Browser Kernel (fingerprint-chromium)` with
  kernel state/effects and uses `api.kernelInfo/kernelStatus/kernelInstall/kernelCheckUpdate`.
  `launcher/chromium.ts` consumes `getChromiumPath()`; Fury is selected by
  `isFuryExecutable` and launched through `spawnFuryProcess`.
  Tests: `kernelAcquire.test.ts`, `kernelInstallRoute.test.ts`, `kernelLayout.test.ts`.
  `data/chromium/fingerprint-chromium` (425 MB) is present locally; no Fury installed.
- **Mail core**: `src/main/email/manager.ts` (1628 lines) — hand-rolled `SimpleImapSession`
  (LOGIN/LIST/STATUS/SELECT/SEARCH/FETCH/STORE/APPEND), account CRUD + vault, drafts/outbox,
  folder/message/flags APIs, cache table `email_messages_cache` keyed
  `(account_id, folder, uid)`. MIME `extractMimeParts` only returns `{text, html?}`; no
  attachments or headers (to/cc/in-reply-to). `readMessage` fetches `BODY[]`.
  `src/main/email/smtp.ts` uses nodemailer (text/html/cc/bcc/reply headers only).
- **Mail REST/UI/MCP**: `src/main/api/routes/email.ts` (417 lines) exposes accounts, folders,
  messages, flags, send, outbox, drafts; `Email.tsx` (1709 lines) is a 4-column client
  (accounts | folders | list | message+extracted codes) with account modal, composer
  (text/HTML textarea), drafts/outbox, flags, search; HTML is ignored in the view.
  MCP has 17 `email.*` tools; SDK has `client.email`.

## Blast radius / ownership
| Slice | Files | Notes |
|---|---|---|
| Kernel removal | `Settings.tsx`, `api.ts`, `i18n.tsx`, `api/server.ts`, `routes/kernel.ts`, `util/kernel*.ts`, `config.ts`, `extensions/webstore.ts`, `launcher/chromium.ts`, kernel tests | No new deps; keep engine panel intact. |
| MIME/IMAP/SMTP core | `src/main/email/manager.ts`, `smtp.ts`, `tests/unit/email*.test.ts` | Additive cache/draft columns; existing exports/overloads preserved. |
| REST/UI | `routes/email.ts`, `src/renderer/src/api.ts`, `pages/Email.tsx`, `i18n.tsx`, `tests/unit/email-routes.test.ts` | Envelope `{code,msg,data}`; keep codes flow and masked outputs. |

## Riskiest seams / decisions
- **IMAP wire parsing**: new verbs must tolerate fake/real server replies (UID MOVE unsupported
  -> COPY+STORE+EXPUNGE fallback). All new verbs go through tested `SimpleImapSession` and
  `imapQuote()`; UIDs validated digits.
- **MIME**: existing minimal parser is extended rather than adding a dependency; attachments
  are separated from body text and returned as base64. Tests cover multipart/mixed with
  attachment + alternative.
- **HTML safety**: render in `<iframe sandbox="" srcDoc=...>` with CSP
  `default-src 'none'; style-src 'unsafe-inline'; img-src data:`; remote images only after an
  explicit toggle. No `dangerouslySetInnerHTML` in the parent.
- **Kernel removal vs local data**: fallback removed from code; existing
  `data/chromium/fingerprint-chromium` files are NOT deleted (user data). Chromium profiles
  require Fury installed via Browser Engines.
- **No MCP/SDK expansion in this pass**: new management endpoints are UI/REST only; existing
  MCP/SDK mail surface stays valid. (Follow-up if agent parity for move/delete is wanted.)

## Acceptance check
`npx tsc -p tsconfig.main.json --noEmit` · `npx tsc -p src/renderer/tsconfig.json --noEmit` ·
targeted `vitest` suites (email, routes, mcp email, webstore, engines) ·
`npm run build:renderer`.
