import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useVault } from '../context/VaultContext';
import ConfirmDialog from '../components/ConfirmDialog';
import {
  ArrowRight, FileDown, FileUp, FolderOpen, CheckCircle2, Eye, EyeOff,
  GitMerge, Replace, X,
} from 'lucide-react';

const EXPORT_ERRORS = {
  'no-vault': 'לא נמצאה כספת לייצוא.',
  'write-failed': 'שמירת קובץ הגיבוי נכשלה.',
  unavailable: 'ייצוא גיבוי זמין רק באפליקציית המחשב.',
};

const IMPORT_ERRORS = {
  'invalid-file': 'הקובץ שנבחר אינו קובץ גיבוי תקין של MyPassword.',
  'read-failed': 'קריאת הקובץ נכשלה. בדוק שהקובץ קיים ונסה שוב.',
  unavailable: 'ייבוא גיבוי זמין רק באפליקציית המחשב.',
};

// The vault has to be open to reach this screen at all, which is what makes both
// halves safe: an export can only be produced by someone who just proved they
// can open the vault, and an import lands inside the open vault rather than
// replacing the file underneath it.
export default function BackupRestore() {
  const navigate = useNavigate();
  const { exportBackup, pickBackupFile, readBackup, importBackupData } = useVault();

  const [exporting, setExporting] = useState(false);
  const [exportedPath, setExportedPath] = useState('');
  const [exportError, setExportError] = useState('');

  const [file, setFile] = useState(null);        // { content, fileName }
  const [secret, setSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [mode, setMode] = useState('merge');     // 'merge' | 'replace'
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');
  const [result, setResult] = useState(null);
  const [confirmReplace, setConfirmReplace] = useState(false);

  const handleExport = async () => {
    setExportError('');
    setExportedPath('');
    setExporting(true);
    try {
      const res = await exportBackup();
      if (res?.ok) {
        setExportedPath(res.filePath);
      } else if (!res?.canceled) {
        setExportError(EXPORT_ERRORS[res?.error] ?? EXPORT_ERRORS['write-failed']);
      }
    } finally {
      setExporting(false);
    }
  };

  const handlePick = async () => {
    setImportError('');
    setResult(null);
    const res = await pickBackupFile();
    if (res?.ok) {
      setFile({ content: res.content, fileName: res.fileName });
      setSecret('');
    } else if (!res?.canceled) {
      setImportError(IMPORT_ERRORS[res?.error] ?? IMPORT_ERRORS['read-failed']);
    }
  };

  const clearFile = () => {
    setFile(null);
    setSecret('');
    setImportError('');
  };

  const runImport = async () => {
    setConfirmReplace(false);
    setImporting(true);
    setImportError('');
    try {
      // Decrypting first means a wrong password costs the user nothing — the
      // open vault is not touched until there is something real to write.
      const imported = await readBackup(file.content, secret);
      setResult(await importBackupData(imported, mode));
      setFile(null);
      setSecret('');
    } catch (err) {
      setImportError(err?.message || 'ייבוא הגיבוי נכשל');
    } finally {
      setImporting(false);
    }
  };

  const handleImport = (e) => {
    e.preventDefault();
    if (!file || !secret || importing) return;
    if (mode === 'replace') {
      setConfirmReplace(true);
      return;
    }
    runImport();
  };

  return (
    <div className="add-page page-enter">
      <div className="page-header">
        <button className="btn btn-ghost" onClick={() => navigate('/')}>
          <ArrowRight size={18} />
          חזרה
        </button>
        <h1>גיבוי ושחזור</h1>
      </div>

      <div className="entry-form">
        <div className="form-group">
          <label>ייצוא גיבוי</label>
          <p className="change-pw-description">
            שומר קובץ מוצפן עם כל הסיסמאות, התיקיות והקטגוריות שלך — אפשר להעביר אותו בכל דרך שנוחה
            (USB, ענן, אימייל). הקובץ מוצפן באותה סיסמה ראשית ומפתח שחזור כמו הכספת, כך שרק אתה יכול
            לפתוח אותו.
          </p>
          <button className="btn btn-primary btn-full" onClick={handleExport} disabled={exporting}>
            <FileDown size={18} />
            {exporting ? 'שומר...' : 'ייצוא גיבוי'}
          </button>
          {exportedPath && (
            <div className="pdf-saved-box pdf-saved-box-compact">
              <CheckCircle2 size={20} className="icon-success" />
              <div className="pdf-saved-text">
                <strong>הגיבוי נשמר בהצלחה</strong>
                <span className="pdf-saved-path" dir="ltr">{exportedPath}</span>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-ghost-sm"
                onClick={() => window.electronAPI?.revealInFolder(exportedPath)}
              >
                <FolderOpen size={14} />
                הצג בתיקייה
              </button>
            </div>
          )}
          {exportError && <p className="error-text">{exportError}</p>}
        </div>

        <div className="form-group">
          <label>ייבוא מקובץ גיבוי</label>
          <p className="change-pw-description">
            הנתונים מהקובץ נכנסים לכספת הפתוחה ומוצפנים מחדש במפתחות שלה — הסיסמה הראשית ומפתח
            השחזור הנוכחיים שלך ממשיכים לעבוד, והכספת נשארת פתוחה.
          </p>

          {!file ? (
            <button className="btn btn-ghost btn-full btn-outline" onClick={handlePick} disabled={importing}>
              <FileUp size={18} />
              בחר קובץ גיבוי
            </button>
          ) : (
            <form onSubmit={handleImport} className="import-flow">
              <div className="pdf-saved-box pdf-saved-box-compact">
                <CheckCircle2 size={20} className="icon-success" />
                <div className="pdf-saved-text">
                  <strong>הקובץ נבחר</strong>
                  <span className="pdf-saved-path" dir="ltr">{file.fileName}</span>
                </div>
                <button type="button" className="btn btn-ghost btn-ghost-sm" onClick={clearFile} disabled={importing}>
                  <X size={14} />
                  קובץ אחר
                </button>
              </div>

              <label className="import-field-label">הסיסמה הראשית של הקובץ</label>
              <p className="import-hint">
                זו הסיסמה שהקובץ יוצא איתה — לא בהכרח הסיסמה של הכספת הפתוחה. אפשר גם להזין את מפתח
                השחזור של אותו קובץ.
              </p>
              <div className="input-group">
                <input
                  type={showSecret ? 'text' : 'password'}
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder="סיסמה ראשית או מפתח שחזור"
                  className="input"
                  autoFocus
                  autoComplete="off"
                />
                <button
                  type="button"
                  className="input-icon-btn"
                  onClick={() => setShowSecret(!showSecret)}
                  aria-label={showSecret ? 'הסתר סיסמה' : 'הצג סיסמה'}
                >
                  {showSecret ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>

              <label className="import-field-label">מה לעשות עם הנתונים?</label>
              <div className="import-modes">
                <button
                  type="button"
                  className={`import-mode ${mode === 'merge' ? 'selected' : ''}`}
                  onClick={() => setMode('merge')}
                  aria-pressed={mode === 'merge'}
                >
                  <GitMerge size={20} />
                  <strong>שילוב עם הקיים</strong>
                  <span>מוסיף לכספת את מה שיש בקובץ ולא קיים בה כבר. שום דבר קיים לא נמחק, וכפילויות מדולגות.</span>
                </button>
                <button
                  type="button"
                  className={`import-mode ${mode === 'replace' ? 'selected' : ''}`}
                  onClick={() => setMode('replace')}
                  aria-pressed={mode === 'replace'}
                >
                  <Replace size={20} />
                  <strong>כספת לפי הקובץ בלבד</strong>
                  <span>מחליף את כל תוכן הכספת בתוכן הקובץ. מה שקיים עכשיו בכספת יימחק.</span>
                </button>
              </div>

              {importError && <p className="error-text">{importError}</p>}

              <button
                type="submit"
                className={`btn btn-full ${mode === 'replace' ? 'btn-danger' : 'btn-primary'}`}
                disabled={!secret || importing}
              >
                {importing ? 'מייבא...' : mode === 'replace' ? 'החלף את תוכן הכספת' : 'שלב עם הכספת'}
              </button>
            </form>
          )}

          {!file && importError && <p className="error-text">{importError}</p>}

          {result && (
            <div className="pdf-saved-box pdf-saved-box-compact">
              <CheckCircle2 size={20} className="icon-success" />
              <div className="pdf-saved-text">
                <strong>{result.replaced ? 'תוכן הכספת הוחלף' : 'הייבוא הושלם'}</strong>
                <span>
                  {result.replaced
                    ? `${result.entriesAdded} סיסמאות, ${result.foldersAdded} תיקיות`
                    : `נוספו ${result.entriesAdded} סיסמאות ו-${result.foldersAdded} תיקיות` +
                      (result.entriesSkipped > 0 ? ` · ${result.entriesSkipped} כפילויות דולגו` : '')}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmReplace}
        title="החלפת תוכן הכספת"
        message="כל הסיסמאות, התיקיות והקטגוריות שבכספת עכשיו יימחקו ויוחלפו בתוכן הקובץ. הפעולה אינה הפיכה. להמשיך?"
        confirmText="החלף"
        danger
        onConfirm={runImport}
        onCancel={() => setConfirmReplace(false)}
      />
    </div>
  );
}
