import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useVault, DEFAULT_CATEGORIES } from '../context/VaultContext';
import { generatePassword, getPasswordStrength } from '../utils/passwordGenerator';
import { pickImageDataUrl, IMAGE_PICKER_ERRORS } from '../utils/imagePicker';
import { Save, Shuffle, Eye, EyeOff, ArrowRight, ImagePlus, X, Plus } from 'lucide-react';

// Sentinel for "define a new category inline". It is not a stored category key,
// so it can never collide with one coming from the vault.
const NEW_CATEGORY = '__new__';

const OPTIONAL_FIELDS = [
  { key: 'icon', label: 'תמונה' },
  { key: 'category', label: 'קטגוריה' },
  { key: 'folderId', label: 'תיקייה' },
  { key: 'username', label: 'שם משתמש / אימייל' },
  { key: 'password', label: 'סיסמה' },
  { key: 'url', label: 'כתובת אתר (URL)' },
  { key: 'notes', label: 'הערות' },
  { key: 'customFields', label: 'שדות מותאמים אישית (API, PIN...)' },
];

const CUSTOM_FIELD_TYPES = [
  { value: 'text', label: 'טקסט' },
  { value: 'secret', label: 'סודי (סיסמה/PIN)' },
  { value: 'api', label: 'API Key' },
];

