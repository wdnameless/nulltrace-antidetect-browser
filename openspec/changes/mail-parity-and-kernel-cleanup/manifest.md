# Requirements manifest — mail parity pass 2 + fingerprint-chromium removal

Lane: T2. User message 2026-12-24 (current session).

| ID | Verbatim user quote | Requirement | Evidence |
|---|---|---|---|
| R01 | «Во-первых, вот этот фингерпринт Chromium, мы от него отказались.» | Remove the old fingerprint-chromium UI panel and its kernel routes/download-update/fallback; keep Fury as the Chromium engine. | Settings no longer renders `Browser Kernel (fingerprint-chromium)`; `/api/v1/kernel/*` gone; no fingerprint-chromium fallback in `getChromiumPath`; kernel tests removed/updated. |
| R02 | «Во-вторых, давай доделаем наш аймап. Я хочу, чтобы он был примерно как Тандерберд по функционалу.» | Finish the IMAP client toward Thunderbird: HTML mail rendered safely, incoming attachments listed/downloadable, outgoing attachments + drafts, reply-all. | `extractMimeParts` returns attachments/headers; `smtp.sendMail` forwards attachments; `Email.tsx` renders sandboxed HTML, attachment list/download, composer attachments, reply-all. |
| R03 | «Я хочу, чтобы он был примерно как Тандерберд по функционалу.» | Thunderbird-like organisation: create/delete folders, move/delete messages, mark all read in a folder, quoted IMAP arguments. | IMAP new verbs + REST routes + UI controls; unit tests against fake IMAP server; injection test for CR/LF/quote. |
| R04 | implicit (repo law: existing mail behavior must not break; secrets stay secret) | Existing account/flags/send/drafts/outbox/codes flows and masked outputs remain intact; passwords never returned. | Existing email suites unmodified green + new tests; masked shapes unchanged. |
| R05 | implicit (verification gate) | Targeted tests, typecheck and renderer build pass after the last edit. | Executed `vitest` email/mcp/webstore suites, `tsc` main+renderer, `vite build`. |

## Status

| ID | Status |
|---|---|
| R01 | in-spec |
| R02 | in-spec |
| R03 | in-spec |
| R04 | in-spec |
| R05 | in-spec |
