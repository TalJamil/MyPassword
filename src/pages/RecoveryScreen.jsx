import React, { useState } from 'react';
import { useVault } from '../context/VaultContext';
import { Shield, Eye, EyeOff, ArrowRight, FileUp, FileCheck2, Keyboard } from 'lucide-react';
import { getPasswordStrength, MIN_LENGTH } from '../utils/passwordGenerator';
import { isValidRecoveryKey, formatRecoveryKey } from '../utils/crypto';
import RecoveryKeyCard from '../components/RecoveryKeyCard';

const LOAD_ERRORS = {
  'not-a-pdf': 'הקובץ שנבחר אינו קובץ PDF.',
  'no-key-in-pdf': 'לא נמצא מפתח שחזור בקובץ. אם זהו עותק מודפס וסרוק, הקלד את המפתח ידנית.',
  'read-failed': 'קריאת הקובץ נכשלה. בדוק שהקובץ קיים ונסה שוב.',
  unavailable: 'טעינת PDF זמינה רק באפליקציית המחשב. הקלד את המפתח ידנית.',
};

export default function RecoveryScreen({ onBack }) {
  const [recoveryKey, setRecoveryKey] = useState('');
  const [keySource, setKeySource] = useState(null); // 'pdf' | 'manual'
  const [pdfName, setPdfName] = useState('');
  const [manualEntry, setManualEntry] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [newRecoveryKey, setNewRecoveryKey] = useState(null);
  const [restoring, setRestoring] = useState(false);
  const [shaking, setShaking] = useState(false);
  const [formError, setFormError] = useState('');
  const { recoverVault, commitPendingVault, enterVault, error } = useVault();

  const strength = getPasswordStrength(newPassword);
  const isValidPassword = newPassword.length >= MIN_LENGTH && newPassword === confirm;
  const keyReady = isValidRecoveryKey(recoveryKey);

  const handleLoadPdf = async () => {
    setLoadError('');
    const load = window.electronAPI?.loadRecoveryPdf;
    if (!load) {
      setLoadError(LOAD_ERRORS.unavailable);
      setManualEntry(true);
      return;
    }
    const result = await load();
    if (result?.ok) {
      setRecoveryKey(result.recoveryKey);
      setKeySource('pdf');
      setPdfName(result.fileName || '');
    } else if (!result?.canceled) {
      setLoadError(LOAD_ERRORS[result?.error] ?? LOAD_ERRORS['read-failed']);
    }
  };

  const handleRecover = async (e) => {
    e.preventDefault();
    if (!isValidPassword || !keyReady || restoring) return;
    setRestoring(true);
    setFormError('');
    try {
      const key = await recoverVault(recoveryKey, newPassword);
      // The re-keyed vault is on disk before its new recovery key is shown. The
      // other order left a user who saved the new PDF but never reached the last
      // button holding a key that opened nothing — the file on disk still had
      // the old recovery wrapper.
      await commitPendingVault();
      setNewRecoveryKey(key);
    } catch (err) {
      // A failure to *write* the re-keyed vault reports nothing through the
      // context, so without this the screen would just shake in silence.
      setFormError(err?.message || 'שחזור הכספת נכשל');
      setShaking(true);
      setTimeout(() => setShaking(false), 500);
    } finally {
      setRestoring(false);
    }
  };

  // Step 3: the vault is recovered and re-wrapped — hand over the new key.
  if (newRecoveryKey) {
    return (
      <div className="auth-screen">
        <RecoveryKeyCard
          recoveryKey={newRecoveryKey}
          title="הכספת שוחזרה!"
          description="הסיסמה הראשית שונתה בהצלחה ונשמרה, ונוצר מפתח שחזור חדש. קובץ ה-PDF הקודם כבר אינו בתוקף — שמור את החדש במקומו."
          onDone={enterVault}
        />
      </div>
    );
  }

  return (
    <div className="auth-screen">
      <div className={`auth-card auth-card-medium ${shaking ? 'shake' : ''}`}>
        <div className="auth-icon">
          <Shield size={56} />
        </div>
        <h1>שחזור כספת</h1>

        {!keyReady ? (
          <>
            <p className="auth-subtitle">
              שחזר את הכספת עם קובץ ה-PDF שקיבלת בהרשמה. אין צורך להקליד דבר — המפתח נקרא מתוך הקובץ.
            </p>

            <button className="btn btn-primary btn-full btn-lg" onClick={handleLoadPdf}>
              <FileUp size={20} />
              בחר את קובץ ה-PDF
            </button>

            {loadError && <p className="error-text">{loadError}</p>}

            {manualEntry ? (
              <div className="recovery-manual-entry">
                <label className="recovery-manual-label">
                  <Keyboard size={15} />
                  הקלד את המפתח המודפס בקובץ
                </label>
                <input
                  type="text"
                  value={recoveryKey}
                  onChange={(e) => setRecoveryKey(formatRecoveryKey(e.target.value))}
                  placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                  autoFocus
                  dir="ltr"
                  className="input recovery-key-input"
                  spellCheck={false}
                  autoComplete="off"
                />
                {recoveryKey && !keyReady && (
                  <p className="auth-hint">המפתח מכיל 24 תווים. עד כה הוזנו {recoveryKey.replace(/-/g, '').length}.</p>
                )}
              </div>
            ) : (
              <button className="btn btn-ghost btn-full mt-8" onClick={() => setManualEntry(true)}>
                <Keyboard size={16} />
                אין לי את הקובץ — אקליד את המפתח
              </button>
            )}
          </>
        ) : (
          <form onSubmit={handleRecover}>
            <div className="pdf-saved-box pdf-saved-box-compact">
              <FileCheck2 size={20} className="icon-success" />
              <div className="pdf-saved-text">
                <strong>{keySource === 'pdf' ? 'המפתח נקרא מהקובץ' : 'המפתח הוזן'}</strong>
                {keySource === 'pdf' && pdfName && (
                  <span className="pdf-saved-path" dir="ltr">{pdfName}</span>
                )}
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-ghost-sm"
                onClick={() => { setRecoveryKey(''); setKeySource(null); setPdfName(''); }}
              >
                שנה
              </button>
            </div>

            <p className="auth-subtitle">בחר סיסמה ראשית חדשה</p>
            <div className="input-group">
              <input
                type={showPassword ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder={`סיסמה ראשית חדשה (לפחות ${MIN_LENGTH} תווים)`}
                autoFocus
                className="input"
              />
              <button
                type="button"
                className="input-icon-btn"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? 'הסתר סיסמה' : 'הצג סיסמה'}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>

            {newPassword && (
              <div className="strength-bar" style={{ '--strength-width': `${(strength.score / 6) * 100}%`, '--strength-color': strength.color }}>
                <div className="strength-fill" />
                <span className="strength-label">{strength.label}</span>
              </div>
            )}

            <div className="input-group">
              <input
                type={showPassword ? 'text' : 'password'}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="אמת סיסמה חדשה"
                className="input"
              />
            </div>

            {confirm && newPassword !== confirm && (
              <p className="error-text">הסיסמאות לא תואמות</p>
            )}
            {(formError || error) && <p className="error-text">{formError || error}</p>}

            <button type="submit" className="btn btn-primary btn-full" disabled={!isValidPassword || restoring}>
              {restoring ? 'משחזר את הכספת...' : 'שחזר כספת'}
            </button>
          </form>
        )}

        <button className="btn btn-ghost btn-full mt-12" onClick={onBack}>
          <ArrowRight size={16} />
          חזרה להתחברות
        </button>
      </div>
    </div>
  );
}
