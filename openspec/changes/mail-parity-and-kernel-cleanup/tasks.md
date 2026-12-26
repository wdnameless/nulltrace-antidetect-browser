# Tasks — mail-parity-and-kernel-cleanup

Trace: R01→T1 · R02→T2,T3 · R03→T2,T3 · R04→T2,T3,T4 · R05→T4.

## T1. Remove fingerprint-chromium kernel surface
Zone: `src/renderer/src/pages/Settings.tsx`, `src/renderer/src/api.ts`, `src/renderer/src/i18n.tsx`,
`src/main/api/server.ts`, `src/main/api/routes/kernel.ts`, `src/main/util/kernel*.ts`,
`src/main/config.ts`, `src/main/extensions/webstore.ts`, `src/main/launcher/chromium.ts`,
`tests/unit/kernel*.test.ts` · R01,R04
- [ ] 1.1 Remove the Browser Kernel panel + kernel state/handlers/effect from Settings; remove
      renderer kernel API methods and panel-only i18n keys.
- [ ] 1.2 Delete `/api/v1/kernel` routes, `kernelAcquire.ts`, `kernelUpdate.ts`,
      `kernelLayout.ts`; unmount the router in `server.ts`.
- [ ] 1.3 `getChromiumPath()`: drop fingerprint-chromium lookup and data-dir scan; keep
      `CHROMIUM_PATH` -> Fury -> system Chrome -> PATH. Update launcher error wording.
- [ ] 1.4 `webstore.getEngineMajorVersion()` uses Fury info / known Chrome major instead of
      `getInstalledKernelVersion`.
- [ ] 1.5 Delete obsolete kernel tests; grep confirms no remaining imports of deleted modules.
- Accept: renderer/main typecheck green; no active code imports kernel* utilities; Settings
  renders only the Fury/Camoucat panel.

## T2. Mail core: MIME attachments/headers, IMAP management, SMTP + draft attachments
Zone: `src/main/email/manager.ts`, `src/main/email/smtp.ts`, `tests/unit/email.test.ts`,
`tests/unit/email-t1.test.ts` · R02,R03,R04
- [ ] 2.1 MIME parser: parse multipart recursively; separate attachment parts
      (Content-Disposition attachment / filename) from text/html; decode base64 and
      quoted-printable; return `attachments` and `headers` (to/cc/inReplyTo/references).
- [ ] 2.2 `readMessage`: fetch `BODY.PEEK[]`; return attachments, html/text, to/cc headers; store
      to/cc/in-reply-to in cache columns (additive migration) so cache fallback retains them.
- [ ] 2.3 IMAP management verbs: `createFolder`, `deleteFolder`, `moveMessage` (UID MOVE with
      COPY+STORE+EXPUNGE fallback), `deleteMessage` (Trash move or delete/expunge),
      `markAllRead`; cache updates on success.
- [ ] 2.4 Add `imapQuote()` (escape `\`/`"`, reject CR/LF) and UID validation; apply to every
      folder/credential interpolation in manager and APPEND.
- [ ] 2.5 Drafts: additive `attachments` column; `DraftInput/Draft` carry attachments JSON;
      SMTP `SendInput.attachments` maps to nodemailer attachments.
- [ ] 2.6 Unit tests: MIME attachment parse (text not polluted), header parse, create/delete
      folder commands, move/delete fallback commands, mark-all-read, injection rejection,
      send-with-attachment, draft attachment round-trip.
- Accept: `vitest run tests/unit/email.test.ts tests/unit/email-t1.test.ts` green.

## T3. REST + renderer API + IMAP UI
Zone: `src/main/api/routes/email.ts`, `src/renderer/src/api.ts`,
`src/renderer/src/pages/Email.tsx`, `src/renderer/src/i18n.tsx`,
`tests/unit/email-routes.test.ts` · R02,R03,R04
- [ ] 3.1 Routes: folder create/delete, message move/delete, mark-all-read; extend send/draft
      zod schemas for attachments (max 20, base64).
- [ ] 3.2 `api.ts`: methods for the new routes + attachment types on SendEmailInput/EmailDraftInput.
- [ ] 3.3 `Email.tsx`: sandboxed HTML iframe with CSP/no-remote-images default + toggle;
      attachment list/download; composer file attachments and chips; reply-all; folder
      add/delete; move/delete message; mark all read; preserve existing flows.
- [ ] 3.4 i18n strings (RU/EN) for new controls; route tests for new endpoints and validation.
- Accept: routes tests green; renderer typecheck + vite build green.

## T4. Verification
Zone: verification only · R04,R05
- [ ] 4.1 `npx tsc -p tsconfig.main.json --noEmit` and `src/renderer/tsconfig.json --noEmit`.
- [ ] 4.2 `npx vitest run tests/unit/email.test.ts tests/unit/email-t1.test.ts
      tests/unit/email-routes.test.ts tests/unit/mcp/emailTools.test.ts
      tests/unit/extensions/webstore.test.ts tests/unit/engines/engineManager.test.ts`.
- [ ] 4.3 `npm run build:renderer`; confirm no kernel* imports remain (`grep`).
- [ ] 4.4 Blind oracle acceptance pass against manifest and runtime evidence.
