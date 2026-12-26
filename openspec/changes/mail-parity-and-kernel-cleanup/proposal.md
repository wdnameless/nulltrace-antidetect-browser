# Proposal — Mail parity pass 2 + fingerprint-chromium removal

## Why

The desktop interface still shows the old **Browser Kernel (fingerprint-chromium)** panel and
its download/update API even though Chromium profiles now run on **Fury** and the
fingerprint-chromium approach was abandoned. Two browser panels in Settings → Updates is
misleading: one offers Fury/Camoucat, the other offers a legacy kernel that is no longer used.

The IMAP client works for accounts, folders, send and verification codes, but stops short of
the everyday Thunderbird behaviours an operator expects: HTML mail is returned by the backend
but never rendered, attachments are neither parsed nor sendable, drafts cannot carry
attachments, there is no reply-all, folders cannot be created/deleted, and messages cannot be
moved to Trash or another folder. Without those, mail still has to be finished in a separate
client.

## What Changes

- Remove the legacy fingerprint-chromium kernel panel, its `/api/v1/kernel/*` routes, its
  download/update utilities, its config fallback and its obsolete tests. Settings → Updates
  keeps only the Fury/Camoucat engine panel. Fury remains the Chromium executable.
- Extend the hand-rolled MIME parser to return attachments and headers, and expose them through
  message read; render HTML mail inside a sandboxed, script-blocked iframe with remote images
  blocked by default.
- Extend SMTP send and drafts with attachments (and persist draft attachments).
- Add IMAP management verbs (CREATE / DELETE folder, MOVE or COPY+delete, mark-all-read) and
  quote every IMAP argument so folder names and credentials cannot inject commands.
- Add reply-all, attachment download/list, folder create/delete, message move/delete and
  mark-all-read in the IMAP page.

## Capabilities

### New Capabilities
- `mail-thunderbird-parity`: attachments (receive/send/drafts), safe HTML rendering,
  reply-all, folder create/delete, message move/delete and mark-all-read.
- `legacy-kernel-removal`: the fingerprint-chromium UI, routes and fallback are removed;
  Fury remains the Chromium engine.

### Modified Capabilities
- None

## Impact

- Removed: `src/main/api/routes/kernel.ts`, `src/main/util/kernelAcquire.ts`,
  `src/main/util/kernelUpdate.ts`, `src/main/util/kernelLayout.ts`, obsolete kernel tests.
- Changed: `src/main/config.ts`, `src/main/extensions/webstore.ts`, `src/main/api/server.ts`,
  `src/renderer/src/pages/Settings.tsx`, `src/renderer/src/api.ts`, `src/renderer/src/i18n.tsx`.
- Changed: `src/main/email/manager.ts`, `src/main/email/smtp.ts`,
  `src/main/api/routes/email.ts`, `src/renderer/src/pages/Email.tsx`,
  `src/renderer/src/api.ts`, `src/renderer/src/i18n.tsx`.
- No new dependencies; additive SQLite `attachments` columns on `email_drafts` and
  recipient/threading columns on the message cache.
