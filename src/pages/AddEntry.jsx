import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useVault } from '../context/VaultContext';
import { generatePassword, getPasswordStrength } from '../utils/passwordGenerator';
import { pickImageDataUrl, IMAGE_PICKER_ERRORS } from '../utils/imagePicker';
import {
  FIELD_KINDS,
  fieldKindInfo,
  isSecretKind,
  newField,
  toFieldList,
  fieldsToEntryShape,
} from '../utils/entryFields';
import { parseTotp, TOTP_ERRORS } from '../utils/totp';
import { scanTotpQr } from '../utils/qrScan';
import TotpCode from '../components/TotpCode';
import {
  ATTACHMENT_ERRORS,
  attachmentKind,
  attachmentDataUrl,
  formatBytes,
  pickDocuments,
  totalAttachmentBytes,
  withAddedAttachments,
} from '../utils/attachments';
import {
  Save, Shuffle, Eye, EyeOff, ArrowRight, ImagePlus, X, Plus,
  Paperclip, FileText, FileType2, Image as ImageIcon, File, ScanQrCode,
} from 'lucide-react';

// Sentinel for "define a new category inline". It is not a stored category key,
// so it can never collide with one coming from the vault.
const NEW_CATEGORY = '__new__';

// Sections a single entry can only have one of. The value-carrying fields
// (passwords, addresses, notes...) are deliberately *not* here — they are
// repeatable and live in `form.fields`.
const OPTIONAL_SECTIONS = [
  { key: 'icon', label: 'תמונה' },
  { key: 'category', label: 'קטגוריה' },
  { key: 'folderId', label: 'תיקייה' },
  { key: 'attachments', label: 'קבצים ומסמכים' },
];

const ATTACHMENT_ICONS = {
  image: ImageIcon,
  pdf: FileType2,
  doc: FileText,
  text: FileText,
  other: File,
};

