import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
import * as net from 'net';
import { initDb, closeDb, getDb } from '../../src/main/db';
import { migrate } from '../../src/main/db/schema';
import {
  createAccount,
  ensureEmailTables,
  setSecretCipher,
  resetSecretCiphers,
  listMessages,
  readMessage,
  saveDraft,
  listDrafts,
  createFolder,
  deleteFolder,
  moveMessage,
  deleteMessage,
  markAllRead,
  extractMimeParts,
  type SocketFactory,
} from '../../src/main/email/manager';
import { sendMail, setMailTransportFactory, type MailTransportFactory } from '../../src/main/email/smtp';

const TEST_CIPHER = {
  encrypt: (plain: string) => Buffer.from(`test-enc:${plain}`, 'utf8'),
  decrypt: (data: Buffer) => data.toString('utf8').replace(/^test-enc:/, ''),
};

describe('Thunderbird parity mail core: MIME attachments, headers, IMAP management', () => {
  let server: net.Server;
  let port = 0;
  const commands: string[] = [];
  let trashAvailable = false;

  beforeAll(async () => {
    await initDb();
  });

  afterAll(() => {
    closeDb();
  });

  beforeEach(async () => {
    await initDb();
    const db = getDb();
    migrate(db);
    ensureEmailTables(db);
    setSecretCipher(TEST_CIPHER);
    commands.length = 0;
    trashAvailable = false;

    await new Promise<void>((resolve) => {
      server = net.createServer((socket) => {
        socket.on('error', () => {});
        const write = (data: string) => {
          if (!socket.destroyed && socket.writable) socket.write(data);
        };
        write('* OK IMAP4rev1 ready\r\n');
        let buffer = '';
        socket.on('data', (chunk) => {
          buffer += chunk.toString('utf8');
          while (buffer.includes('\r\n')) {
            const idx = buffer.indexOf('\r\n');
            const line = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            commands.push(line);
            const parts = line.split(' ');
            const tag = parts[0];
            const cmd = (parts[1] || '').toUpperCase();
            const uidCmd = cmd === 'UID' ? (parts[2] || '').toUpperCase() : '';

            if (cmd === 'LOGIN') {
              write(`${tag} OK LOGIN completed\r\n`);
            } else if (cmd === 'LIST') {
              write('* LIST (\\HasNoChildren) "/" "INBOX"\r\n');
              write('* LIST (\\HasNoChildren) "/" "Sent"\r\n');
              write('* LIST (\\HasNoChildren) "/" "Archive"\r\n');
              if (trashAvailable) write('* LIST (\\HasNoChildren) "/" "Trash"\r\n');
              write(`${tag} OK LIST completed\r\n`);
            } else if (cmd === 'STATUS') {
              write('* STATUS "INBOX" (UNSEEN 2)\r\n');
              write(`${tag} OK STATUS completed\r\n`);
            } else if (cmd === 'SELECT') {
              write('* 2 EXISTS\r\n');
              write(`${tag} OK SELECT completed\r\n`);
            } else if (cmd === 'CREATE' || cmd === 'DELETE' || cmd === 'EXPUNGE') {
              write(`${tag} OK ${cmd} completed\r\n`);
            } else if (uidCmd === 'MOVE') {
              // Force the documented COPY + STORE \Deleted + EXPUNGE fallback.
              write(`${tag} NO MOVE unsupported\r\n`);
            } else if (uidCmd === 'COPY') {
              if (/"Trash"/i.test(line) && !trashAvailable) write(`${tag} NO [TRYCREATE] no Trash folder\r\n`);
              else write(`${tag} OK COPY completed\r\n`);
            } else if (uidCmd === 'STORE') {
              write(`* 1 FETCH (UID 101 FLAGS (\\Seen \\Flagged))\r\n`);
              write(`${tag} OK STORE completed\r\n`);
            } else if (uidCmd === 'FETCH' || cmd === 'FETCH') {
              if (line.includes('ENVELOPE')) {
                write('* 1 FETCH (UID 101 FLAGS () ENVELOPE ("Sat, 13 Sep 2026 10:00:00 +0000" "Hello" (("A" NIL "a" "x.io")) NIL NIL (("B" NIL "b" "x.io")) (("C" NIL "c" "x.io")) NIL NIL "<m1@x.io>"))\r\n');
                write(`${tag} OK FETCH completed\r\n`);
              } else {
                write(`* 1 FETCH (UID 101 BODY[] {5}\r\nhello)\r\n`);
                write(`${tag} OK FETCH completed\r\n`);
              }
            } else if (cmd === 'LOGOUT') {
              write('* BYE logging out\r\n');
              write(`${tag} OK LOGOUT completed\r\n`);
              socket.end();
            } else {
              write(`${tag} OK completed\r\n`);
            }
          }
        });
      });
      server.listen(0, '127.0.0.1', () => {
        port = (server.address() as net.AddressInfo).port;
        resolve();
      });
    });
  });

  afterEach(async () => {
    setMailTransportFactory(null);
    resetSecretCiphers();
    closeDb();
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });


  const factory = (): SocketFactory => (opts) => net.connect({ host: opts.host, port: opts.port });

  async function account(extra: Record<string, unknown> = {}) {
    return createAccount(getDb(), {
      email: 'me@x.io',
      host: '127.0.0.1',
      port,
      username: 'me@x.io',
      password: 'pw',
      ...extra,
    });
  }

  it('extractMimeParts separates multipart attachments from text and parses headers', () => {
    const raw = [
      'From: Alice <alice@x.io>',
      'To: Me <me@x.io>, Bob <bob@x.io>',
      'Cc: Carl <carl@x.io>',
      'Message-ID: <m1@x.io>',
      'In-Reply-To: <parent@x.io>',
      'References: <root@x.io> <parent@x.io>',
      'Content-Type: multipart/mixed; boundary="MIX"',
      '',
      '--MIX',
      'Content-Type: multipart/alternative; boundary="ALT"',
      '',
      '--ALT',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Hello attachment world',
      '--ALT',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<p>Hello <b>attachment</b> world</p>',
      '--ALT--',
      '--MIX',
      'Content-Type: application/pdf; name="report.pdf"',
      'Content-Disposition: attachment; filename="report.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      'JVBERi0xLjQ=',
      '--MIX--',
      '',
    ].join('\r\n');
    const parts = extractMimeParts(raw);
    expect(parts.text).toContain('Hello attachment world');
    expect(parts.html).toContain('<b>attachment</b>');
    expect(parts.attachments).toHaveLength(1);
    expect(parts.attachments?.[0].filename).toBe('report.pdf');
    expect(parts.attachments?.[0].contentType).toBe('application/pdf');
    expect(Buffer.from(parts.attachments?.[0].contentBase64 ?? '', 'base64').toString('utf8')).toBe('%PDF-1.4');
    expect(parts.text).not.toContain('JVBERi0xLjQ=');
    expect(parts.headers?.to).toEqual(['me@x.io', 'bob@x.io']);
    expect(parts.headers?.cc).toEqual(['carl@x.io']);
    expect(parts.headers?.messageId).toBe('<m1@x.io>');
    expect(parts.headers?.inReplyTo).toBe('<parent@x.io>');
    expect(parts.headers?.references).toEqual(['<root@x.io>', '<parent@x.io>']);
  });

  it('readMessage returns recipients, threading and attachments from the raw MIME', async () => {
    const rawMime = [
      'From: Alice <alice@x.io>',
      'To: Me <me@x.io>',
      'Cc: Carl <carl@x.io>',
      'Subject: Report',
      'Message-ID: <m2@x.io>',
      'In-Reply-To: <parent@x.io>',
      'References: <root@x.io> <parent@x.io>',
      'Content-Type: multipart/mixed; boundary="MIX"',
      '',
      '--MIX',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'body text 482910',
      '--MIX',
      'Content-Type: text/plain; name="notes.txt"',
      'Content-Disposition: attachment; filename="notes.txt"',
      '',
      'attachment payload',
      '--MIX--',
      '',
    ].join('\r\n');
    const rawServer = net.createServer((socket) => {
      socket.on('error', () => {});
      const write = (data: string) => { if (!socket.destroyed) socket.write(data); };
      write('* OK IMAP4rev1 ready\r\n');
      let buffer = '';
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        while (buffer.includes('\r\n')) {
          const idx = buffer.indexOf('\r\n');
          const line = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          const parts = line.split(' ');
          const tag = parts[0];
          const cmd = (parts[1] || '').toUpperCase();
          const uidCmd = cmd === 'UID' ? (parts[2] || '').toUpperCase() : '';
          if (cmd === 'LOGIN') write(`${tag} OK LOGIN\r\n`);
          else if (cmd === 'SELECT') write(`* 1 EXISTS\r\n${tag} OK SELECT\r\n`);
          else if (uidCmd === 'FETCH') {
            write(`* 1 FETCH (UID 101 BODY[] {${Buffer.byteLength(rawMime, 'utf8')}}\r\n${rawMime})\r\n`);
            write(`${tag} OK FETCH\r\n`);
          } else if (cmd === 'LOGOUT') {
            write(`${tag} OK LOGOUT\r\n`);
            socket.end();
          } else write(`${tag} OK\r\n`);
        }
      });
    });
    const rawPort = await new Promise<number>((resolve) => {
      rawServer.listen(0, '127.0.0.1', () => resolve((rawServer.address() as net.AddressInfo).port));
    });
    try {
      const db = getDb();
      const acc = await createAccount(db, {
        email: 'me@x.io', host: '127.0.0.1', port: rawPort, username: 'me@x.io', password: 'pw',
      });
      const detail = await readMessage(db, acc.id, '101', 'INBOX', factory());
      expect(detail.text).toContain('body text 482910');
      expect(detail.to).toEqual(['me@x.io']);
      expect(detail.cc).toEqual(['carl@x.io']);
      expect(detail.messageId).toBe('<m2@x.io>');
      expect(detail.inReplyTo).toBe('<parent@x.io>');
      expect(detail.references).toEqual(['<root@x.io>', '<parent@x.io>']);
      expect(detail.attachments).toHaveLength(1);
      expect(detail.attachments?.[0].filename).toBe('notes.txt');
      expect(Buffer.from(detail.attachments?.[0].contentBase64 ?? '', 'base64').toString('utf8')).toBe('attachment payload');
    } finally {
      await new Promise<void>((resolve) => rawServer.close(() => resolve()));
    }
  });

  it('createFolder quotes names and rejects CR/LF injection', async () => {
    const db = getDb();
    const acc = await account();
    await createFolder(db, acc.id, 'My "Folder"', factory());
    expect(commands.join('\n')).toMatch(/CREATE "My \\"Folder\\""/);
    await expect(createFolder(db, acc.id, 'Bad\r\nA1 DELETE "INBOX"', factory())).rejects.toThrow(/Invalid folder name/);
    expect(commands.join('\n')).not.toMatch(/DELETE "INBOX"/i);
  });

  it('deleteFolder refuses INBOX and removes cache rows for other folders', async () => {
    const db = getDb();
    const acc = await account();
    await expect(deleteFolder(db, acc.id, 'INBOX', factory())).rejects.toThrow(/Cannot delete INBOX/);
    expect(commands.join('\n')).not.toMatch(/DELETE "INBOX"/i);
    db.prepare(`
      INSERT INTO email_messages_cache (id, account_id, uid, subject, from_addr, date, created_at, folder)
      VALUES ('c1', ?, '101', 's', 'a@x.io', 'd', 1, 'Archive')
    `).run(acc.id);
    await deleteFolder(acc.id, 'Archive', factory());
    expect(commands.join('\n')).toMatch(/DELETE "Archive"/);
    const row = db.prepare("SELECT COUNT(*) AS n FROM email_messages_cache WHERE account_id = ? AND folder = 'Archive'").get(acc.id) as { n: number };
    expect(row.n).toBe(0);
  });

  it('moveMessage falls back to COPY + STORE + EXPUNGE and clears the source cache row', async () => {
    const db = getDb();
    const acc = await account();
    await listMessages(db, acc.id, 'INBOX', undefined, factory());
    commands.length = 0;
    await moveMessage(db, acc.id, 'INBOX', '101', 'Archive', factory());
    const log = commands.join('\n');
    expect(log).toMatch(/SELECT "INBOX"/);
    expect(log).toMatch(/UID MOVE 101 "Archive"/);
    expect(log).toMatch(/UID COPY 101 "Archive"/);
    expect(log).toMatch(/UID STORE 101 \+FLAGS \(\\Deleted\)/);
    expect(log).toMatch(/\bEXPUNGE\b/);
    const row = db.prepare('SELECT COUNT(*) AS n FROM email_messages_cache WHERE account_id = ? AND folder = ? AND uid = ?').get(acc.id, 'INBOX', '101') as { n: number };
    expect(row.n).toBe(0);
  });

  it('deleteMessage expunges the source folder when Trash is unavailable', async () => {
    const db = getDb();
    const acc = await account();
    await listMessages(db, acc.id, 'INBOX', undefined, factory());
    commands.length = 0;
    await deleteMessage(db, acc.id, 'INBOX', '101', factory());
    const log = commands.join('\n');
    expect(log).not.toMatch(/UID MOVE 101 "Trash"/);
    expect(log).not.toMatch(/UID COPY 101 "Trash"/);
    expect(log).toMatch(/UID STORE 101 \+FLAGS \(\\Deleted\)/);
    expect(log).toMatch(/\bEXPUNGE\b/);
    const row = db.prepare('SELECT COUNT(*) AS n FROM email_messages_cache WHERE account_id = ? AND folder = ? AND uid = ?').get(acc.id, 'INBOX', '101') as { n: number };
    expect(row.n).toBe(0);
  });

  it('deleteMessage moves to Trash when a Trash folder exists', async () => {
    const db = getDb();
    const acc = await account();
    trashAvailable = true;
    await listMessages(db, acc.id, 'INBOX', undefined, factory());
    commands.length = 0;
    await deleteMessage(db, acc.id, 'INBOX', '101', factory());
    const log = commands.join('\n');
    expect(log).toMatch(/UID MOVE 101 "Trash"/);
    expect(log).toMatch(/UID COPY 101 "Trash"/);
    expect(log).toMatch(/\bEXPUNGE\b/);
    const row = db.prepare('SELECT COUNT(*) AS n FROM email_messages_cache WHERE account_id = ? AND folder = ? AND uid = ?').get(acc.id, 'INBOX', '101') as { n: number };
    expect(row.n).toBe(0);
  });

  it('markAllRead marks the folder and updates cached flags', async () => {
    const db = getDb();
    const acc = await account();
    await listMessages(db, acc.id, 'INBOX', undefined, factory());
    commands.length = 0;
    await markAllRead(db, acc.id, 'INBOX', factory());
    expect(commands.join('\n')).toMatch(/UID STORE 1:\* \+FLAGS \(\\Seen\)/);
    const row = db.prepare('SELECT flags FROM email_messages_cache WHERE account_id = ? AND folder = ? AND uid = ?').get(acc.id, 'INBOX', '101') as { flags: string };
    expect(JSON.parse(row.flags)).toContain('\\Seen');
  });

  it('drafts persist attachments', async () => {
    const db = getDb();
    const acc = await account();
    const attachment = { filename: 'a.txt', contentType: 'text/plain', contentBase64: 'aGVsbG8=' };
    const saved = await saveDraft(db, acc.id, { subject: 'with file', to: ['x@x.io'], attachments: [attachment] });
    const loaded = (await listDrafts(db, acc.id)).find((d) => d.id === saved.id);
    expect(loaded?.attachments).toEqual([attachment]);
  });

  it('sendMail forwards attachments to nodemailer and records the outbox', async () => {
    const db = getDb();
    const acc = await account({ port: 1, smtp_host: '127.0.0.1', smtp_port: 2525, smtp_secure: false });
    let captured: Record<string, unknown> = {};
    const stub = (() => ({
      sendMail: async (opts: Record<string, unknown>) => {
        captured = opts;
        return { messageId: '<out@x.io>' };
      },
    })) as unknown as MailTransportFactory;
    setMailTransportFactory(stub);
    const res = await sendMail(db, acc.id, {
      to: ['dest@x.io'],
      subject: 'With attachment',
      text: 'see attached',
      attachments: [{ filename: 'a.txt', contentType: 'text/plain', contentBase64: 'aGVsbG8=' }],
    });
    expect(res.messageId).toBe('<out@x.io>');
    const attachments = captured.attachments as Array<{ filename: string; content: Buffer; contentType?: string }>;
    expect(attachments).toHaveLength(1);
    expect(attachments[0].filename).toBe('a.txt');
    expect(attachments[0].contentType).toBe('text/plain');
    expect(attachments[0].content.toString('utf8')).toBe('hello');
  });
});
