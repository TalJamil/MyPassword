import React, { useState } from 'react';
import { Shield, FileDown, FileCheck2, FolderOpen, Eye, EyeOff, AlertTriangle } from 'lucide-react';

const SAVE_ERRORS = {
  'invalid-key': 'המפתח שנוצר אינו תקין. סגור את החלון ונסה שוב.',
  'write-failed': 'כתיבת הקובץ נכשלה. בחר מקום אחר ונסה שוב.',
  unavailable: 'שמירת PDF זמינה רק באפליקציית המחשב.',
};

// Hands the user their recovery key as a PDF file.
//
// The key is delivered as a document rather than as a string to copy, because a
// clipboard copy is read-only for a few seconds and then gone — it is trivially
// lost, and any other program on the machine can read it while it sits there.
// The PDF is a durable artefact the user can print or move to a drive, and the
// same file unlocks the vault later without any typing.
//
// "Continue" stays locked until the file has actually been written and the user
// has confirmed they stored it. The manual reveal is the escape hatch: without
// it, a user whose disk is full or whose save dialog keeps failing would be
// unable to reach a vault they just created.
export default function RecoveryKeyCard({
  recoveryKey,
  title,
  description,
  doneLabel = 'המשך לכספת',
  onDone,
  wide = true,
}) {
  const [savedPath, setSavedPath] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [doneError, setDoneError] = useState('');

  const canContinue = (savedPath || revealed) && confirmed && !finishing;

  const handleSave = async () => {
    setSaveError('');
    const save = window.electronAPI?.saveRecoveryPdf;
    if (!save) {
      setSaveError(SAVE_ERRORS.unavailable);
      setRevealed(true);
      return;
    }
    setSaving(true);
    try {
      const result = await save(recoveryKey);
      if (result?.ok) {
        setSavedPath(result.filePath);
      } else if (!result?.canceled) {
        setSaveError(SAVE_ERRORS[result?.error] ?? SAVE_ERRORS['write-failed']);
      }
    } catch {
      setSaveError(SAVE_ERRORS['write-failed']);
    } finally {
      setSaving(false);
    }
  };

  // A rejection here used to disappear: the button simply re-enabled itself and
  // the user was left pressing it with no idea why nothing happened.
  const handleDone = async () => {
    setFinishing(true);
    setDoneError('');
    try {
      await onDone();
    } catch (err) {
      setDoneError(err?.message || 'פתיחת הכספת נכשלה. נסה שוב.');
    } finally {
      setFinishing(false);
    }
  };

  const fileName = savedPath ? savedPath.split(/[\\/]/).pop() : '';

  return (
    <div className={`auth-card ${wide ? 'auth-card-wide' : ''}`}>
      <div className="auth-icon">
        <Shield size={56} />
      </div>
      <h1>{title}</h1>
      <p className="auth-subtitle">{description}</p>

      {savedPath ? (
        <div className="pdf-saved-box">
          <FileCheck2 size={22} className="icon-success" />
          <div className="pdf-saved-text">
            <strong>הקובץ נשמר</strong>
            <span className="pdf-saved-path" dir="ltr" title={savedPath}>{fileName}</span>
          </div>
          <div className="pdf-saved-actions">
            {window.electronAPI?.revealInFolder && (
              <button className="btn btn-ghost btn-ghost-sm" onClick={() => window.electronAPI.revealInFolder(savedPath)}>
                <FolderOpen size={15} />
                פתח מקום הקובץ
              </button>
            )}
            <button className="btn btn-ghost btn-ghost-sm" onClick={handleSave} disabled={saving}>
              <FileDown size={15} />
              שמור עותק נוסף
            </button>
          </div>
        </div>
      ) : (
        <button className="btn btn-primary btn-full btn-lg" onClick={handleSave} disabled={saving}>
          <FileDown size={20} />
          {saving ? 'יוצר את הקובץ...' : 'שמור את מפתח השחזור כקובץ PDF'}
        </button>
      )}

      {saveError && <p className="error-text">{saveError}</p>}

      <div className="recovery-manual">
        <button className="recovery-manual-toggle" onClick={() => setRevealed((v) => !v)}>
          {revealed ? <EyeOff size={15} /> : <Eye size={15} />}
          {revealed ? 'הסתר את המפתח' : 'הצג את המפתח לגיבוי ידני'}
        </button>
        {revealed && (
          <div className="recovery-key-box">
            <code className="recovery-key-text" dir="ltr">{recoveryKey}</code>
          </div>
        )}
      </div>

      <div className="recovery-warning">
        <AlertTriangle size={16} />
        <span>
          הקובץ מכיל את המפתח בגלוי. שמור אותו בכונן חיצוני או בהדפסה — לא בתיקייה מסונכרנת לענן.
          לא ניתן להנפיק את המפתח הזה שוב.
        </span>
      </div>

      <label className="confirm-checkbox">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
          className="checkbox"
        />
        <span>שמרתי את מפתח השחזור במקום בטוח</span>
      </label>

      <button className="btn btn-primary btn-full" disabled={!canContinue} onClick={handleDone}>
        {finishing ? 'פותח את הכספת...' : doneLabel}
      </button>
      {doneError && <p className="error-text">{doneError}</p>}
      {!savedPath && !revealed && (
        <p className="auth-hint">שמור את הקובץ כדי להמשיך.</p>
      )}
    </div>
  );
}
