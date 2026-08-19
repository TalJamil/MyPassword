import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useVault } from '../context/VaultContext';
import { getPasswordStrength, MIN_LENGTH } from '../utils/passwordGenerator';
import RecoveryKeyCard from '../components/RecoveryKeyCard';
import { ArrowRight, Eye, EyeOff, Shield } from 'lucide-react';

export default function ChangePassword() {
  const navigate = useNavigate();
  const { changeMasterPassword } = useVault();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [newRecoveryKey, setNewRecoveryKey] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const strength = getPasswordStrength(newPassword);
  const canSubmit =
    currentPassword && newPassword.length >= MIN_LENGTH && newPassword === confirmPassword && !saving;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSaving(true);
    setError('');
    try {
      setNewRecoveryKey(await changeMasterPassword(currentPassword, newPassword));
    } catch (err) {
      setError(err.message || 'שינוי הסיסמה נכשל');
    } finally {
      setSaving(false);
    }
  };

  // The password is already changed at this point; this step only delivers the
  // new recovery key, so the vault stays open either way.
  if (newRecoveryKey) {
    return (
      <div className="add-page page-enter change-pw-done">
        <RecoveryKeyCard
          recoveryKey={newRecoveryKey}
          title="הסיסמה שונתה בהצלחה!"
          description="נוצר מפתח שחזור חדש, וקובץ ה-PDF הקודם אינו בתוקף יותר. שמור את החדש — זו הדרך היחידה לשחזר את הכספת אם תשכח את הסיסמה."
          doneLabel="חזרה לכספת"
          onDone={() => navigate('/')}
        />
      </div>
    );
  }

  return (
    <div className="add-page page-enter">
      <div className="page-header">
        <button className="btn btn-ghost" onClick={() => navigate('/')}>
          <ArrowRight size={18} />
          חזרה
        </button>
        <h1>שינוי סיסמה ראשית</h1>
      </div>

      <form onSubmit={handleSubmit} className="entry-form">
        <div className="form-group">
          <label>סיסמה נוכחית</label>
          <div className="input-group">
            <input
              type={showCurrent ? 'text' : 'password'}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="הזן את הסיסמה הנוכחית"
              className="input"
              required
            />
            <button
              type="button"
              className="input-icon-btn"
              onClick={() => setShowCurrent(!showCurrent)}
              aria-label={showCurrent ? 'הסתר סיסמה' : 'הצג סיסמה'}
            >
              {showCurrent ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
        </div>

        <div className="form-group">
          <label>סיסמה חדשה</label>
          <div className="input-group">
            <input
              type={showNew ? 'text' : 'password'}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={`לפחות ${MIN_LENGTH} תווים`}
              className="input"
              required
              minLength={MIN_LENGTH}
            />
            <button
              type="button"
              className="input-icon-btn"
              onClick={() => setShowNew(!showNew)}
              aria-label={showNew ? 'הסתר סיסמה' : 'הצג סיסמה'}
            >
              {showNew ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
          {newPassword && (
            <div className="strength-bar" style={{ '--strength-width': `${(strength.score / 6) * 100}%`, '--strength-color': strength.color }}>
              <div className="strength-fill" />
              <span className="strength-label">{strength.label}</span>
            </div>
          )}
        </div>

        <div className="form-group">
          <label>אימות סיסמה חדשה</label>
          <div className="input-group">
            <input
              type={showNew ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="הזן שוב את הסיסמה החדשה"
              className="input"
              required
            />
          </div>
          {confirmPassword && newPassword !== confirmPassword && (
            <span className="error-text error-text-right">הסיסמאות אינן תואמות</span>
          )}
        </div>

        {error && <p className="error-text">{error}</p>}

        <p className="change-pw-description">
          שינוי הסיסמה מנפיק גם מפתח שחזור חדש בקובץ PDF. הקובץ הקודם יפסיק לעבוד.
        </p>

        <button type="submit" className="btn btn-primary btn-full" disabled={!canSubmit}>
          <Shield size={18} />
          {saving ? 'משנה סיסמה...' : 'שנה סיסמה ראשית'}
        </button>
      </form>
    </div>
  );
}
