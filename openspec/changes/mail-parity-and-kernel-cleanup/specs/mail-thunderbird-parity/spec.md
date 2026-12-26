## ADDED Requirements

### Requirement: HTML mail renders safely without scripts or remote tracking
`readMessage` MUST expose the HTML part when present, and the UI MUST render it inside a
sandboxed iframe whose CSP blocks scripts and remote images by default, with an explicit
opt-in to load remote images.

#### Scenario: HTML body renders in a sandbox
- **WHEN** a message has a `text/html` part
- **THEN** the message view renders it in an iframe with `sandbox` and a CSP that allows no
  scripts and no external image origins until the operator enables remote images

#### Scenario: Plain-text fallback still works
- **WHEN** a message has only `text/plain`
- **THEN** the body still renders as preformatted text

### Requirement: Attachments are parsed from incoming mail and sendable
The MIME parser MUST extract attachment metadata and base64 content from multipart messages;
message read MUST return them; SMTP send and drafts MUST accept attachments with filename,
content type and base64 content.

#### Scenario: Read a message with an attachment
- **GIVEN** a raw MIME message with `Content-Disposition: attachment; filename="report.pdf"`
- **WHEN** `extractMimeParts` / `readMessage` parses it
- **THEN** the attachment is listed with filename, content type, size and decodable base64
  content, and it is not folded into the message text

#### Scenario: Send with an attachment
- **GIVEN** a composer draft carrying one attachment
- **WHEN** the message is sent
- **THEN** nodemailer receives the attachment buffer under its filename and content type, and
  the outbox records the result as before

### Requirement: Reply-all builds recipients from the original message
Message summaries/details MUST carry To and Cc addresses; the UI MUST provide Reply all that
addresses the original sender plus all original recipients except the account's own address.

#### Scenario: Reply-all excludes self
- **GIVEN** a message from `a@x.io` to `me@x.io, b@x.io` with Cc `c@x.io`
- **WHEN** Reply all is chosen for account `me@x.io`
- **THEN** the composer To/Cc contains `a@x.io`, `b@x.io` and `c@x.io` without `me@x.io`

### Requirement: Folder and message management
The IMAP client MUST support creating and deleting folders, moving messages between folders
(delete moves to Trash when present, otherwise marks deleted and expunges), and marking all
messages in a folder read. All folder names and credentials passing to IMAP commands MUST be
quoted and CR/LF-rejected.

#### Scenario: Create and delete a folder
- **GIVEN** an account on a fake IMAP server
- **WHEN** `createFolder` and `deleteFolder` are called
- **THEN** `CREATE "name"` and `DELETE "name"` are issued and INBOX cannot be deleted

#### Scenario: Move a message
- **GIVEN** a message UID in INBOX
- **WHEN** `moveMessage` is called with target `Archive`
- **THEN** the server receives `UID MOVE` (or COPY + STORE \Deleted + EXPUNGE on refusal) and
  the local cache row is removed from the source folder

#### Scenario: Mark all read
- **GIVEN** a non-empty folder
- **WHEN** `markAllRead` is called
- **THEN** `UID STORE 1:* +FLAGS (\Seen)` is issued and cached flags are updated

#### Scenario: Injection is refused
- **GIVEN** a folder name containing a quote or CR/LF
- **WHEN** any folder command is built
- **THEN** CR/LF is rejected and quotes are backslash-escaped so the server sees one argument