export default function AddEntry() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const folderFromUrl = searchParams.get('folder');
  const { entries, folders, customCategories, addEntry, updateEntry, addCustomCategory } = useVault();
  const isEdit = Boolean(id);

  // The default categories are seeded into the vault at setup, so they arrive
  // here through `customCategories` already. Listing a hardcoded copy alongside
  // them (as this form used to) rendered every default category twice, with
  // duplicate React keys and two identical-looking options per category.
  const categoryOptions = customCategories.length > 0 ? customCategories : DEFAULT_CATEGORIES;

  const [form, setForm] = useState({
    title: '',
    username: '',
    password: '',
    url: '',
    category: 'website',
    folderId: folderFromUrl || null,
    icon: null,
    notes: '',
    customFields: [],
  });
  const [showPassword, setShowPassword] = useState(false);
  const [customCategoryName, setCustomCategoryName] = useState('');
  const [visibleFields, setVisibleFields] = useState(new Set());
  const [showFieldPicker, setShowFieldPicker] = useState(false);
  const [visibleCustomPasswords, setVisibleCustomPasswords] = useState({});
  const [iconError, setIconError] = useState('');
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
          username: entry.username || '',
          password: entry.password || '',
          url: entry.url || '',
          category: entry.category || 'website',
          folderId: entry.folderId || null,
          icon: entry.icon || null,
          notes: entry.notes || '',
          customFields: entry.customFields || [],
        });
        // Show fields that have values in edit mode
        const fields = new Set();
        if (entry.icon) fields.add('icon');
        if (entry.category) fields.add('category');
        if (entry.folderId) fields.add('folderId');
        if (entry.username) fields.add('username');
        if (entry.password) fields.add('password');
        if (entry.url) fields.add('url');
        if (entry.notes) fields.add('notes');
        if (entry.customFields && entry.customFields.length > 0) fields.add('customFields');
        setVisibleFields(fields);
      }
    }
  }, [id, entries, isEdit]);

  const handleChange = (e) => {
    setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const handleGenerate = () => {
    setForm((prev) => ({ ...prev, password: generatePassword() }));
    setShowPassword(true);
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

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    let finalForm = { ...form };
    if (visibleFields.has('category') && form.category === NEW_CATEGORY) {
      if (!customCategoryName.trim()) return;
      finalForm.category = await addCustomCategory(customCategoryName);
    }
    // Clear values of hidden fields
    if (!visibleFields.has('username')) finalForm.username = '';
    if (!visibleFields.has('password')) finalForm.password = '';
    if (!visibleFields.has('url')) finalForm.url = '';
    if (!visibleFields.has('notes')) finalForm.notes = '';
    if (!visibleFields.has('category')) finalForm.category = '';
    if (!visibleFields.has('folderId')) finalForm.folderId = null;
    if (!visibleFields.has('icon')) finalForm.icon = null;
    if (!visibleFields.has('customFields')) finalForm.customFields = [];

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

  const addField = (key) => {
    setVisibleFields((prev) => new Set([...prev, key]));
    setShowFieldPicker(false);
  };

  const removeField = (key) => {
    setVisibleFields((prev) => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  };

  const hiddenFields = OPTIONAL_FIELDS.filter((f) => !visibleFields.has(f.key));
  const strength = getPasswordStrength(form.password);

  return (
    <div className="add-page page-enter">
      <div className="page-header">
        <button className="btn btn-ghost" onClick={() => navigate(folderFromUrl ? `/?folder=${folderFromUrl}` : '/')}>
          <ArrowRight size={18} />
          חזרה
        </button>
        <h1>{isEdit ? 'עריכת סיסמה' : 'הוספת סיסמה חדשה'}</h1>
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

        {visibleFields.has('icon') && (
          <div className="form-group form-group-removable">
            <div className="form-group-header">
              <label>תמונה</label>
              <button type="button" className="form-group-remove" onClick={() => { removeField('icon'); setForm((prev) => ({ ...prev, icon: null })); }}>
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

        {visibleFields.has('category') && (
          <div className="form-group form-group-removable">
            <div className="form-group-header">
              <label>קטגוריה</label>
              <button type="button" className="form-group-remove" onClick={() => removeField('category')}>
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

        {visibleFields.has('folderId') && (
          <div className="form-group form-group-removable">
            <div className="form-group-header">
              <label>תיקייה</label>
              <button type="button" className="form-group-remove" onClick={() => removeField('folderId')}>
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

        {visibleFields.has('username') && (
          <div className="form-group form-group-removable">
            <div className="form-group-header">
              <label>שם משתמש / אימייל</label>
              <button type="button" className="form-group-remove" onClick={() => removeField('username')}>
                <X size={14} />
              </button>
            </div>
            <input
              name="username"
              value={form.username}
              onChange={handleChange}
              placeholder="user@example.com"
              className="input"
            />
          </div>
        )}

        {visibleFields.has('password') && (
          <div className="form-group form-group-removable">
            <div className="form-group-header">
              <label>סיסמה</label>
              <button type="button" className="form-group-remove" onClick={() => removeField('password')}>
                <X size={14} />
              </button>
            </div>
            <div className="input-group">
              <input
                name="password"
                type={showPassword ? 'text' : 'password'}
                value={form.password}
                onChange={handleChange}
                placeholder="הזן או חולל סיסמה"
                className="input"
              />
              <button
                type="button"
                className="input-icon-btn"
                onClick={() => setShowPassword(!showPassword)}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
              <button type="button" className="input-icon-btn generate-btn" onClick={handleGenerate}>
                <Shuffle size={18} />
              </button>
            </div>
            {form.password && (
              <div className="strength-bar" style={{ '--strength-width': `${(strength.score / 6) * 100}%`, '--strength-color': strength.color }}>
                <div className="strength-fill" />
                <span className="strength-label">
                  {strength.label}
                </span>
              </div>
            )}
          </div>
        )}

        {visibleFields.has('url') && (
          <div className="form-group form-group-removable">
            <div className="form-group-header">
              <label>כתובת אתר (URL)</label>
              <button type="button" className="form-group-remove" onClick={() => removeField('url')}>
                <X size={14} />
              </button>
            </div>
            <input
              name="url"
              value={form.url}
              onChange={handleChange}
              placeholder="https://example.com"
              className="input"
            />
          </div>
        )}

        {visibleFields.has('notes') && (
          <div className="form-group form-group-removable">
            <div className="form-group-header">
              <label>הערות</label>
              <button type="button" className="form-group-remove" onClick={() => removeField('notes')}>
                <X size={14} />
              </button>
            </div>
            <textarea
              name="notes"
              value={form.notes}
              onChange={handleChange}
              placeholder="הערות נוספות..."
              className="input textarea"
              rows={3}
            />
          </div>
        )}

        {visibleFields.has('customFields') && (
          <div className="form-group form-group-removable">
            <div className="form-group-header">
              <label>שדות מותאמים אישית</label>
              <button type="button" className="form-group-remove" onClick={() => { removeField('customFields'); setForm((prev) => ({ ...prev, customFields: [] })); }}>
                <X size={14} />
              </button>
            </div>
            <div className="custom-fields-list">
              {form.customFields.map((field, idx) => (
                <div key={idx} className="custom-field-row">
                  <select
                    value={field.type}
                    onChange={(e) => {
                      const newFields = [...form.customFields];
                      newFields[idx] = { ...newFields[idx], type: e.target.value };
                      setForm((prev) => ({ ...prev, customFields: newFields }));
                    }}
                    className="input custom-field-type"
                  >
                    {CUSTOM_FIELD_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={field.label}
                    onChange={(e) => {
                      const newFields = [...form.customFields];
                      newFields[idx] = { ...newFields[idx], label: e.target.value };
                      setForm((prev) => ({ ...prev, customFields: newFields }));
                    }}
                    placeholder="שם השדה"
                    className="input custom-field-label"
                  />
                  <div className="custom-field-value-wrap">
                    <input
                      type={(field.type === 'secret' || field.type === 'api') && !visibleCustomPasswords[idx] ? 'password' : 'text'}
                      value={field.value}
                      onChange={(e) => {
                        const newFields = [...form.customFields];
                        newFields[idx] = { ...newFields[idx], value: e.target.value };
                        setForm((prev) => ({ ...prev, customFields: newFields }));
                      }}
                      placeholder={field.type === 'api' ? 'API Key / Value' : field.type === 'secret' ? 'ערך סודי' : 'ערך'}
                      className="input custom-field-value"
                      dir="ltr"
                    />
                    {(field.type === 'secret' || field.type === 'api') && (
                      <button
                        type="button"
                        className="custom-field-eye"
                        onClick={() => setVisibleCustomPasswords((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                      >
                        {visibleCustomPasswords[idx] ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    className="form-group-remove"
                    onClick={() => {
                      const newFields = form.customFields.filter((_, i) => i !== idx);
                      setForm((prev) => ({ ...prev, customFields: newFields }));
                    }}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="add-field-btn custom-field-add-btn"
                onClick={() => {
                  setForm((prev) => ({
                    ...prev,
                    customFields: [...prev.customFields, { type: 'text', label: '', value: '' }],
                  }));
                }}
              >
                <Plus size={16} />
                <span>הוסף שדה</span>
              </button>
            </div>
          </div>
        )}

        {hiddenFields.length > 0 && (
          <div className="add-field-section">
            <button type="button" className="add-field-btn" onClick={() => setShowFieldPicker(!showFieldPicker)}>
              <Plus size={18} />
              <span>הוסף שדה</span>
            </button>
            {showFieldPicker && (
              <div className="field-picker">
                {hiddenFields.map((field) => (
                  <button
                    key={field.key}
                    type="button"
                    className="field-picker-option"
                    onClick={() => addField(field.key)}
                  >
                    <Plus size={14} />
                    {field.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {submitError && <p className="error-text">{submitError}</p>}

        <button type="submit" className="btn btn-primary btn-full" disabled={saving}>
          <Save size={18} />
          {saving ? 'שומר...' : isEdit ? 'שמור שינויים' : 'הוסף לכספת'}
        </button>
      </form>
    </div>
  );
}
