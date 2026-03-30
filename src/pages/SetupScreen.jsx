import React, { useState } from 'react';
import { useVault } from '../context/VaultContext';
import { Shield, Eye, EyeOff, Copy, Check } from 'lucide-react';
import { getPasswordStrength } from '../utils/passwordGenerator';

export default function SetupScreen() {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [generatedKey, setGeneratedKey] = useState(null);
  const [copied, setCopied] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const { setup, unlock } = useVault();

  const strength = getPasswordStrength(password);
  const isValid = password.length >= 8 && password === confirm;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isValid) {
      const recKey = await setup(password);
      setGeneratedKey(recKey);
    }
  };

  const handleCopy = async () => {
    await navigator.clipboard.writeText(generatedKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleContinue = async () => {
    await unlock(password);
  };

  if (generatedKey) {
    return (
      <div className="auth-screen">
        <div className="auth-card auth-card-wide">
          <div className="auth-icon">
            <Shield size={56} />
          </div>
          <h1>שמור את מפתח השחזור</h1>
          <p className="auth-subtitle">
            זהו מפתח השחזור היחיד שלך. אם תשכח את הסיסמה הראשית, תוכל להשתמש בו כדי לשחזר את הכספת.
            <br />
            <strong className="text-danger">שמור אותו במקום בטוח — לא תוכל לראות אותו שוב!</strong>
          </p>

          <div className="recovery-key-box">
            <code className="recovery-key-text" dir="ltr">{generatedKey}</code>
            <button className="btn btn-ghost" onClick={handleCopy}>
              {copied ? <Check size={18} /> : <Copy size={18} />}
              {copied ? 'הועתק!' : 'העתק'}
            </button>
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

          <button
            className="btn btn-primary btn-full"
            disabled={!confirmed}
            onClick={handleContinue}
          >
            המשך לכספת
          </button>
        </div>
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
              placeholder="סיסמה ראשית (לפחות 8 תווים)"
              autoFocus
              className="input"
            />
            <button
              type="button"
              className="input-icon-btn"
              onClick={() => setShowPassword(!showPassword)}
            >
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>

          {password && (
            <div className="strength-bar" style={{ '--strength-width': `${(strength.score / 6) * 100}%`, '--strength-color': strength.color }}>
              <div className="strength-fill" />
              <span className="strength-label">
                {strength.label}
              </span>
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

          <button type="submit" className="btn btn-primary btn-full" disabled={!isValid}>
            צור כספת
          </button>
        </form>
      </div>
    </div>
  );
}
