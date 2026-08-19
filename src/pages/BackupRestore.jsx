import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useVault } from '../context/VaultContext';
import ImportBackupButton from '../components/ImportBackupButton';
import { ArrowRight, FileDown, FolderOpen, CheckCircle2 } from 'lucide-react';

const EXPORT_ERRORS = {
  'no-vault': 'לא נמצאה כספת לייצוא.',
  'write-failed': 'שמירת קובץ הגיבוי נכשלה.',
  unavailable: 'ייצוא גיבוי זמין רק באפליקציית המחשב.',
};

export default function BackupRestore() {
  const navigate = useNavigate();
  const { exportBackup } = useVault();
  const [exporting, setExporting] = useState(false);
  const [exportedPath, setExportedPath] = useState('');
  const [exportError, setExportError] = useState('');

  const handleExport = async () => {
    setExportError('');
    setExportedPath('');
    setExporting(true);
    try {
      const result = await exportBackup();
      if (result?.ok) {
        setExportedPath(result.filePath);
      } else if (!result?.canceled) {
        setExportError(EXPORT_ERRORS[result?.error] ?? EXPORT_ERRORS['write-failed']);
      }
    } finally {
      setExporting(false);
    }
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
          <label>ייבוא גיבוי</label>
          <p className="change-pw-description">
            ייבוא קובץ גיבוי מחליף את כל הנתונים בכספת הנוכחית בנתונים מהקובץ שנבחר — למשל כדי להעביר
            את הכספת שלך למחשב חדש. הפעולה אינה הפיכה.
          </p>
          <ImportBackupButton
            label="בחר קובץ גיבוי לייבוא"
            warnOverwrite
            className="btn btn-danger btn-full"
          />
        </div>
      </div>
    </div>
  );
}