export default function AddEntry() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const folderFromUrl = searchParams.get('folder');
  const { entries, folders, customCategories, addEntry, updateEntry, addCustomCategory } = useVault();
  const isEdit = Boolean(id);

  // The options are the vault's own categories and nothing else. The defaults
  // are seeded into the vault (at setup, or on unlock for a vault old enough to
  // predate the field), so they arrive through `customCategories` already —
  // listing a hardcoded copy as well showed every default twice, and falling
  // back to one when the stored list was empty made deleting a category
  // impossible, because the options never came from the vault at all.
  const categoryOptions = customCategories;

  const [form, setForm] = useState({
    title: '',
    category: 'website',
    folderId: folderFromUrl || null,
    icon: null,
    fields: [],
    attachments: [],
  });
  const [customCategoryName, setCustomCategoryName] = useState('');
  const [visibleSections, setVisibleSections] = useState(new Set());
  const [showFieldPicker, setShowFieldPicker] = useState(false);
  const [revealed, setRevealed] = useState({});
  const [iconError, setIconError] = useState('');
  const [attachmentError, setAttachmentError] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState({ id: null, message: '' });
  const [submitError, setSubmitError] = useState('');
  const [saving, setSaving] = useState(false);
  const hydratedFor = useRef(null);

  // Hydrates the form from the stored entry exactly once per id. It must not
  // re-run whenever `entries` changes identity — that would overwrite whatever
  // the user has typed with the saved values again.
  useEffect(() => {
    if (isEdit && hydratedFor.current !== id) {
      const entry = entries.find((e) => e.id === id);
      if (entry) {
        hydratedFor.current = id;
        setForm({
          title: entry.title || '',
          category: entry.category || 'website',
          folderId: entry.folderId || null,
          icon: entry.icon || null,
          // Entries saved before this version carry no `fields` array;
          // toFieldList builds one from username/password/url/notes/customFields.
          fields: toFieldList(entry),
          attachments: entry.attachments || [],
        });
        const sections = new Set();
        if (entry.icon) sections.add('icon');
        if (entry.category) sections.add('category');
        if (entry.folderId) sections.add('folderId');
        if (entry.attachments && entry.attachments.length > 0) sections.add('attachments');
        setVisibleSections(sections);
      }
    }
  }, [id, entries, isEdit]);

  const handleChange = (e) => {
    setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  };

  // ---- Repeatable value fields ----
  const addFieldOfKind = (kind) => {
    setForm((prev) => ({ ...prev, fields: [...prev.fields, newField(kind)] }));
    setShowFieldPicker(false);
  };

  const patchField = (fieldId, patch) => {
    setForm((prev) => ({
      ...prev,
      fields: prev.fields.map((f) => (f.id === fieldId ? { ...f, ...patch } : f)),
    }));
  };

  const removeFieldById = (fieldId) => {
    setForm((prev) => ({ ...prev, fields: prev.fields.filter((f) => f.id !== fieldId) }));
  };

  // Inserts the new row directly under the one it was added from, so a second
  // email sits next to the first instead of at the bottom of the form.
  const duplicateKind = (fieldId, kind) => {
    setForm((prev) => {
      const index = prev.fields.findIndex((f) => f.id === fieldId);
      const next = [...prev.fields];
      next.splice(index + 1, 0, newField(kind));
      return { ...prev, fields: next };
    });
  };

  const handleGenerate = (fieldId) => {
    patchField(fieldId, { value: generatePassword() });
    setRevealed((prev) => ({ ...prev, [fieldId]: true }));
  };

  // Fills the same field the manual key goes into. A failed scan leaves
  // whatever is already there alone.
  const handleScanQr = async (fieldId, source) => {
    setScanError({ id: null, message: '' });
    setScanning(true);
    const result = await scanTotpQr(source);
    setScanning(false);
    if (result.value) patchField(fieldId, { value: result.value });
    else if (result.error) setScanError({ id: fieldId, message: result.error });
  };

  // ---- Sections ----
  const addSection = (key) => {
    setVisibleSections((prev) => new Set([...prev, key]));
    setShowFieldPicker(false);
  };

  const removeSection = (key) => {
    setVisibleSections((prev) => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
    if (key === 'icon') setForm((prev) => ({ ...prev, icon: null }));
    if (key === 'attachments') setForm((prev) => ({ ...prev, attachments: [] }));
  };

  const handlePickIcon = async () => {
    setIconError('');
    const result = await pickImageDataUrl();
    if (result.dataUrl) {
      setForm((prev) => ({ ...prev, icon: result.dataUrl }));
    } else if (result.error) {
      setIconError(IMAGE_PICKER_ERRORS[result.error] ?? IMAGE_PICKER_ERRORS['read-failed']);
    }
  };

  // ---- Attachments ----
  const handlePickDocuments = async () => {
    setAttachmentError('');
    const result = await pickDocuments();
    if (result.error) {
      setAttachmentError(ATTACHMENT_ERRORS[result.error] ?? ATTACHMENT_ERRORS['read-failed']);
      return;
    }
    if (!result.files || result.files.length === 0) return;
    setForm((prev) => {
      const added = withAddedAttachments(prev.attachments, result.files);
      if (added.error) {
        setAttachmentError(ATTACHMENT_ERRORS[added.error]);
        return prev;
      }
      return { ...prev, attachments: added.attachments };
    });
  };

  const removeAttachment = (attachmentId) => {
    setForm((prev) => ({
      ...prev,
      attachments: prev.attachments.filter((a) => a.id !== attachmentId),
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;

    // A key that cannot produce codes is worth stopping for: saved silently, it
    // would only be discovered at the next login, when it is too late to fix.
    if (form.fields.some((f) => f.kind === 'totp' && f.value.trim() && parseTotp(f.value).error)) {
      setSubmitError('מפתח ה-2FA אינו תקין. תקן או הסר אותו כדי לשמור.');
      return;
    }

    let category = form.category;
    if (visibleSections.has('category') && category === NEW_CATEGORY) {
      if (!customCategoryName.trim()) return;
      category = await addCustomCategory(customCategoryName);
    }

    // `fieldsToEntryShape` drops empty rows and re-derives the legacy
    // username/password/url/notes mirrors that the rest of the app reads.
    const finalForm = {
      title: form.title,
      ...fieldsToEntryShape(form.fields),
      category: visibleSections.has('category') ? category : '',
      folderId: visibleSections.has('folderId') ? form.folderId : null,
      icon: visibleSections.has('icon') ? form.icon : null,
      attachments: visibleSections.has('attachments') ? form.attachments : [],
    };

    setSaving(true);
    setSubmitError('');
    try {
      if (isEdit) {
        await updateEntry(id, finalForm);
      } else {
        await addEntry(finalForm);
      }
    } catch {
      // The vault write failed, so nothing was stored. Staying on the form with
      // the values intact lets the user retry instead of navigating away
      // believing the entry was saved.
      setSubmitError('שמירת הכספת נכשלה. הפריט לא נשמר — נסה שוב.');
      setSaving(false);
      return;
    }
    const backFolder = finalForm.folderId || folderFromUrl;
    navigate(backFolder ? `/?folder=${backFolder}` : '/');
  };

  const hiddenSections = OPTIONAL_SECTIONS.filter((s) => !visibleSections.has(s.key));
  const attachmentsTotal = totalAttachmentBytes(form.attachments);

  const renderField = (field) => {
    const info = fieldKindInfo(field.kind);
    const secret = isSecretKind(field.kind);
    const shown = Boolean(revealed[field.id]);
    const totpError = field.kind === 'totp' && field.value.trim() ? parseTotp(field.value).error : null;
    const strength = field.kind === 'password' ? getPasswordStrength(field.value) : null;

    return (
      <div key={field.id} className="form-group form-group-removable entry-field-group">
        <div className="form-group-header">
          <input
            type="text"
            className="entry-field-label-input"
            value={field.label}
            onChange={(e) => patchField(field.id, { label: e.target.value })}
            placeholder={info.label}
            aria-label={'שם השדה: ' + info.label}
          />
          <div className="entry-field-head-actions">
            <button
              type="button"
              className="form-group-remove"
              onClick={() => duplicateKind(field.id, field.kind)}
              title={'הוסף עוד ' + info.label}
              aria-label={'הוסף עוד ' + info.label}
            >
              <Plus size={14} />
            </button>
            <button
              type="button"
              className="form-group-remove"
              onClick={() => removeFieldById(field.id)}
              title="הסר שדה"
              aria-label={'הסר ' + info.label}
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {field.kind === 'totp' && (
          <div className="totp-scan">
            <button type="button" className="btn btn-ghost btn-ghost-sm" disabled={scanning} onClick={() => handleScanQr(field.id, 'screen')}>
              <ScanQrCode size={16} />
              {scanning ? 'סורק...' : 'סרוק QR מהמסך'}
            </button>
            <button type="button" className="btn btn-ghost btn-ghost-sm" disabled={scanning} onClick={() => handleScanQr(field.id, 'image')}>
              <ImagePlus size={16} />
              QR מתמונה
            </button>
          </div>
        )}
        {scanError.id === field.id && scanError.message && (
          <p className="error-text error-text-right">{scanError.message}</p>
        )}

        {info.multiline ? (
          <textarea
            value={field.value}
            onChange={(e) => patchField(field.id, { value: e.target.value })}
            placeholder={info.placeholder}
            className="input textarea"
            rows={3}
          />
        ) : (
          <div className="input-group">
            <input
              type={secret && !shown ? 'password' : 'text'}
              value={field.value}
              onChange={(e) => patchField(field.id, { value: e.target.value })}
              placeholder={info.placeholder}
              className="input"
              dir={field.kind === 'text' ? 'auto' : 'ltr'}
            />
            {secret && (
              <button
                type="button"
                className="input-icon-btn"
                onClick={() => setRevealed((prev) => ({ ...prev, [field.id]: !prev[field.id] }))}
                aria-label={shown ? 'הסתר' : 'הצג'}
              >
                {shown ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            )}
            {field.kind === 'password' && (
              <button
                type="button"
                className="input-icon-btn generate-btn"
                onClick={() => handleGenerate(field.id)}
                aria-label="חולל סיסמה"
              >
                <Shuffle size={18} />
              </button>
            )}
          </div>
        )}

        {field.kind === 'totp' && !field.value.trim() && (
          <p className="totp-help">
            הצג את קוד ה-QR של האתר על המסך ולחץ "סרוק QR מהמסך", או הדבק כאן ידנית את המפתח שהאתר מציג.
          </p>
        )}
        {field.kind === 'totp' && <TotpCode value={field.value} />}
        {totpError && <p className="error-text error-text-right">{TOTP_ERRORS[totpError]}</p>}

        {strength && field.value && (
          <div
            className="strength-bar"
            style={{ '--strength-width': `${(strength.score / 6) * 100}%`, '--strength-color': strength.color }}
          >
            <div className="strength-fill" />
            <span className="strength-label">{strength.label}</span>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="add-page page-enter">
      <div className="page-header">
        <button className="btn btn-ghost" onClick={() => navigate(folderFromUrl ? `/?folder=${folderFromUrl}` : '/')}>
          <ArrowRight size={18} />
          חזרה
        </button>
        <h1>{isEdit ? 'עריכת כרטיסייה' : 'הוספת כרטיסייה חדשה'}</h1>
      </div>

      <form onSubmit={handleSubmit} className="entry-form">
        <div className="form-group">
          <label>שם</label>
          <input
            name="title"
            value={form.title}
            onChange={handleChange}
            placeholder="לדוגמה: Gmail, Facebook..."
            className="input"
            required
          />
        </div>

        {visibleSections.has('icon') && (
          <div className="form-group form-group-removable">
            <div className="form-group-header">
              <label>תמונה</label>
              <button type="button" className="form-group-remove" onClick={() => removeSection('icon')}>
                <X size={14} />
              </button>
            </div>
            <div className="entry-icon-picker">
              {form.icon ? (
                <div className="entry-icon-preview">
                  <img src={form.icon} alt="" className="entry-icon-img" />
                  <button type="button" className="entry-icon-remove" onClick={() => setForm((prev) => ({ ...prev, icon: null }))}>
                    <X size={14} />
                  </button>
                </div>
              ) : (
                <button type="button" className="entry-icon-upload" onClick={handlePickIcon}>
                  <ImagePlus size={22} />
                  <span>הוסף תמונה</span>
                </button>
              )}
              {form.icon && (
                <button type="button" className="btn btn-ghost btn-ghost-sm" onClick={handlePickIcon}>
                  החלף תמונה
                </button>
              )}
            </div>
            {iconError && <p className="error-text error-text-right">{iconError}</p>}
          </div>
        )}

        {visibleSections.has('category') && (
          <div className="form-group form-group-removable">
            <div className="form-group-header">
              <label>קטגוריה</label>
              <button type="button" className="form-group-remove" onClick={() => removeSection('category')}>
                <X size={14} />
              </button>
            </div>
            <select name="category" value={form.category} onChange={(e) => { handleChange(e); setCustomCategoryName(''); }} className="input">
              {categoryOptions.map((cat) => (
                <option key={cat.key} value={cat.key}>
                  {cat.label}
                </option>
              ))}
              <option value={NEW_CATEGORY}>+ קטגוריה חדשה...</option>
            </select>
            {form.category === NEW_CATEGORY && (
              <input
                type="text"
                value={customCategoryName}
                onChange={(e) => setCustomCategoryName(e.target.value)}
                placeholder="שם הקטגוריה החדשה..."
                className="input mt-8"
                autoFocus
                required
              />
            )}
          </div>
        )}

        {visibleSections.has('folderId') && (
          <div className="form-group form-group-removable">
            <div className="form-group-header">
              <label>תיקייה</label>
              <button type="button" className="form-group-remove" onClick={() => removeSection('folderId')}>
                <X size={14} />
              </button>
            </div>
            <select name="folderId" value={form.folderId || ''} onChange={(e) => setForm((prev) => ({ ...prev, folderId: e.target.value || null }))} className="input">
              <option value="">ללא תיקייה</option>
              {folders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {form.fields.map(renderField)}

        {visibleSections.has('attachments') && (
          <div className="form-group form-group-removable">
            <div className="form-group-header">
              <label>
                <Paperclip size={14} /> קבצים ומסמכים
              </label>
              <button type="button" className="form-group-remove" onClick={() => removeSection('attachments')}>
                <X size={14} />
              </button>
            </div>
            <div className="attachment-list">
              {form.attachments.map((att) => {
                const Icon = ATTACHMENT_ICONS[attachmentKind(att)] ?? File;
                return (
                  <div key={att.id} className="attachment-row">
                    {attachmentKind(att) === 'image' ? (
                      <img src={attachmentDataUrl(att)} alt="" className="attachment-thumb" />
                    ) : (
                      <span className="attachment-icon"><Icon size={18} /></span>
                    )}
                    <div className="attachment-meta">
                      <span className="attachment-name" title={att.name}>{att.name}</span>
                      <span className="attachment-size">{formatBytes(att.size)}</span>
                    </div>
                    <button
                      type="button"
                      className="form-group-remove"
                      onClick={() => removeAttachment(att.id)}
                      aria-label={'הסר את ' + att.name}
                    >
                      <X size={14} />
                    </button>
                  </div>
                );
              })}
              <button type="button" className="add-field-btn custom-field-add-btn" onClick={handlePickDocuments}>
                <Plus size={16} />
                <span>הוסף קובץ</span>
              </button>
            </div>
            {form.attachments.length > 0 && (
              <p className="attachment-total">סך הכל {formatBytes(attachmentsTotal)}</p>
            )}
            {attachmentError && <p className="error-text error-text-right">{attachmentError}</p>}
          </div>
        )}

        <div className="add-field-section">
          <button type="button" className="add-field-btn" onClick={() => setShowFieldPicker(!showFieldPicker)}>
            <Plus size={18} />
            <span>הוסף שדה</span>
          </button>
          {showFieldPicker && (
            <div className="field-picker">
              {/* Every kind stays on the menu however many times it has already
                  been used — that is the whole point: one entry can carry three
                  passwords and two email addresses. */}
              <span className="field-picker-group">שדות</span>
              {FIELD_KINDS.map((kind) => (
                <button
                  key={kind.kind}
                  type="button"
                  className="field-picker-option"
                  onClick={() => addFieldOfKind(kind.kind)}
                >
                  <Plus size={14} />
                  {kind.label}
                </button>
              ))}
              {hiddenSections.length > 0 && (
                <>
                  <span className="field-picker-group">נוסף</span>
                  {hiddenSections.map((section) => (
                    <button
                      key={section.key}
                      type="button"
                      className="field-picker-option"
                      onClick={() => addSection(section.key)}
                    >
                      <Plus size={14} />
                      {section.label}
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
        </div>

        {submitError && <p className="error-text">{submitError}</p>}

        <button type="submit" className="btn btn-primary btn-full" disabled={saving}>
          <Save size={18} />
          {saving ? 'שומר...' : isEdit ? 'שמור שינויים' : 'הוסף לכספת'}
        </button>
      </form>
    </div>
  );
}
