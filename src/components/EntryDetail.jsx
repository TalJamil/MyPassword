import React, { useEffect, useMemo, useState } from 'react';
import {
  X, Copy, Check, Eye, EyeOff, Pencil, Trash2, Star, ExternalLink, Download,
  Paperclip, FileText, FileType2, Image as ImageIcon, File, History, ChevronDown, ChevronUp,
  Folder, AlertTriangle,
} from 'lucide-react';
import { copyToClipboard as copyWithAutoClear } from '../utils/clipboard';
import { useToast } from '../context/ToastContext';
import { safeExternalUrl } from '../utils/url';
import { toFieldList, fieldLabel, isSecretKind } from '../utils/entryFields';
import { parseTotp, generateTotp, TOTP_ERRORS } from '../utils/totp';
import TotpCode from './TotpCode';
import {
  ATTACHMENT_ERRORS,
  attachmentKind,
  attachmentDataUrl,
  attachmentText,
  formatBytes,
  saveAttachmentToDisk,
} from '../utils/attachments';

const ATTACHMENT_ICONS = {
  image: ImageIcon,
  pdf: FileType2,
  doc: FileText,
  text: FileText,
  other: File,
};

// A read-only view of one entry, floating over the list.
//
// Opening a card used to mean opening the edit form, which put every value in a
// text input the user could change by accident and made "just give me the
// password" a four-step trip. This shows the entry instead, and every value here
// is a button: one click copies it (and the clipboard auto-clears afterwards,
// exactly as it does everywhere else in the app).
export default function EntryDetail({
  entry,
  categoryLabel,
  folderName,
  // True while a confirmation is stacked on top of this view. Escape then
  // belongs to that dialog — closing this one out from under it would leave the
  // "delete X?" prompt floating over an empty list.
  locked = false,
  onClose,
  onEdit,
  onDelete,
  onToggleFavorite,
}) {
  const [revealed, setRevealed] = useState({});
  // `ok` is not decoration. Copying can fail for real, and the previous version
  // of this screen announced "copied" without ever checking — which is how a
  // clipboard that was refused every single write went unnoticed.
  const [copyState, setCopyState] = useState({ id: null, ok: true });
  const [previewId, setPreviewId] = useState(null);
  const [showHistory, setShowHistory] = useState(false);
  const [attachmentError, setAttachmentError] = useState('');
  const showToast = useToast();

  useEffect(() => {
    if (locked) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, locked]);

  // Rebuilt only when the entry itself changes. The ids inside key the reveal
  // and copy state, so recomputing this on every render is how that state used
  // to get lost between the click and the re-render it caused.
  const fields = useMemo(() => toFieldList(entry), [entry]);

  if (!entry) return null;

  const attachments = entry.attachments ?? [];
  const link = safeExternalUrl(entry.url);

  const copy = async (text, key, label) => {
    if (!text) return;
    const ok = await copyWithAutoClear(text);
    setCopyState({ id: key, ok });
    showToast(
      ok ? `${label} הועתק בהצלחה` : `העתקת ${label} נכשלה`,
      ok ? 'success' : 'error',
    );
    setTimeout(() => setCopyState((prev) => (prev.id === key ? { id: null, ok: true } : prev)), 2000);
  };

  const saveAttachment = async (attachment) => {
    setAttachmentError('');
    const result = await saveAttachmentToDisk(attachment);
    if (result.ok || result.canceled) return;
    setAttachmentError(ATTACHMENT_ERRORS[result.error] ?? ATTACHMENT_ERRORS['write-failed']);
  };

  const renderValueRow = (field) => {
    const totp = field.kind === 'totp' ? parseTotp(field.value) : null;
    if (totp?.error) {
      return (
        <div key={field.id} className="detail-field">
          <span className="detail-field-label">{fieldLabel(field)}</span>
          <span className="detail-copy-error">{TOTP_ERRORS[totp.error]}</span>
        </div>
      );
    }
    // For 2FA the useful value is the current code, which is short-lived and so
    // shown unmasked. The key behind it stays in the edit form.
    const secret = !totp && isSecretKind(field.kind);
    const shown = Boolean(revealed[field.id]);
    const fieldLink = field.kind === 'url' ? safeExternalUrl(field.value) : null;
    const copied = copyState.id === field.id && copyState.ok;
    const failed = copyState.id === field.id && !copyState.ok;

    return (
      <div key={field.id} className="detail-field">
        <span className="detail-field-label">{fieldLabel(field)}</span>
        <div className="detail-field-row">
          <button
            type="button"
            className={`detail-value-btn${copied ? ' copied' : ''}${failed ? ' copy-failed' : ''}`}
            onClick={async () => copy(
              // Generated on click, so it can never be the code that just expired.
              totp ? await generateTotp(totp) : field.value,
              field.id,
              fieldLabel(field),
            )}
            title="לחץ להעתקה"
          >
            <span className={secret && !shown ? 'detail-value password-hidden' : 'detail-value'}>
              {totp ? <TotpCode value={field.value} /> : secret && !shown ? '••••••••••' : field.value}
            </span>
            <span className="detail-copy-hint">
              {copied && <><Check size={14} /> הועתק!</>}
              {failed && <><AlertTriangle size={14} /> נכשל</>}
              {!copied && !failed && <Copy size={14} />}
            </span>
          </button>
          {secret && (
            <button
              type="button"
              className="detail-icon-btn"
              onClick={() => setRevealed((prev) => ({ ...prev, [field.id]: !prev[field.id] }))}
              aria-label={shown ? 'הסתר' : 'הצג'}
            >
              {shown ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          )}
          {fieldLink && (
            <a
              className="detail-icon-btn"
              href={fieldLink}
              target="_blank"
              rel="noopener noreferrer"
              title="פתח אתר"
            >
              <ExternalLink size={15} />
            </a>
          )}
        </div>
        {failed && <span className="detail-copy-error">ההעתקה נכשלה. נסה שוב.</span>}
      </div>
    );
  };

  const renderAttachment = (attachment) => {
    const kind = attachmentKind(attachment);
    const Icon = ATTACHMENT_ICONS[kind] ?? File;
    const previewable = kind === 'image' || kind === 'text';
    const open = previewId === attachment.id;

    return (
      <div key={attachment.id} className="detail-attachment">
        <div className="detail-attachment-row">
          {kind === 'image' ? (
            <img src={attachmentDataUrl(attachment)} alt="" className="attachment-thumb" />
          ) : (
            <span className="attachment-icon"><Icon size={18} /></span>
          )}
          <div className="attachment-meta">
            <span className="attachment-name" title={attachment.name}>{attachment.name}</span>
            <span className="attachment-size">{formatBytes(attachment.size)}</span>
          </div>
          {previewable && (
            <button
              type="button"
              className="detail-icon-btn"
              onClick={() => setPreviewId(open ? null : attachment.id)}
              aria-label={open ? 'סגור תצוגה מקדימה' : 'תצוגה מקדימה'}
            >
              {open ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          )}
          {/* The only way a stored document leaves the vault is the user asking
              for this file, at a path they choose. Nothing writes a decrypted
              copy to a temp directory behind their back. */}
          <button
            type="button"
            className="detail-icon-btn"
            onClick={() => saveAttachment(attachment)}
            aria-label={'שמור את ' + attachment.name}
            title="שמור בשם..."
          >
            <Download size={15} />
          </button>
        </div>
        {open && kind === 'image' && (
          <img src={attachmentDataUrl(attachment)} alt={attachment.name} className="detail-attachment-preview" />
        )}
        {open && kind === 'text' && (
          <pre className="detail-attachment-text">{attachmentText(attachment)}</pre>
        )}
      </div>
    );
  };

  return (
    <div className="detail-overlay" onClick={onClose}>
      <div
        className="detail-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={entry.title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="detail-header">
          <div className="detail-header-icon">
            {entry.icon
              ? <img src={entry.icon} alt="" className="detail-icon-img" />
              : <span className="detail-icon-letter">{(entry.title || '?').charAt(0)}</span>}
          </div>
          <div className="detail-header-text">
            <h2>{entry.title}</h2>
            <div className="detail-header-meta">
              {categoryLabel && <span className="detail-chip">{categoryLabel}</span>}
              {folderName && (
                <span className="detail-chip">
                  <Folder size={12} /> {folderName}
                </span>
              )}
              {attachments.length > 0 && (
                <span className="detail-chip">
                  <Paperclip size={12} /> {attachments.length}
                </span>
              )}
            </div>
          </div>
          <button className="detail-close" onClick={onClose} aria-label="סגור">
            <X size={18} />
          </button>
        </div>

        <div className="detail-body">
          {fields.length === 0 && attachments.length === 0 && (
            <p className="detail-empty">אין עדיין תוכן בכרטיסייה הזו.</p>
          )}

          {fields.map(renderValueRow)}

          {attachments.length > 0 && (
            <div className="detail-section">
              <span className="detail-section-title">
                <Paperclip size={14} /> קבצים ומסמכים
              </span>
              {attachments.map(renderAttachment)}
              {attachmentError && <p className="error-text error-text-right">{attachmentError}</p>}
            </div>
          )}

          {entry.passwordHistory && entry.passwordHistory.length > 0 && (
            <div className="detail-section">
              <button
                className="password-history-toggle"
                onClick={() => setShowHistory((prev) => !prev)}
              >
                <History size={14} />
                <span>היסטוריית סיסמאות ({entry.passwordHistory.length})</span>
                {showHistory ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
              {showHistory && (
                <div className="password-history-list">
                  {entry.passwordHistory.map((ph, i) => (
                    <div key={i} className="password-history-item">
                      <span className="password-history-date">
                        {new Date(ph.changedAt).toLocaleDateString('he-IL')}
                      </span>
                      <span className="password-history-pw">{'••••••••'}</span>
                      <button
                        onClick={() => copy(ph.password, `hist-${i}`, 'סיסמה קודמת')}
                        title="העתק"
                      >
                        {copyState.id === `hist-${i}` && copyState.ok
                          ? <Check size={12} className="icon-success" />
                          : <Copy size={12} />}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="detail-footer">
          <button className="btn btn-ghost" onClick={() => onToggleFavorite(entry.id)}>
            <Star
              size={16}
              fill={entry.favorite ? '#f59e0b' : 'none'}
              stroke={entry.favorite ? '#f59e0b' : 'currentColor'}
            />
            {entry.favorite ? 'הסר ממועדפים' : 'הוסף למועדפים'}
          </button>
          {link && (
            <a className="btn btn-ghost" href={link} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={16} /> פתח אתר
            </a>
          )}
          <div className="detail-footer-spacer" />
          <button className="btn btn-ghost detail-danger" onClick={() => onDelete(entry)}>
            <Trash2 size={16} /> מחק
          </button>
          <button className="btn btn-primary" onClick={() => onEdit(entry.id)}>
            <Pencil size={16} /> ערוך
          </button>
        </div>
      </div>
    </div>
  );
}
