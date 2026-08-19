import React, { useState } from 'react';
import { useVault } from '../context/VaultContext';
import { Shield, Eye, EyeOff } from 'lucide-react';
import { getPasswordStrength, MIN_LENGTH } from '../utils/passwordGenerator';
import RecoveryKeyCard from '../components/RecoveryKeyCard';

export default function SetupScreen() {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [generatedKey, setGeneratedKey] = useState(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const { setup, commitPendingVault, enterVault } = useVault();

  const strength = getPasswordStrength(password);
  const isValid = password.length >= MIN_LENGTH && password === confirm;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isValid || creating) return;
    setCreating(true);
    setError('');
    try {
      // Deriving the wrapping keys takes ~1s by design, so the button has to
      // show that something is happening rather than appear to do nothing.
      const key = await setup(password);
      // The vault is written to disk before its recovery key is ever shown, so
      // the key on the next screen is always the key the file on disk actually
      // carries — even if the app dies before the user finishes saving the PDF.
      await commitPendingVault();
      setGeneratedKey(key);
    } catch (err) {
      setError(err.message || 'יצירת הכספת נכשלה');
    } finally {
      setCreating(false);
    }
  };

  if (generatedKey) {
    return (
      <div className="auth-screen">
        <RecoveryKeyCard
          recoveryKey={generatedKey}
          title="שמור את מפתח השחזור"
          description="זהו המפתח היחיד שיאפשר לפתוח את הכספת אם תשכח את הסיסמה הראשית. שמור אותו כקובץ PDF — באותו קובץ תוכל לשחזר את הכספת בלחיצה אחת, בלי להקליד כלום."
          onDone={enterVault}
        />
      </div>
    );
  }

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <div className="auth-icon">
          <Shield size={56} />
        </div>
        <h1>ברוך הבא ל-MyPassword</h1>
        <p className="auth-subtitle">צור סיסמה ראשית לכספת שלך</p>

        <form onSubmit={handleSubmit}>
          <div className="input-group">
            <input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={`סיסמה ראשית (לפחות ${MIN_LENGTH} תווים)`}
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

          {password && (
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
              placeholder="אמת סיסמה ראשית"
              className="input"
            />
          </div>

          {confirm && password !== confirm && (
            <p className="error-text">הסיסמאות לא תואמות</p>
          )}
          {error && <p className="error-text">{error}</p>}

          <button type="submit" className="btn btn-primary btn-full" disabled={!isValid || creating}>
            {creating ? 'מצפין את הכספת...' : 'צור כספת'}
          </button>
        </form>

        <p className="auth-hint">
          הסיסמה הראשית לא נשמרת בשום מקום ולא ניתנת לאיפוס. בשלב הבא תקבל קובץ PDF עם מפתח שחזור.
        </p>

        <p className="auth-hint">
          מעביר כספת ממחשב אחר? צור כאן כספת חדשה, ואז ייבא את קובץ הגיבוי מתוך "גיבוי ושחזור".
        </p>
      </div>
    </div>
  );
}
