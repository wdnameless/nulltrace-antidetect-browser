import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useI18n } from '../i18n';
import {
  api,
  type EmailAccount,
  type EmailAttachment,
  type EmailAttachmentInput,
  type EmailFolder,
  type EmailMessageSummary,
  type EmailMessageDetail,
  type EmailDraft,
  type EmailOutboxItem,
  type ProfileListItem,
} from '../api';

interface ComposerAttachment extends EmailAttachmentInput {
  size: number;
}

const ATTACHMENT_MAX_BYTES = 15 * 1024 * 1024;
const SYSTEM_FOLDERS: Record<string, true> = {
  INBOX: true,
  SENT: true,
  DRAFTS: true,
  TRASH: true,
  JUNK: true,
  SPAM: true,
  ARCHIVE: true,
};

function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function estimateBase64Size(base64: string): number {
  if (!base64) return 0;
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function readFileAsBase64(file: File): Promise<string> {
  // Renderer tsconfig targets pre-ES2024 lib, so Promise.withResolvers is not in scope here.
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}

function downloadAttachment(att: EmailAttachment): void {
  try {
    const binary = atob(att.contentBase64 || '');
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const blob = new Blob([bytes], { type: att.contentType || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = att.filename || 'attachment';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    // Malformed base64: nothing safe to hand to the OS download path.
  }
}

function extractEmailAddress(value: string): string {
  const angle = value.match(/<([^<>]+)>/);
  if (angle) return angle[1].trim();
  const plain = value.match(/[^\s<>()]+@[^\s<>()]+/);
  return plain ? plain[0] : value.trim();
}

/**
 * Sandboxed HTML document for email bodies. CSP blocks scripts and remote images by default;
 * the iframe also carries `sandbox` (empty) so same-origin access and top navigation are denied.
 */
function buildSafeHtmlDoc(html: string, allowRemoteImages: boolean): string {
  const imgSources = allowRemoteImages ? 'data: https: http:' : 'data:';
  const csp = `default-src 'none'; script-src 'none'; img-src ${imgSources}; style-src 'unsafe-inline'; font-src data:; media-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'`;
  const styles = 'html,body{margin:0;padding:0}body{padding:12px;font:14px/1.55 system-ui,-apple-system,Segoe UI,sans-serif;color:#111;background:#fff;word-break:break-word}img{max-width:100%;height:auto}a{color:inherit}blockquote{margin:8px 0;padding-left:12px;border-left:3px solid #ddd}';
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><style>${styles}</style></head><body>${html}</body></html>`;
}

function buildQuotedReplyBody(msg: EmailMessageDetail, signature?: string | null): string {
  const sig = signature ? `\n\n-- \n${signature}` : '';
  const quote = `\n\n--- On ${msg.date}, ${msg.from} wrote: ---\n> ${(msg.body || '').split('\n').join('\n> ')}`;
  return `${sig}${quote}`;
}

export function Email(): JSX.Element {
  const { t } = useI18n();

  // Accounts & Profile bindings
  const [accounts, setAccounts] = useState<EmailAccount[]>([]);
  const [profiles, setProfiles] = useState<ProfileListItem[]>([]);
  const [profileFilter, setProfileFilter] = useState<string>('');
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);

  // Folder sidebar
  const [folders, setFolders] = useState<EmailFolder[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<string>('INBOX');
  const [isOutboxView, setIsOutboxView] = useState<boolean>(false);
  const [isDraftsView, setIsDraftsView] = useState<boolean>(false);

  // Messages / Outbox / Drafts data
  const [messages, setMessages] = useState<EmailMessageSummary[]>([]);
  const [outboxItems, setOutboxItems] = useState<EmailOutboxItem[]>([]);
  const [drafts, setDrafts] = useState<EmailDraft[]>([]);
  const [isCached, setIsCached] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [unreadOnly, setUnreadOnly] = useState<boolean>(false);

  // Selected message & Code extraction (byte-identical flow)
  const [selectedMessage, setSelectedMessage] = useState<EmailMessageDetail | null>(null);
  const [extractedCodes, setExtractedCodes] = useState<string[]>([]);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Safe HTML view, attachment/message/folder actions
  const [showHtmlBody, setShowHtmlBody] = useState(true);
  const [allowRemoteImages, setAllowRemoteImages] = useState(false);
  const [moveTarget, setMoveTarget] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [folderBusy, setFolderBusy] = useState(false);

  // Loading & Error states
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Account Settings / Add Modal
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create');
  const [formEmail, setFormEmail] = useState('');
  const [formHost, setFormHost] = useState('');
  const [formPort, setFormPort] = useState('993');
  const [formUsername, setFormUsername] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formLabel, setFormLabel] = useState('');
  const [formDisplayName, setFormDisplayName] = useState('');
  const [formSignature, setFormSignature] = useState('');
  const [formSmtpHost, setFormSmtpHost] = useState('');
  const [formSmtpPort, setFormSmtpPort] = useState('465');
  const [formSmtpSecure, setFormSmtpSecure] = useState(true);
  const [formProfileId, setFormProfileId] = useState<string>('');
  const [revealedPassword, setRevealedPassword] = useState<string | null>(null);

  // Composer Modal
  const [showComposer, setShowComposer] = useState(false);
  const [composerDraftId, setComposerDraftId] = useState<string | null>(null);
  const [composerTo, setComposerTo] = useState('');
  const [composerCc, setComposerCc] = useState('');
  const [composerBcc, setComposerBcc] = useState('');
  const [composerSubject, setComposerSubject] = useState('');
  const [composerBodyText, setComposerBodyText] = useState('');
  const [composerBodyHtml, setComposerBodyHtml] = useState('');
  const [composerIsHtml, setComposerIsHtml] = useState(false);
  const [composerInReplyTo, setComposerInReplyTo] = useState<string | undefined>(undefined);
  const [composerReferences, setComposerReferences] = useState<string[] | undefined>(undefined);
  const [composerAttachments, setComposerAttachments] = useState<ComposerAttachment[]>([]);
  const [composerSending, setComposerSending] = useState(false);
  const [composerSavingDraft, setComposerSavingDraft] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [composerNotice, setComposerNotice] = useState<string | null>(null);

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === selectedAccountId),
    [accounts, selectedAccountId]
  );

  // Load profiles for binding picker
  useEffect(() => {
    api.list({ pageSize: 100 })
      .then((res) => {
        if (res.code === 0 && res.data?.list) {
          setProfiles(res.data.list);
        }
      })
      .catch(() => undefined);
  }, []);

  // Load Accounts
  const loadAccounts = useCallback(async () => {
    setLoadingAccounts(true);
    setError(null);
    try {
      const res = await api.emailAccountsList(profileFilter ? profileFilter : undefined);
      if (res.code === 0 && Array.isArray(res.data)) {
        setAccounts(res.data);
        if (res.data.length > 0) {
          if (!selectedAccountId || !res.data.some((a) => a.id === selectedAccountId)) {
            setSelectedAccountId(res.data[0].id);
          }
        } else {
          setSelectedAccountId(null);
          setFolders([]);
          setMessages([]);
          setSelectedMessage(null);
        }
      } else {
        setError(res.msg || 'Failed to load email accounts');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingAccounts(false);
    }
  }, [profileFilter, selectedAccountId]);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  // Load Folders for selected account
  const loadFolders = useCallback(async (accountId: string) => {
    setLoadingFolders(true);
    try {
      const res = await api.emailFoldersList(accountId);
      if (res.code === 0 && Array.isArray(res.data)) {
        setFolders(res.data);
      }
    } catch {
      // Non-fatal, fallback to standard INBOX
      setFolders([{ name: 'INBOX', unread: 0 }]);
    } finally {
      setLoadingFolders(false);
    }
  }, []);

  // Load Messages, Outbox, or Drafts
  const loadContent = useCallback(async (accountId: string) => {
    setLoadingMessages(true);
    setError(null);
    setSelectedMessage(null);
    setExtractedCodes([]);
    setAllowRemoteImages(false);
    setShowHtmlBody(true);

    try {
      if (isOutboxView) {
        const res = await api.emailOutboxList(accountId);
        if (res.code === 0 && Array.isArray(res.data)) {
          setOutboxItems(res.data);
        } else {
          setError(res.msg || 'Failed to fetch outbox');
        }
      } else if (isDraftsView) {
        const res = await api.emailDraftsList(accountId);
        if (res.code === 0 && Array.isArray(res.data)) {
          setDrafts(res.data);
        } else {
          setError(res.msg || 'Failed to fetch drafts');
        }
      } else {
        const res = await api.emailMessagesList(accountId, selectedFolder, {
          q: searchQuery.trim() || undefined,
          unread: unreadOnly || undefined,
        });
        if (res.code === 0 && res.data) {
          setMessages(res.data.messages || []);
          setIsCached(Boolean(res.data.cached));
          if (res.data.error) {
            setError(`${t('email.liveReadFailed') || 'Could not read the mailbox'}: ${res.data.error}`);
          }
        } else {
          setError(res.msg || 'Failed to fetch messages');
        }
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingMessages(false);
    }
  }, [isOutboxView, isDraftsView, selectedFolder, searchQuery, unreadOnly, t]);

  useEffect(() => {
    if (selectedAccountId) {
      void loadFolders(selectedAccountId);
      void loadContent(selectedAccountId);
    }
  }, [selectedAccountId, loadFolders, loadContent]);

  // Read message detail & preserve codes extraction byte-identical
  const loadMessage = useCallback(async (accountId: string, uid: string, folderName: string) => {
    setLoadingMessage(true);
    setError(null);
    setShowHtmlBody(true);
    setAllowRemoteImages(false);
    setMoveTarget('');
    try {
      const res = await api.emailMessageRead(accountId, folderName, uid);
      if (res.code === 0 && res.data) {
        setSelectedMessage(res.data);
        // Byte-identical extraction flow
        const extractRes = await api.emailExtractCodes(`${res.data.subject}\n\n${res.data.body}`);
        if (extractRes.code === 0 && extractRes.data) {
          setExtractedCodes(extractRes.data.codes || []);
        }
        // Auto mark as seen in UI and server
        if (!res.data.seen) {
          void api.emailSetFlags(accountId, uid, { seen: true, folder: folderName });
          setMessages((prev) =>
            prev.map((m) => (m.uid === uid ? { ...m, seen: true } : m))
          );
        }
      } else {
        setError(res.msg || 'Failed to fetch message');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingMessage(false);
    }
  }, []);

  // Toggle flags: seen, flagged
  const handleToggleFlag = async (uid: string, flag: 'seen' | 'flagged', currentValue: boolean) => {
    if (!selectedAccountId) return;
    const nextValue = !currentValue;
    try {
      await api.emailSetFlags(selectedAccountId, uid, {
        [flag]: nextValue,
        folder: selectedFolder,
      });
      setMessages((prev) =>
        prev.map((m) => (m.uid === uid ? { ...m, [flag]: nextValue } : m))
      );
      if (selectedMessage && selectedMessage.uid === uid) {
        setSelectedMessage({ ...selectedMessage, [flag]: nextValue });
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateFolder = async () => {
    if (!selectedAccountId) return;
    const name = newFolderName.trim();
    if (!name) return;
    setFolderBusy(true);
    setError(null);
    try {
      const res = await api.emailFolderCreate(selectedAccountId, name);
      if (res.code === 0) {
        setCreatingFolder(false);
        setNewFolderName('');
        await loadFolders(selectedAccountId);
        setIsOutboxView(false);
        setIsDraftsView(false);
        setSelectedFolder(name);
      } else {
        setError(res.msg || 'Failed to create folder');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setFolderBusy(false);
    }
  };

  const handleDeleteFolder = async (folder: string) => {
    if (!selectedAccountId) return;
    const prompt = t('email.deleteFolderConfirm') || 'Delete this folder and its cached messages?';
    if (!window.confirm(`${prompt}\n${folder}`)) return;
    setFolderBusy(true);
    setError(null);
    try {
      const res = await api.emailFolderDelete(selectedAccountId, folder);
      if (res.code !== 0) {
        setError(res.msg || 'Failed to delete folder');
        return;
      }
      if (selectedFolder === folder) {
        setIsOutboxView(false);
        setIsDraftsView(false);
        setSelectedFolder('INBOX');
      } else {
        await loadFolders(selectedAccountId);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setFolderBusy(false);
    }
  };

  const handleMarkAllRead = async () => {
    if (!selectedAccountId) return;
    setError(null);
    try {
      const res = await api.emailFolderMarkAllRead(selectedAccountId, selectedFolder);
      if (res.code !== 0) {
        setError(res.msg || 'Failed to mark folder read');
        return;
      }
      await loadFolders(selectedAccountId);
      await loadContent(selectedAccountId);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleMoveSelected = async () => {
    if (!selectedAccountId || !selectedMessage || !moveTarget) return;
    setError(null);
    try {
      const res = await api.emailMessageMove(selectedAccountId, selectedFolder, selectedMessage.uid, moveTarget);
      if (res.code !== 0) {
        setError(res.msg || 'Failed to move message');
        return;
      }
      setMoveTarget('');
      setSelectedMessage(null);
      setExtractedCodes([]);
      await loadFolders(selectedAccountId);
      await loadContent(selectedAccountId);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteSelected = async () => {
    if (!selectedAccountId || !selectedMessage) return;
    if (!window.confirm(t('email.deleteMessageConfirm') || 'Delete this message?')) return;
    setError(null);
    try {
      const res = await api.emailMessageDelete(selectedAccountId, selectedFolder, selectedMessage.uid);
      if (res.code !== 0) {
        setError(res.msg || 'Failed to delete message');
        return;
      }
      setSelectedMessage(null);
      setExtractedCodes([]);
      await loadFolders(selectedAccountId);
      await loadContent(selectedAccountId);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCopyCode = (code: string) => {
    void navigator.clipboard.writeText(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  // Open modal in create mode
  const openCreateAccountModal = () => {
    setModalMode('create');
    setFormEmail('');
    setFormHost('');
    setFormPort('993');
    setFormUsername('');
    setFormPassword('');
    setFormLabel('');
    setFormDisplayName('');
    setFormSignature('');
    setFormSmtpHost('');
    setFormSmtpPort('465');
    setFormSmtpSecure(true);
    setFormProfileId('');
    setRevealedPassword(null);
    setShowAccountModal(true);
  };

  // Open modal in edit mode
  const openEditAccountModal = (acc: EmailAccount) => {
    setModalMode('edit');
    setFormEmail(acc.email);
    setFormHost(acc.host);
    setFormPort(String(acc.port || 993));
    setFormUsername(acc.username);
    setFormPassword('');
    setFormLabel(acc.label || '');
    setFormDisplayName(acc.display_name || '');
    setFormSignature(acc.signature || '');
    setFormSmtpHost(acc.smtp_host || '');
    setFormSmtpPort(acc.smtp_port ? String(acc.smtp_port) : '465');
    setFormSmtpSecure(acc.smtp_secure !== false);
    setFormProfileId(acc.profile_id || '');
    setRevealedPassword(null);
    setShowAccountModal(true);
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (modalMode === 'create') {
        const res = await api.emailAccountCreate({
          email: formEmail,
          host: formHost,
          port: parseInt(formPort, 10) || 993,
          username: formUsername || formEmail,
          password: formPassword || undefined,
          label: formLabel || undefined,
          display_name: formDisplayName || undefined,
          signature: formSignature || undefined,
          smtp_host: formSmtpHost || undefined,
          smtp_port: formSmtpPort ? parseInt(formSmtpPort, 10) : undefined,
          smtp_secure: formSmtpSecure,
          profile_id: formProfileId || null,
        });
        if (res.code === 0 && res.data) {
          setShowAccountModal(false);
          await loadAccounts();
          setSelectedAccountId(res.data.id);
        } else {
          setError(res.msg || 'Failed to create email account');
        }
      } else if (selectedAccountId) {
        const updateBody: Parameters<typeof api.emailAccountUpdate>[1] = {
          email: formEmail,
          host: formHost,
          port: parseInt(formPort, 10) || 993,
          username: formUsername || formEmail,
          label: formLabel || undefined,
          display_name: formDisplayName || undefined,
          signature: formSignature || undefined,
          smtp_host: formSmtpHost || undefined,
          smtp_port: formSmtpPort ? parseInt(formSmtpPort, 10) : undefined,
          smtp_secure: formSmtpSecure,
          profile_id: formProfileId || null,
        };
        if (formPassword) {
          updateBody.password = formPassword;
        }
        const res = await api.emailAccountUpdate(selectedAccountId, updateBody);
        if (res.code === 0 && res.data) {
          setShowAccountModal(false);
          await loadAccounts();
        } else {
          setError(res.msg || 'Failed to update email account');
        }
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRevealPassword = async () => {
    if (!selectedAccountId) return;
    try {
      const res = await api.emailAccountReveal(selectedAccountId);
      if (res.code === 0 && res.data) {
        setRevealedPassword(res.data.password);
      } else {
        setError(res.msg || 'Failed to reveal password');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteAccount = async (accountId: string) => {
    if (!window.confirm('Are you sure you want to delete this email account?')) return;
    try {
      await api.emailAccountDelete(accountId);
      if (selectedAccountId === accountId) {
        setSelectedAccountId(null);
        setMessages([]);
        setSelectedMessage(null);
      }
      await loadAccounts();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  // Composer Actions
  const composerAttachmentInputs = (): EmailAttachmentInput[] =>
    composerAttachments.map(({ filename, contentType, contentBase64 }) => ({ filename, contentType, contentBase64 }));

  const handlePickAttachments = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    setComposerError(null);
    const next: ComposerAttachment[] = [];
    for (const file of files) {
      if (file.size > ATTACHMENT_MAX_BYTES) {
        setComposerError(`${file.name}: max ${formatAttachmentSize(ATTACHMENT_MAX_BYTES)}`);
        continue;
      }
      try {
        const contentBase64 = await readFileAsBase64(file);
        next.push({
          filename: file.name,
          contentType: file.type || 'application/octet-stream',
          size: file.size,
          contentBase64,
        });
      } catch (err: unknown) {
        setComposerError(err instanceof Error ? err.message : String(err));
      }
    }
    if (next.length > 0) {
      setComposerAttachments((prev) => [...prev, ...next].slice(0, 20));
    }
  };

  const removeComposerAttachment = (index: number) => {
    setComposerAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const openNewComposer = () => {
    setComposerDraftId(null);
    setComposerTo('');
    setComposerCc('');
    setComposerBcc('');
    setComposerSubject('');
    const sig = selectedAccount?.signature ? `\n\n-- \n${selectedAccount.signature}` : '';
    setComposerBodyText(sig);
    setComposerBodyHtml('');
    setComposerIsHtml(false);
    setComposerAttachments([]);
    setComposerInReplyTo(undefined);
    setComposerReferences(undefined);
    setComposerError(null);
    setComposerNotice(null);
    setShowComposer(true);
  };

  const openReplyComposer = (msg: EmailMessageDetail) => {
    setComposerDraftId(null);
    const sub = msg.subject.toLowerCase().startsWith('re:') ? msg.subject : `Re: ${msg.subject}`;
    setComposerTo(extractEmailAddress(msg.from));
    setComposerCc('');
    setComposerBcc('');
    setComposerSubject(sub);
    setComposerBodyText(buildQuotedReplyBody(msg, selectedAccount?.signature));
    setComposerBodyHtml('');
    setComposerIsHtml(false);
    setComposerAttachments([]);
    // Thread by RFC 5322 Message-ID, never the IMAP UID (folder-scoped number, unusable as In-Reply-To).
    setComposerInReplyTo(msg.messageId);
    const refs = [...(msg.references ?? []), ...(msg.messageId ? [msg.messageId] : [])];
    setComposerReferences(refs.length > 0 ? refs : undefined);
    setComposerError(null);
    setComposerNotice(null);
    setShowComposer(true);
  };

  const openReplyAllComposer = (msg: EmailMessageDetail) => {
    setComposerDraftId(null);
    const own = (selectedAccount?.email || '').toLowerCase();
    const toList: string[] = [];
    const ccList: string[] = [];
    const seen = new Set<string>();
    const addRecipient = (raw: string, list: string[]) => {
      const addr = extractEmailAddress(raw);
      const key = addr.toLowerCase();
      if (!addr || key === own || seen.has(key)) return;
      seen.add(key);
      list.push(addr);
    };
    addRecipient(msg.from, toList);
    for (const addr of msg.to ?? []) addRecipient(addr, toList);
    for (const addr of msg.cc ?? []) addRecipient(addr, ccList);
    const sub = msg.subject.toLowerCase().startsWith('re:') ? msg.subject : `Re: ${msg.subject}`;
    setComposerTo(toList.join(', '));
    setComposerCc(ccList.join(', '));
    setComposerBcc('');
    setComposerSubject(sub);
    setComposerBodyText(buildQuotedReplyBody(msg, selectedAccount?.signature));
    setComposerBodyHtml('');
    setComposerIsHtml(false);
    setComposerAttachments([]);
    setComposerInReplyTo(msg.messageId);
    const refs = [...(msg.references ?? []), ...(msg.messageId ? [msg.messageId] : [])];
    setComposerReferences(refs.length > 0 ? refs : undefined);
    setComposerError(null);
    setComposerNotice(null);
    setShowComposer(true);
  };

  const openForwardComposer = (msg: EmailMessageDetail) => {
    setComposerDraftId(null);
    const sub = msg.subject.toLowerCase().startsWith('fwd:') ? msg.subject : `Fwd: ${msg.subject}`;
    const sig = selectedAccount?.signature ? `\n\n-- \n${selectedAccount.signature}` : '';
    const fwdBody = `\n\n--- Forwarded message ---\nFrom: ${msg.from}\nDate: ${msg.date}\nSubject: ${msg.subject}\n\n${msg.body || ''}`;

    setComposerTo('');
    setComposerCc('');
    setComposerBcc('');
    setComposerSubject(sub);
    setComposerBodyText(`${sig}${fwdBody}`);
    setComposerBodyHtml('');
    setComposerIsHtml(false);
    setComposerAttachments([]);
    setComposerInReplyTo(undefined);
    setComposerReferences(undefined);
    setComposerError(null);
    setComposerNotice(null);
    setShowComposer(true);
  };

  const openDraftInComposer = (d: EmailDraft) => {
    setComposerDraftId(d.id);
    const toStr = Array.isArray(d.to) ? d.to.join(', ') : d.to_addrs || '';
    const ccStr = Array.isArray(d.cc) ? d.cc.join(', ') : d.cc || '';
    const bccStr = Array.isArray(d.bcc) ? d.bcc.join(', ') : d.bcc || '';
    setComposerTo(toStr);
    setComposerCc(ccStr);
    setComposerBcc(bccStr);
    setComposerSubject(d.subject || '');
    setComposerBodyText(d.bodyText || d.body_text || '');
    setComposerBodyHtml(d.bodyHtml || d.body_html || '');
    setComposerIsHtml(Boolean(d.bodyHtml || d.body_html));
    setComposerAttachments(
      Array.isArray(d.attachments)
        ? d.attachments.map((a) => ({
            filename: a.filename,
            contentType: a.contentType,
            contentBase64: a.contentBase64,
            size: estimateBase64Size(a.contentBase64),
          }))
        : []
    );
    setComposerInReplyTo(d.inReplyTo || d.in_reply_to || undefined);
    setComposerReferences(d.inReplyTo || d.in_reply_to ? [d.inReplyTo || d.in_reply_to!] : undefined);
    setComposerError(null);
    setComposerNotice(null);
    setShowComposer(true);
  };

  const handleSaveDraft = async () => {
    if (!selectedAccountId) return;
    setComposerSavingDraft(true);
    setComposerError(null);
    setComposerNotice(null);
    try {
      const toList = composerTo.split(',').map((s) => s.trim()).filter(Boolean);
      const ccList = composerCc ? composerCc.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
      const bccList = composerBcc ? composerBcc.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
      const attachments = composerAttachmentInputs();

      const res = await api.emailDraftSave(selectedAccountId, {
        id: composerDraftId || undefined,
        to: toList,
        cc: ccList,
        bcc: bccList,
        subject: composerSubject,
        bodyText: composerBodyText,
        bodyHtml: composerIsHtml ? composerBodyHtml : undefined,
        inReplyTo: composerInReplyTo,
        attachments: attachments.length > 0 ? attachments : undefined,
      });

      if (res.code === 0 && res.data) {
        setComposerDraftId(res.data.id);
        setComposerNotice(t('email.draftSaved') || 'Draft saved');
        setTimeout(() => setComposerNotice(null), 3000);
        if (isDraftsView) {
          void loadContent(selectedAccountId);
        }
      } else {
        setComposerError(res.msg || 'Failed to save draft');
      }
    } catch (err: unknown) {
      setComposerError(err instanceof Error ? err.message : String(err));
    } finally {
      setComposerSavingDraft(false);
    }
  };

  const handleDeleteDraft = async (draftId: string) => {
    if (!selectedAccountId) return;
    if (!window.confirm(t('email.deleteDraftConfirm') || 'Delete this draft?')) return;
    try {
      await api.emailDraftDelete(selectedAccountId, draftId);
      setDrafts((prev) => prev.filter((d) => d.id !== draftId));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSendMail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAccountId) return;
    setComposerSending(true);
    setComposerError(null);
    setComposerNotice(null);

    try {
      const toList = composerTo.split(',').map((s) => s.trim()).filter(Boolean);
      const ccList = composerCc ? composerCc.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
      const bccList = composerBcc ? composerBcc.split(',').map((s) => s.trim()).filter(Boolean) : undefined;

      if (toList.length === 0) {
        setComposerError('At least one recipient is required');
        setComposerSending(false);
        return;
      }
      const attachments = composerAttachmentInputs();

      const res = await api.emailSend(selectedAccountId, {
        to: toList,
        cc: ccList,
        bcc: bccList,
        subject: composerSubject,
        text: composerBodyText || undefined,
        html: composerIsHtml && composerBodyHtml ? composerBodyHtml : undefined,
        inReplyTo: composerInReplyTo,
        references: composerReferences,
        attachments: attachments.length > 0 ? attachments : undefined,
      });

      if (res.code === 0) {
        // If sending from a saved draft, clean it up
        if (composerDraftId) {
          void api.emailDraftDelete(selectedAccountId, composerDraftId);
        }
        setComposerAttachments([]);
        setShowComposer(false);
        // Refresh folders & content
        void loadFolders(selectedAccountId);
        void loadContent(selectedAccountId);
      } else {
        // Surface the provider error text!
        setComposerError(res.msg || (t('email.sendFailed') || 'Failed to send message'));
      }
    } catch (err: unknown) {
      // Surface provider error text
      setComposerError(err instanceof Error ? err.message : String(err));
    } finally {
      setComposerSending(false);
    }
  };

  const boundProfileName = useMemo(() => {
    if (!selectedAccount?.profile_id) return null;
    const prof = profiles.find((p) => p.user_id === selectedAccount.profile_id);
    return prof?.name || selectedAccount.profile_id;
  }, [selectedAccount, profiles]);

  return (
    <div className="email-page" style={{ padding: '24px', display: 'flex', flexDirection: 'column', height: '100%', gap: '16px' }}>
      {/* Top Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <h1 style={{ margin: 0, fontSize: '24px', fontWeight: 600 }}>{t('email.title') || 'Email Manager'}</h1>
            {selectedAccount && (
              <span style={{ fontSize: '13px', padding: '3px 8px', borderRadius: '4px', backgroundColor: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}>
                {selectedAccount.display_name ? `${selectedAccount.display_name} <${selectedAccount.email}>` : selectedAccount.email}
                {boundProfileName && (
                  <span style={{ marginLeft: '8px', color: 'var(--accent)', fontWeight: 500 }}>
                    🔗 {boundProfileName}
                  </span>
                )}
              </span>
            )}
          </div>
          <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)', fontSize: '14px' }}>
            {t('email.subtitle') || 'IMAP & SMTP mail client with verification code extraction'}
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {/* Profile Filter */}
          <select
            value={profileFilter}
            onChange={(e) => setProfileFilter(e.target.value)}
            style={{
              padding: '6px 10px',
              borderRadius: '6px',
              border: '1px solid var(--border)',
              backgroundColor: 'var(--surface-1)',
              color: 'var(--text)',
              fontSize: '13px',
            }}
            title={t('email.filterProfile') || 'Filter by Profile'}
          >
            <option value="">{t('email.allProfiles') || 'All Profiles'}</option>
            {profiles.map((p) => (
              <option key={p.user_id} value={p.user_id}>
                {p.name || p.user_id}
              </option>
            ))}
          </select>

          {selectedAccount && (
            <button
              className="btn"
              onClick={() => openEditAccountModal(selectedAccount)}
              style={{ fontSize: '13px' }}
            >
              ⚙ {t('email.settings') || 'Settings'}
            </button>
          )}

          <button
            className="btn"
            onClick={openCreateAccountModal}
            style={{ fontSize: '13px' }}
          >
            + {t('email.addAccount') || 'Add Account'}
          </button>

          <button
            className="btn primary"
            disabled={!selectedAccountId}
            onClick={openNewComposer}
            style={{ fontSize: '13px' }}
          >
            ✉ {t('email.compose') || 'Compose'}
          </button>
        </div>
      </div>

      {error && (
        <div style={{ padding: '12px 16px', backgroundColor: 'var(--danger-bg)', border: '1px solid var(--danger)', borderRadius: '6px', color: 'var(--danger)', fontSize: '14px' }}>
          {error}
        </div>
      )}

      {/* Main 4-column Layout: Accounts (220px) | Folders (180px) | Message List (340px) | View (1fr) */}
      <div style={{ display: 'grid', gridTemplateColumns: '220px 180px 340px 1fr', gap: '14px', flex: 1, minHeight: 0 }}>
        {/* Column 1: Accounts Switcher */}
        <div style={{ backgroundColor: 'var(--surface-1)', borderRadius: '8px', border: '1px solid var(--border)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div style={{ padding: '12px 14px', borderBottom: '1px solid var(--border)', fontWeight: 600, fontSize: '13px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>{t('email.accounts') || 'Accounts'} ({accounts.length})</span>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: '8px' }}>
            {loadingAccounts && accounts.length === 0 && (
              <div style={{ padding: '16px', color: 'var(--text-muted)', textAlign: 'center', fontSize: '13px' }}>
                {t('email.loading') || 'Loading...'}
              </div>
            )}
            {accounts.length === 0 && !loadingAccounts && (
              <div style={{ padding: '16px', color: 'var(--text-muted)', textAlign: 'center', fontSize: '13px' }}>
                {t('email.noAccounts') || 'No accounts configured'}
              </div>
            )}
            {accounts.map((acc) => {
              const active = acc.id === selectedAccountId;
              const prof = profiles.find((p) => p.user_id === acc.profile_id);
              return (
                <div
                  key={acc.id}
                  onClick={() => setSelectedAccountId(acc.id)}
                  style={{
                    padding: '8px 10px',
                    borderRadius: '6px',
                    cursor: 'pointer',
                    backgroundColor: active ? 'var(--control-bg-active)' : 'transparent',
                    border: active ? '1px solid var(--accent)' : '1px solid transparent',
                    marginBottom: '6px',
                  }}
                >
                  <div style={{ fontWeight: 600, fontSize: '13px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {acc.label || acc.display_name || acc.email}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {acc.email}
                  </div>
                  {prof && (
                    <div style={{ fontSize: '10px', color: 'var(--accent)', marginTop: '3px' }}>
                      🔗 {prof.name || prof.user_id}
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px' }}>
                    <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{acc.host}:{acc.port}</span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteAccount(acc.id);
                      }}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'var(--danger)',
                        cursor: 'pointer',
                        fontSize: '11px',
                        padding: '1px 3px',
                      }}
                      title={t('email.delete') || 'Delete'}
                    >
                      {t('email.delete') || 'Delete'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Column 2: Folder Sidebar + Unread Counts */}
        <div style={{ backgroundColor: 'var(--surface-1)', borderRadius: '8px', border: '1px solid var(--border)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div style={{ padding: '10px 10px 10px 14px', borderBottom: '1px solid var(--border)', fontWeight: 600, fontSize: '13px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>{t('email.folders') || 'Folders'}</span>
            <button
              type="button"
              onClick={() => { setCreatingFolder(true); setNewFolderName(''); }}
              disabled={!selectedAccountId || folderBusy}
              title={t('email.newFolder') || 'New folder'}
              aria-label={t('email.newFolder') || 'New folder'}
              style={{ background: 'none', border: 'none', color: 'var(--accent)', cursor: 'pointer', fontSize: '17px', lineHeight: 1, padding: '0 4px' }}
            >
              +
            </button>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: '8px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
            {creatingFolder && selectedAccountId ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '6px' }}>
                <input
                  autoFocus
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleCreateFolder();
                    if (e.key === 'Escape') { setCreatingFolder(false); setNewFolderName(''); }
                  }}
                  placeholder={t('email.folderNamePlaceholder') || 'Folder name'}
                  style={{ width: '100%', padding: '5px 8px', borderRadius: '4px', border: '1px solid var(--border)', backgroundColor: 'var(--surface-2)', color: 'var(--text)', fontSize: '12px' }}
                />
                <div style={{ display: 'flex', gap: '4px' }}>
                  <button
                    type="button"
                    className="btn btn-sm primary"
                    disabled={folderBusy || !newFolderName.trim()}
                    onClick={() => void handleCreateFolder()}
                    style={{ fontSize: '11px' }}
                  >
                    {folderBusy ? (t('email.savingDraft') || 'Saving...') : (t('email.createFolder') || 'Create')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => { setCreatingFolder(false); setNewFolderName(''); }}
                    style={{ fontSize: '11px' }}
                  >
                    {t('email.cancel') || 'Cancel'}
                  </button>
                </div>
              </div>
            ) : null}
            {loadingFolders && folders.length === 0 && (
              <div style={{ padding: '12px', color: 'var(--text-muted)', textAlign: 'center', fontSize: '12px' }}>
                {t('email.loading') || 'Loading...'}
              </div>
            )}

            {/* Standard IMAP Folders */}
            {folders.map((f) => {
              const active = !isOutboxView && !isDraftsView && selectedFolder === f.name;
              return (
                <div
                  key={f.name}
                  onClick={() => {
                    setIsOutboxView(false);
                    setIsDraftsView(false);
                    setSelectedFolder(f.name);
                  }}
                  style={{
                    padding: '8px 10px',
                    borderRadius: '6px',
                    cursor: 'pointer',
                    backgroundColor: active ? 'var(--control-bg-active)' : 'transparent',
                    border: active ? '1px solid var(--accent)' : '1px solid transparent',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '13px',
                    fontWeight: active ? 600 : 400,
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    📁 {f.name}
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                    {f.unread > 0 && (
                      <span
                        style={{
                          backgroundColor: 'var(--accent)',
                          color: '#fff',
                          borderRadius: '10px',
                          padding: '1px 6px',
                          fontSize: '11px',
                          fontWeight: 600,
                        }}
                      >
                        {f.unread}
                      </span>
                    )}
                    {!SYSTEM_FOLDERS[f.name.toUpperCase()] && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteFolder(f.name);
                        }}
                        title={t('email.delete') || 'Delete'}
                        aria-label={`${t('email.delete') || 'Delete'} ${f.name}`}
                        style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: '13px', padding: '0 2px', lineHeight: 1 }}
                      >
                        ×
                      </button>
                    )}
                  </span>
                </div>
              );
            })}

            {/* Virtual Folders: Drafts & Outbox */}
            <div style={{ margin: '8px 0 4px', borderTop: '1px solid var(--border)' }} />

            <div
              onClick={() => {
                setIsOutboxView(false);
                setIsDraftsView(true);
              }}
              style={{
                padding: '8px 10px',
                borderRadius: '6px',
                cursor: 'pointer',
                backgroundColor: isDraftsView ? 'var(--control-bg-active)' : 'transparent',
                border: isDraftsView ? '1px solid var(--accent)' : '1px solid transparent',
                fontSize: '13px',
                fontWeight: isDraftsView ? 600 : 400,
              }}
            >
              📝 {t('email.drafts') || 'Drafts'}
            </div>

            <div
              onClick={() => {
                setIsDraftsView(false);
                setIsOutboxView(true);
              }}
              style={{
                padding: '8px 10px',
                borderRadius: '6px',
                cursor: 'pointer',
                backgroundColor: isOutboxView ? 'var(--control-bg-active)' : 'transparent',
                border: isOutboxView ? '1px solid var(--accent)' : '1px solid transparent',
                fontSize: '13px',
                fontWeight: isOutboxView ? 600 : 400,
              }}
            >
              📤 {t('email.outbox') || 'Outbox'}
            </div>
          </div>
        </div>

        {/* Column 3: Message / Drafts / Outbox List */}
        <div style={{ backgroundColor: 'var(--surface-1)', borderRadius: '8px', border: '1px solid var(--border)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          {/* Header & Search */}
          <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 600, fontSize: '13px' }}>
                {isOutboxView
                  ? t('email.outbox') || 'Outbox'
                  : isDraftsView
                  ? t('email.drafts') || 'Drafts'
                  : selectedFolder}
                {isCached && !isOutboxView && !isDraftsView && (
                  <span style={{ fontSize: '11px', padding: '2px 5px', backgroundColor: 'var(--warn-bg)', color: 'var(--warn)', borderRadius: '4px', marginLeft: '6px' }}>
                    {t('email.cached') || 'Cached'}
                  </span>
                )}
              </span>
              {selectedAccountId && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  {!isOutboxView && !isDraftsView && messages.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => void handleMarkAllRead()}
                      disabled={loadingMessages}
                      style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '11px', padding: 0 }}
                    >
                      ✓ {t('email.markAllRead') || 'Mark all read'}
                    </button>
                  ) : null}
                  <button
                    onClick={() => void loadContent(selectedAccountId)}
                    disabled={loadingMessages}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--accent)',
                      cursor: 'pointer',
                      fontSize: '12px',
                    }}
                  >
                    {loadingMessages ? '...' : (t('email.refresh') || 'Refresh')}
                  </button>
                </div>
              )}
            </div>

            {!isOutboxView && !isDraftsView && (
              <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                <input
                  type="text"
                  placeholder={t('email.searchPlaceholder') || 'Search messages...'}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && selectedAccountId) {
                      void loadContent(selectedAccountId);
                    }
                  }}
                  style={{
                    flex: 1,
                    padding: '5px 8px',
                    borderRadius: '4px',
                    border: '1px solid var(--border)',
                    backgroundColor: 'var(--surface-2)',
                    color: 'var(--text)',
                    fontSize: '12px',
                  }}
                />
                <button
                  type="button"
                  onClick={() => setUnreadOnly(!unreadOnly)}
                  style={{
                    padding: '5px 8px',
                    borderRadius: '4px',
                    border: '1px solid var(--border)',
                    backgroundColor: unreadOnly ? 'var(--control-bg-active)' : 'transparent',
                    color: unreadOnly ? 'var(--accent)' : 'var(--text-muted)',
                    cursor: 'pointer',
                    fontSize: '11px',
                    fontWeight: unreadOnly ? 600 : 400,
                  }}
                  title={t('email.markUnread') || 'Filter unread only'}
                >
                  ✉
                </button>
              </div>
            )}
          </div>

          {/* List Content */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '8px' }}>
            {!selectedAccountId && (
              <div style={{ padding: '16px', color: 'var(--text-muted)', textAlign: 'center', fontSize: '13px' }}>
                {t('email.selectAccountPrompt') || 'Select an account to view messages'}
              </div>
            )}

            {/* Outbox View */}
            {selectedAccountId && isOutboxView && (
              <>
                {outboxItems.length === 0 && !loadingMessages && (
                  <div style={{ padding: '16px', color: 'var(--text-muted)', textAlign: 'center', fontSize: '13px' }}>
                    {t('email.noOutbox') || 'Outbox is empty'}
                  </div>
                )}
                {outboxItems.map((item) => (
                  <div
                    key={item.id}
                    style={{
                      padding: '10px 12px',
                      borderRadius: '6px',
                      border: '1px solid var(--border)',
                      backgroundColor: 'var(--surface-2)',
                      marginBottom: '8px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '4px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span
                        style={{
                          fontSize: '11px',
                          padding: '2px 6px',
                          borderRadius: '4px',
                          fontWeight: 600,
                          backgroundColor:
                            item.status === 'sent'
                              ? 'var(--ok-bg)'
                              : 'var(--danger-bg)',
                          color: item.status === 'sent' ? 'var(--ok)' : 'var(--danger)',
                        }}
                      >
                        {item.status.toUpperCase()}
                      </span>
                      <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                        {new Date(item.createdAt || item.created_at || Date.now()).toLocaleTimeString()}
                      </span>
                    </div>
                    <div style={{ fontWeight: 600, fontSize: '13px' }}>{item.subject}</div>
                    <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                      To: {Array.isArray(item.to) ? item.to.join(', ') : item.to_addrs}
                    </div>
                    {item.error && (
                      <div style={{ fontSize: '11px', color: 'var(--danger)', backgroundColor: 'var(--danger-bg)', padding: '4px 6px', borderRadius: '4px', marginTop: '2px' }}>
                        {item.error}
                      </div>
                    )}
                    {item.providerMsgId && (
                      <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                        ID: {item.providerMsgId}
                      </div>
                    )}
                  </div>
                ))}
              </>
            )}

            {/* Drafts View */}
            {selectedAccountId && isDraftsView && (
              <>
                {drafts.length === 0 && !loadingMessages && (
                  <div style={{ padding: '16px', color: 'var(--text-muted)', textAlign: 'center', fontSize: '13px' }}>
                    {t('email.noDrafts') || 'No drafts'}
                  </div>
                )}
                {drafts.map((d) => (
                  <div
                    key={d.id}
                    onClick={() => openDraftInComposer(d)}
                    style={{
                      padding: '10px 12px',
                      borderRadius: '6px',
                      border: '1px solid var(--border)',
                      backgroundColor: 'var(--surface-2)',
                      cursor: 'pointer',
                      marginBottom: '8px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontWeight: 600, fontSize: '13px' }}>{d.subject || '(No Subject)'}</span>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteDraft(d.id);
                        }}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: 'var(--danger)',
                          cursor: 'pointer',
                          fontSize: '12px',
                        }}
                        title={t('email.delete') || 'Delete Draft'}
                      >
                        ✕
                      </button>
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                      To: {Array.isArray(d.to) ? d.to.join(', ') : d.to_addrs || '(No recipient)'}
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                      {d.bodyText ? d.bodyText.slice(0, 60) : d.body_text ? d.body_text.slice(0, 60) : ''}
                    </div>
                  </div>
                ))}
              </>
            )}

            {/* IMAP Message List View */}
            {selectedAccountId && !isOutboxView && !isDraftsView && (
              <>
                {loadingMessages && messages.length === 0 && (
                  <div style={{ padding: '16px', color: 'var(--text-muted)', textAlign: 'center', fontSize: '13px' }}>
                    {t('email.loadingInbox') || 'Loading messages...'}
                  </div>
                )}
                {messages.length === 0 && !loadingMessages && (
                  <div style={{ padding: '16px', color: 'var(--text-muted)', textAlign: 'center', fontSize: '13px' }}>
                    {error ? (t('email.inboxUnavailable') || 'Folder could not be read') : (t('email.noMessages') || 'Folder is empty')}
                  </div>
                )}
                {messages.map((msg) => {
                  const active = selectedMessage?.uid === msg.uid;
                  const isSeen = msg.seen || msg.flags?.some((f) => /\\seen/i.test(f));
                  const isFlagged = msg.flagged || msg.flags?.some((f) => /\\flagged/i.test(f));
                  const isAnswered = msg.answered || msg.flags?.some((f) => /\\answered/i.test(f));

                  return (
                    <div
                      key={msg.uid}
                      onClick={() => selectedAccountId && void loadMessage(selectedAccountId, msg.uid, selectedFolder)}
                      style={{
                        padding: '10px 12px',
                        borderRadius: '6px',
                        cursor: 'pointer',
                        backgroundColor: active ? 'var(--control-bg-active)' : 'transparent',
                        border: active ? '1px solid var(--accent)' : '1px solid transparent',
                        marginBottom: '6px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '2px',
                      }}
                    >
                      <div style={{ fontSize: '12px', color: 'var(--text-secondary)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontWeight: isSeen ? 400 : 700, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '180px' }}>
                          {msg.from}
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          {isAnswered && (
                            <span title={t('email.answered') || 'Replied'} style={{ fontSize: '11px', color: 'var(--accent)' }}>
                              ↩
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleToggleFlag(msg.uid, 'flagged', Boolean(isFlagged));
                            }}
                            style={{
                              background: 'none',
                              border: 'none',
                              cursor: 'pointer',
                              color: isFlagged ? 'var(--warn)' : 'var(--text-muted)',
                              fontSize: '13px',
                              padding: 0,
                            }}
                            title={isFlagged ? (t('email.unstar') || 'Unstar') : (t('email.star') || 'Star')}
                          >
                            ★
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleToggleFlag(msg.uid, 'seen', Boolean(isSeen));
                            }}
                            style={{
                              background: 'none',
                              border: 'none',
                              cursor: 'pointer',
                              color: isSeen ? 'var(--text-muted)' : 'var(--accent)',
                              fontSize: '11px',
                              padding: 0,
                            }}
                            title={isSeen ? (t('email.markUnread') || 'Mark unread') : (t('email.markRead') || 'Mark read')}
                          >
                            {isSeen ? '○' : '●'}
                          </button>
                          <span>{msg.date.slice(0, 10)}</span>
                        </div>
                      </div>
                      <div style={{ fontWeight: isSeen ? 500 : 700, fontSize: '13px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {msg.subject || '(No Subject)'}
                      </div>
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </div>

        {/* Column 4: Message View & Extracted Codes */}
        <div style={{ backgroundColor: 'var(--surface-1)', borderRadius: '8px', border: '1px solid var(--border)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)', fontWeight: 600, fontSize: '14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span>{t('email.messageView') || 'Message & Extracted Codes'}</span>
            {selectedMessage && (
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end' }}>
                <button
                  className="btn"
                  onClick={() => openReplyComposer(selectedMessage)}
                  style={{ fontSize: '12px', padding: '4px 8px' }}
                >
                  ↩ {t('email.reply') || 'Reply'}
                </button>
                <button
                  className="btn"
                  onClick={() => openReplyAllComposer(selectedMessage)}
                  style={{ fontSize: '12px', padding: '4px 8px' }}
                >
                  ↩↩ {t('email.replyAll') || 'Reply all'}
                </button>
                <button
                  className="btn"
                  onClick={() => openForwardComposer(selectedMessage)}
                  style={{ fontSize: '12px', padding: '4px 8px' }}
                >
                  ↪ {t('email.forward') || 'Forward'}
                </button>
                <select
                  value={moveTarget}
                  onChange={(e) => setMoveTarget(e.target.value)}
                  aria-label={t('email.moveTo') || 'Move to…'}
                  style={{ padding: '4px 6px', borderRadius: '4px', border: '1px solid var(--border)', backgroundColor: 'var(--surface-2)', color: 'var(--text)', fontSize: '12px', maxWidth: '110px' }}
                >
                  <option value="">{t('email.moveTo') || 'Move to…'}</option>
                  {folders.filter((f) => f.name !== selectedFolder).map((f) => (
                    <option key={f.name} value={f.name}>{f.name}</option>
                  ))}
                </select>
                <button
                  className="btn"
                  onClick={() => void handleMoveSelected()}
                  disabled={!moveTarget}
                  style={{ fontSize: '12px', padding: '4px 8px' }}
                >
                  {t('email.move') || 'Move'}
                </button>
                <button
                  className="btn"
                  onClick={() => void handleDeleteSelected()}
                  style={{ fontSize: '12px', padding: '4px 8px', color: 'var(--danger)' }}
                >
                  {t('email.delete') || 'Delete'}
                </button>
              </div>
            )}
          </div>

          <div style={{ flex: 1, overflowY: 'auto', padding: '16px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {loadingMessage && (
              <div style={{ color: 'var(--text-muted)', textAlign: 'center', marginTop: '24px' }}>
                {t('email.readingMessage') || 'Reading message...'}
              </div>
            )}

            {!selectedMessage && !loadingMessage && (
              <div style={{ color: 'var(--text-muted)', textAlign: 'center', marginTop: '24px', fontSize: '13px' }}>
                {t('email.selectMessagePrompt') || 'Select a message to view its body and verification codes'}
              </div>
            )}

            {selectedMessage && !loadingMessage && (
              <>
                {/* Extracted Codes Section (Byte-identical flow preserved) */}
                <div style={{ backgroundColor: 'var(--surface-2)', borderRadius: '6px', padding: '12px', border: '1px solid var(--border)' }}>
                  <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', marginBottom: '8px', letterSpacing: '0.5px' }}>
                    {t('email.extractedCodes') || 'Extracted Verification Codes / Links'}
                  </div>
                  {extractedCodes.length === 0 ? (
                    <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
                      {t('email.noCodesFound') || 'No codes or links detected in this message.'}
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                      {extractedCodes.map((code) => {
                        const isLink = code.startsWith('http://') || code.startsWith('https://');
                        const isCopied = copiedCode === code;
                        return (
                          <div
                            key={code}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                              padding: '6px 12px',
                              borderRadius: '6px',
                              backgroundColor: 'var(--control-bg-active)',
                              border: '1px solid var(--accent)',
                              fontSize: '13px',
                            }}
                          >
                            {isLink ? (
                              <a
                                href={code}
                                target="_blank"
                                rel="noreferrer"
                                style={{ color: 'var(--accent)', textDecoration: 'none', maxWidth: '320px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                              >
                                {code}
                              </a>
                            ) : (
                              <span style={{ fontWeight: 700, fontFamily: 'monospace', letterSpacing: '1px', fontSize: '15px', color: 'var(--text)' }}>
                                {code}
                              </span>
                            )}
                            <button
                              onClick={() => handleCopyCode(code)}
                              style={{
                                background: 'none',
                                border: 'none',
                                color: isCopied ? 'var(--ok)' : 'var(--accent)',
                                cursor: 'pointer',
                                padding: '2px 4px',
                                fontSize: '12px',
                                fontWeight: isCopied ? 600 : 500,
                              }}
                            >
                              {isCopied ? (t('email.copied') || 'Copied!') : (t('email.copy') || 'Copy')}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Message Header */}
                <div style={{ borderBottom: '1px solid var(--border)', paddingBottom: '12px' }}>
                  <h2 style={{ fontSize: '18px', margin: '0 0 8px', fontWeight: 600 }}>
                    {selectedMessage.subject || '(No Subject)'}
                  </h2>
                  <div style={{ fontSize: '13px', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <div><strong>From:</strong> {selectedMessage.from}</div>
                    {selectedMessage.to && selectedMessage.to.length > 0 ? (
                      <div><strong>{t('email.to') || 'To'}:</strong> {selectedMessage.to.join(', ')}</div>
                    ) : null}
                    {selectedMessage.cc && selectedMessage.cc.length > 0 ? (
                      <div><strong>{t('email.cc') || 'Cc'}:</strong> {selectedMessage.cc.join(', ')}</div>
                    ) : null}
                    <div><strong>Date:</strong> {selectedMessage.date}</div>
                  </div>
                </div>

                {/* Attachments */}
                {selectedMessage.attachments && selectedMessage.attachments.length > 0 ? (
                  <div style={{ border: '1px solid var(--border)', borderRadius: '6px', padding: '10px 12px', backgroundColor: 'var(--surface-2)' }}>
                    <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '8px' }}>
                      📎 {t('email.attachments') || 'Attachments'} ({selectedMessage.attachments.length})
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {selectedMessage.attachments.map((att, idx) => (
                        <div key={`${att.filename}-${idx}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', fontSize: '13px' }}>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            <strong>{att.filename}</strong>{' '}
                            <span style={{ color: 'var(--text-muted)', fontSize: '11px' }}>
                              {att.contentType} · {formatAttachmentSize(att.size)}
                            </span>
                          </span>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => downloadAttachment(att)}
                            style={{ flexShrink: 0, fontSize: '12px' }}
                          >
                            {t('email.download') || 'Download'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* Message Body: sandboxed HTML when available, plain-text fallback */}
                {selectedMessage.html && showHtmlBody ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                      <button type="button" className="btn btn-sm" onClick={() => setShowHtmlBody(false)} style={{ fontSize: '12px' }}>
                        {t('email.showPlainText') || 'Plain text'}
                      </button>
                      <button type="button" className="btn btn-sm" onClick={() => setAllowRemoteImages((v) => !v)} style={{ fontSize: '12px' }}>
                        {allowRemoteImages
                          ? (t('email.blockRemoteImages') || 'Block remote images')
                          : (t('email.showRemoteImages') || 'Show remote images')}
                      </button>
                    </div>
                    <iframe
                      title={selectedMessage.subject || 'Email content'}
                      sandbox=""
                      referrerPolicy="no-referrer"
                      srcDoc={buildSafeHtmlDoc(selectedMessage.html, allowRemoteImages)}
                      style={{ width: '100%', minHeight: '420px', border: '1px solid var(--border)', borderRadius: '6px', backgroundColor: '#fff' }}
                    />
                  </div>
                ) : (
                  <>
                    {selectedMessage.html ? (
                      <div>
                        <button type="button" className="btn btn-sm" onClick={() => setShowHtmlBody(true)} style={{ fontSize: '12px' }}>
                          {t('email.showHtml') || 'Show HTML'}
                        </button>
                      </div>
                    ) : null}
                    <div
                      style={{
                        fontSize: '14px',
                        lineHeight: '1.6',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                        fontFamily: 'inherit',
                      }}
                    >
                      {selectedMessage.body}
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Account Settings / Add Modal */}
      {showAccountModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
          }}
        >
          <div
            style={{
              backgroundColor: 'var(--surface-1)',
              borderRadius: '8px',
              border: '1px solid var(--border)',
              width: '520px',
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '24px',
              boxShadow: 'var(--shadow-lg)',
            }}
          >
            <h2 style={{ margin: '0 0 16px', fontSize: '18px', fontWeight: 600 }}>
              {modalMode === 'create'
                ? t('email.addAccount') || 'Add Email Account'
                : t('email.editAccount') || 'Edit Account Settings'}
            </h2>
            <form onSubmit={handleSaveAccount} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>
                  {t('email.label') || 'Label'}
                </label>
                <input
                  type="text"
                  value={formLabel}
                  onChange={(e) => setFormLabel(e.target.value)}
                  placeholder="My Gmail / Outlook"
                  style={{ width: '100%', padding: '8px 10px', borderRadius: '4px', border: '1px solid var(--border)', backgroundColor: 'var(--surface-2)', color: 'var(--text)' }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>
                    {t('email.email') || 'Email'}
                  </label>
                  <input
                    type="email"
                    required
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    placeholder="user@example.com"
                    style={{ width: '100%', padding: '8px 10px', borderRadius: '4px', border: '1px solid var(--border)', backgroundColor: 'var(--surface-2)', color: 'var(--text)' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>
                    {t('email.displayName') || 'Display Name'}
                  </label>
                  <input
                    type="text"
                    value={formDisplayName}
                    onChange={(e) => setFormDisplayName(e.target.value)}
                    placeholder="John Doe"
                    style={{ width: '100%', padding: '8px 10px', borderRadius: '4px', border: '1px solid var(--border)', backgroundColor: 'var(--surface-2)', color: 'var(--text)' }}
                  />
                </div>
              </div>

              {/* Profile Binding Picker */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>
                  {t('email.boundProfile') || 'Bound Browser Profile'}
                </label>
                <select
                  value={formProfileId}
                  onChange={(e) => setFormProfileId(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: '4px', border: '1px solid var(--border)', backgroundColor: 'var(--surface-2)', color: 'var(--text)' }}
                >
                  <option value="">{t('email.unbound') || 'None (Unbound)'}</option>
                  {profiles.map((p) => (
                    <option key={p.user_id} value={p.user_id}>
                      {p.name || p.user_id}
                    </option>
                  ))}
                </select>
              </div>

              {/* IMAP Config */}
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: '8px', marginTop: '4px' }}>
                <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                  IMAP Settings
                </span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px', gap: '8px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>
                    {t('email.host') || 'IMAP Host'}
                  </label>
                  <input
                    type="text"
                    required
                    value={formHost}
                    onChange={(e) => setFormHost(e.target.value)}
                    placeholder="imap.example.com"
                    style={{ width: '100%', padding: '8px 10px', borderRadius: '4px', border: '1px solid var(--border)', backgroundColor: 'var(--surface-2)', color: 'var(--text)' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>
                    {t('email.port') || 'Port'}
                  </label>
                  <input
                    type="number"
                    required
                    value={formPort}
                    onChange={(e) => setFormPort(e.target.value)}
                    placeholder="993"
                    style={{ width: '100%', padding: '8px 10px', borderRadius: '4px', border: '1px solid var(--border)', backgroundColor: 'var(--surface-2)', color: 'var(--text)' }}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>
                    {t('email.username') || 'Username'}
                  </label>
                  <input
                    type="text"
                    value={formUsername}
                    onChange={(e) => setFormUsername(e.target.value)}
                    placeholder="Leave empty to use Email"
                    style={{ width: '100%', padding: '8px 10px', borderRadius: '4px', border: '1px solid var(--border)', backgroundColor: 'var(--surface-2)', color: 'var(--text)' }}
                  />
                </div>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                    <label style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                      {t('email.password') || 'Password'}
                    </label>
                    {modalMode === 'edit' && selectedAccount?.has_password && !revealedPassword && (
                      <button
                        type="button"
                        onClick={() => void handleRevealPassword()}
                        style={{ background: 'none', border: 'none', color: 'var(--accent)', cursor: 'pointer', fontSize: '11px', padding: 0 }}
                      >
                        {t('email.revealPassword') || 'Reveal'}
                      </button>
                    )}
                  </div>
                  <input
                    type="password"
                    value={revealedPassword ?? formPassword}
                    onChange={(e) => {
                      setFormPassword(e.target.value);
                      setRevealedPassword(null);
                    }}
                    placeholder={modalMode === 'edit' ? '(Leave empty to keep existing)' : '••••••••'}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: '4px', border: '1px solid var(--border)', backgroundColor: 'var(--surface-2)', color: 'var(--text)' }}
                  />
                </div>
              </div>

              {/* SMTP Config */}
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: '8px', marginTop: '4px' }}>
                <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                  SMTP Settings (Send)
                </span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 100px', gap: '8px', alignItems: 'end' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>
                    {t('email.smtpHost') || 'SMTP Host'}
                  </label>
                  <input
                    type="text"
                    value={formSmtpHost}
                    onChange={(e) => setFormSmtpHost(e.target.value)}
                    placeholder="smtp.example.com"
                    style={{ width: '100%', padding: '8px 10px', borderRadius: '4px', border: '1px solid var(--border)', backgroundColor: 'var(--surface-2)', color: 'var(--text)' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>
                    {t('email.smtpPort') || 'Port'}
                  </label>
                  <input
                    type="number"
                    value={formSmtpPort}
                    onChange={(e) => setFormSmtpPort(e.target.value)}
                    placeholder="465"
                    style={{ width: '100%', padding: '8px 10px', borderRadius: '4px', border: '1px solid var(--border)', backgroundColor: 'var(--surface-2)', color: 'var(--text)' }}
                  />
                </div>
                <div style={{ paddingBottom: '8px' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={formSmtpSecure}
                      onChange={(e) => setFormSmtpSecure(e.target.checked)}
                    />
                    <span>SSL/TLS</span>
                  </label>
                </div>
              </div>

              {/* Signature */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>
                  {t('email.signature') || 'Signature'}
                </label>
                <textarea
                  rows={2}
                  value={formSignature}
                  onChange={(e) => setFormSignature(e.target.value)}
                  placeholder="Sent from my Browser Profile"
                  style={{ width: '100%', padding: '8px 10px', borderRadius: '4px', border: '1px solid var(--border)', backgroundColor: 'var(--surface-2)', color: 'var(--text)', resize: 'vertical' }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '12px' }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setShowAccountModal(false)}
                >
                  {t('email.cancel') || 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="btn primary"
                >
                  {t('email.save') || 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Composer Modal */}
      {showComposer && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
          }}
        >
          <div
            style={{
              backgroundColor: 'var(--surface-1)',
              borderRadius: '8px',
              border: '1px solid var(--border)',
              width: '600px',
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '24px',
              boxShadow: 'var(--shadow-lg)',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 600 }}>
                {composerInReplyTo
                  ? t('email.reply') || 'Reply'
                  : composerDraftId
                  ? `${t('email.drafts') || 'Draft'}`
                  : t('email.newEmail') || 'New Message'}
              </h2>
              <button
                onClick={() => setShowComposer(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: '16px' }}
              >
                ✕
              </button>
            </div>

            {composerError && (
              <div style={{ padding: '10px 12px', backgroundColor: 'var(--danger-bg)', border: '1px solid var(--danger)', borderRadius: '6px', color: 'var(--danger)', fontSize: '13px' }}>
                {composerError}
              </div>
            )}

            {composerNotice && (
              <div style={{ padding: '8px 12px', backgroundColor: 'var(--ok-bg)', border: '1px solid var(--ok)', borderRadius: '6px', color: 'var(--ok)', fontSize: '13px' }}>
                {composerNotice}
              </div>
            )}

            <form onSubmit={handleSendMail} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '3px' }}>
                  {t('email.to') || 'To'}
                </label>
                <input
                  type="text"
                  required
                  placeholder="recipient@example.com, other@example.com"
                  value={composerTo}
                  onChange={(e) => setComposerTo(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: '4px', border: '1px solid var(--border)', backgroundColor: 'var(--surface-2)', color: 'var(--text)' }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '3px' }}>
                    {t('email.cc') || 'Cc'}
                  </label>
                  <input
                    type="text"
                    value={composerCc}
                    onChange={(e) => setComposerCc(e.target.value)}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: '4px', border: '1px solid var(--border)', backgroundColor: 'var(--surface-2)', color: 'var(--text)', fontSize: '13px' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '3px' }}>
                    {t('email.bcc') || 'Bcc'}
                  </label>
                  <input
                    type="text"
                    value={composerBcc}
                    onChange={(e) => setComposerBcc(e.target.value)}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: '4px', border: '1px solid var(--border)', backgroundColor: 'var(--surface-2)', color: 'var(--text)', fontSize: '13px' }}
                  />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '3px' }}>
                  {t('email.subject') || 'Subject'}
                </label>
                <input
                  type="text"
                  required
                  value={composerSubject}
                  onChange={(e) => setComposerSubject(e.target.value)}
                  placeholder="Subject"
                  style={{ width: '100%', padding: '8px 10px', borderRadius: '4px', border: '1px solid var(--border)', backgroundColor: 'var(--surface-2)', color: 'var(--text)' }}
                />
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                  <label style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                    {t('email.body') || 'Body'}
                  </label>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      type="button"
                      onClick={() => setComposerIsHtml(false)}
                      style={{
                        padding: '2px 8px',
                        borderRadius: '4px',
                        border: 'none',
                        backgroundColor: !composerIsHtml ? 'var(--control-bg-active)' : 'transparent',
                        color: !composerIsHtml ? 'var(--accent)' : 'var(--text-muted)',
                        cursor: 'pointer',
                        fontSize: '11px',
                        fontWeight: !composerIsHtml ? 600 : 400,
                      }}
                    >
                      {t('email.bodyText') || 'Plain Text'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setComposerIsHtml(true)}
                      style={{
                        padding: '2px 8px',
                        borderRadius: '4px',
                        border: 'none',
                        backgroundColor: composerIsHtml ? 'var(--control-bg-active)' : 'transparent',
                        color: composerIsHtml ? 'var(--accent)' : 'var(--text-muted)',
                        cursor: 'pointer',
                        fontSize: '11px',
                        fontWeight: composerIsHtml ? 600 : 400,
                      }}
                    >
                      {t('email.bodyHtml') || 'HTML'}
                    </button>
                  </div>
                </div>

                {!composerIsHtml ? (
                  <textarea
                    rows={10}
                    value={composerBodyText}
                    onChange={(e) => setComposerBodyText(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '10px',
                      borderRadius: '4px',
                      border: '1px solid var(--border)',
                      backgroundColor: 'var(--surface-2)',
                      color: 'var(--text)',
                      fontFamily: 'inherit',
                      fontSize: '13px',
                      lineHeight: '1.5',
                      resize: 'vertical',
                    }}
                  />
                ) : (
                  <textarea
                    rows={10}
                    value={composerBodyHtml}
                    onChange={(e) => setComposerBodyHtml(e.target.value)}
                    placeholder="<p>HTML content...</p>"
                    style={{
                      width: '100%',
                      padding: '10px',
                      borderRadius: '4px',
                      border: '1px solid var(--border)',
                      backgroundColor: 'var(--surface-2)',
                      color: 'var(--text)',
                      fontFamily: 'monospace',
                      fontSize: '12px',
                      lineHeight: '1.5',
                      resize: 'vertical',
                    }}
                  />
                )}
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                  <label style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                    📎 {t('email.attachments') || 'Attachments'} ({composerAttachments.length})
                  </label>
                  <label className="btn btn-sm" style={{ cursor: 'pointer', fontSize: '12px' }}>
                    {t('email.attachFiles') || 'Attach files'}
                    <input
                      type="file"
                      multiple
                      onChange={(e) => void handlePickAttachments(e)}
                      style={{ display: 'none' }}
                    />
                  </label>
                </div>
                {composerAttachments.length > 0 ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                    {composerAttachments.map((att, idx) => (
                      <span
                        key={`${att.filename}-${idx}`}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '4px 8px', borderRadius: '4px', border: '1px solid var(--border)', backgroundColor: 'var(--surface-2)', fontSize: '12px' }}
                      >
                        {att.filename}
                        <span style={{ color: 'var(--text-muted)' }}>({formatAttachmentSize(att.size)})</span>
                        <button
                          type="button"
                          onClick={() => removeComposerAttachment(idx)}
                          title={t('email.removeAttachment') || 'Remove attachment'}
                          aria-label={t('email.removeAttachment') || 'Remove attachment'}
                          style={{ background: 'none', border: 'none', color: 'var(--danger)', cursor: 'pointer', padding: 0, fontSize: '12px' }}
                        >
                          ✕
                        </button>
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '12px' }}>
                <button
                  type="button"
                  className="btn"
                  disabled={composerSavingDraft}
                  onClick={() => void handleSaveDraft()}
                  style={{ fontSize: '13px' }}
                >
                  {composerSavingDraft ? (t('email.savingDraft') || 'Saving...') : (t('email.saveDraft') || 'Save Draft')}
                </button>

                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setShowComposer(false)}
                    style={{ fontSize: '13px' }}
                  >
                    {t('email.cancel') || 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    className="btn primary"
                    disabled={composerSending}
                    style={{ fontSize: '13px' }}
                  >
                    {composerSending ? (t('email.sending') || 'Sending...') : (t('email.send') || 'Send')}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default Email;
