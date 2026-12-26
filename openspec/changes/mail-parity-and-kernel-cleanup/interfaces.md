# Interfaces — mail-parity-and-kernel-cleanup

Trace: R01 (legacy kernel removal) · R02 (MIME/attachments/HTML) · R03 (mail management) ·
R04 (regression/security) · R05 (verification).

## 1. Removed legacy kernel surface (R01)

```
DELETE src/main/api/routes/kernel.ts
DELETE src/main/util/kernelAcquire.ts
DELETE src/main/util/kernelUpdate.ts
DELETE src/main/util/kernelLayout.ts
```
`src/main/api/server.ts` no longer mounts kernel routes.
`src/main/config.ts`:
- remove `kernelBaseDirs()` and `findFingerprintChromium()`
- `getChromiumPath(): string` priority becomes `CHROMIUM_PATH` env -> Fury engine -> system
  Chrome paths -> platform PATH name; the `data/chromium` recursive scan is removed.
`src/main/extensions/webstore.ts`:
- `getEngineMajorVersion(): string` reads Fury's known Chrome major from `launcher/furyConfig`
  instead of `getInstalledKernelVersion()`; default fallback unchanged.
Renderer:
- `Settings.tsx`: remove kernel state/effects/JSX, keep `BrowserEnginesSettings`.
- `api.ts`: remove `kernelInfo`, `kernelStatus`, `kernelInstall`, `kernelCheckUpdate`.
- `i18n.tsx`: remove strings used only by the removed panel.

## 2. Mail core (`src/main/email/manager.ts`, R02/R03)

Existing exports keep their names and overloads; additions:

```ts
export interface EmailAttachment {
  filename: string;
  contentType: string;
  size: number;
  contentBase64: string;
}
export interface ExtractedMime {
  text: string;
  html?: string;
  attachments?: EmailAttachment[];
  headers?: { to?: string[]; cc?: string[]; inReplyTo?: string; references?: string[]; messageId?: string };
}
export function extractMimeParts(raw: string): ExtractedMime // backwards compatible

// IMAP management (all reject CR/LF in names; arguments quoted)
export async function createFolder(accountId: string, name: string): Promise<void>
export async function deleteFolder(accountId: string, name: string): Promise<void>
export async function moveMessage(accountId: string, folder: string, uid: string, toFolder: string): Promise<void>
export async function deleteMessage(accountId: string, folder: string, uid: string): Promise<void>
export async function markAllRead(accountId: string, folder: string): Promise<void>

// Extensions to existing shapes
EmailMessageSummary: + to?: string[]; cc?: string[]
EmailMessageDetail:  + attachments?: EmailAttachment[]; folder?: string
DraftInput / Draft:  + attachments?: EmailAttachment[] (JSON persisted)
```

IMAP wire behaviour:
- `createFolder`: `CREATE "<name>"`; `deleteFolder`: `DELETE "<name>"` (refuses INBOX).
- `moveMessage`: `UID MOVE <uid> "<to>"`; on `NO`/`BAD`, fallback `UID COPY`, `UID STORE
  +FLAGS (\Deleted)`, `EXPUNGE`.
- `deleteMessage`: tries folder `Trash`; if deleting in Trash or Trash missing, `UID STORE
  +FLAGS (\Deleted)` + `EXPUNGE`.
- `markAllRead`: no-op for empty folder, else `UID STORE 1:* +FLAGS (\Seen)`.
- Every folder/username/password interpolated into an IMAP command goes through
  `imapQuote()` (escapes `\` and `"`, rejects CR/LF); UIDs are validated as digits.
- `readMessage` uses `BODY.PEEK[]` (no implicit \Seen) and returns parsed `attachments`,
  `to`/`cc`, `html`, `text`.

## 3. SMTP (`src/main/email/smtp.ts`, R02)

```ts
SendInput: + attachments?: EmailAttachmentInput[] // { filename, contentType?, contentBase64 }
```
Maps to nodemailer `attachments: [{ filename, content: Buffer, contentType }]`; signature and
Sent APPEND/outbox logic unchanged.

## 4. REST `/api/v1/email` (R02/R03, envelope `{code,msg,data}`)

```
POST   /accounts/:id/folders                 { name }        -> 201-style ok
DELETE /accounts/:id/folders/:folder
POST   /accounts/:id/folders/:folder/messages/:uid/move { to }
DELETE /accounts/:id/folders/:folder/messages/:uid
POST   /accounts/:id/folders/:folder/mark-all-read
POST   /accounts/:id/send                     + attachments[] in zod schema
POST   /accounts/:id/drafts                   + attachments[]
```
Folder path params are decoded by Express; CR/LF/quote validation happens in manager.
Zod: attachments array (max 20) each `{ filename: 1..255, contentType?: string,
contentBase64: string }`; `to` folder 1..255.

## 5. Renderer API + UI (`src/renderer/src/api.ts`, `Email.tsx`, R02/R03)

`api.ts` additions:
```ts
emailFolderCreate(accountId, name)
emailFolderDelete(accountId, folder)
emailMessageMove(accountId, folder, uid, to)
emailMessageDelete(accountId, folder, uid)
emailFolderMarkAllRead(accountId, folder)
```
`Email.tsx`:
- Safe HTML view: if `selectedMessage.html` exists, render `<iframe sandbox="" srcDoc=...>`
  with CSP blocking scripts and external images; toggle "Show remote images"; toggle
  HTML/Plain text.
- Attachments: list name/size/content-type in message view with Download button; composer has
  file picker (read as base64), chips with remove; saved/loaded in drafts.
- Reply all button; recipients parsed from `selectedMessage.from/to/cc`, excluding account email.
- Folder sidebar: add-folder button; delete control for non-system folders.
- Message actions: Move (select target folder), Delete, Mark all read in the list header.
- Keep codes extraction, flags, search, drafts, outbox flows intact.

## 6. Owners / boundaries

| Slice | Files | Owner |
|---|---|---|
| Kernel removal | `src/main/api/routes/kernel.ts`, `src/main/api/server.ts`, `src/main/config.ts`, `src/main/util/kernel*.ts`, `src/main/extensions/webstore.ts`, `src/renderer/src/pages/Settings.tsx`, `src/renderer/src/api.ts`, `src/renderer/src/i18n.tsx`, kernel tests | orchestrator/fixer |
| MIME + IMAP + SMTP core | `src/main/email/manager.ts`, `src/main/email/smtp.ts`, `tests/unit/email*.test.ts` | orchestrator/fixer |
| REST + UI | `src/main/api/routes/email.ts`, `src/renderer/src/api.ts`, `src/renderer/src/pages/Email.tsx`, `src/renderer/src/i18n.tsx`, `tests/unit/email-routes.test.ts` | orchestrator/fixer |
