import React, { useState } from 'react';
import { useVault } from '../context/VaultContext';
import { Shield, Eye, EyeOff, ArrowRight, Copy, Check } from 'lucide-react';
import { getPasswordStrength } from '../utils/passwordGenerator';

export default function RecoveryScreen({ onBack }) {
  const [step, setStep] = useState(1);
  const [recoveryInput, setRecoveryInput] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [newRecoveryKey, setNewRecoveryKey] = useState(null);
  const [copied, setCopied] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [shaking, setShaking] = useState(false);
  const { recoverVault, unlock, error } = useVault();

  const strength = getPasswordStrength(newPassword);
  const isValidPassword = newPassword.length >= 8 && newPassword === confirm;

  const handleRecover = async (e) => {
    e.preventDefault();
    if (!isValidPassword) return;
    try {
      const newKey = await recoverVault(recoveryInput.trim(), newPassword);
      setNewRecoveryKey(newKey);
      setStep(3);
    } catch {
      setShaking(true);
      setTimeout(() => setShaking(false), 500);
    }
  };

  const handleCopy = async () => {
    await navigator.clipboard.writeText(newRecoveryKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleContinue = async () => {
    await unlock(newPassword);
  };

  // Step 3: Show new recovery key
  if (newRecoveryKey) {
    return (
      <div className="auth-screen">
        <div className="auth-card auth-card-wide">
          <div className="auth-icon">
            <Shield size={56} />
          </div>
          <h1>הכספת שוחזרה!</h1>
          <p className="auth-subtitle">
            הסיסמה הראשית שונתה בהצלחה. מפתח שחזור חדש נוצר.
            <br />
            <strong className="text-danger">שמור אותו במקום בטוח!</strong>
          </p>

          <div className="recovery-key-box">
            <code className="recovery-key-text" dir="ltr">{newRecoveryKey}</code>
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
            <span>שמרתי את מפתח השחזור החדש במקום בטוח</span>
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
      <div className={`auth-card auth-card-medium ${shaking ? 'shake' : ''}`}>
        <div className="auth-icon">
          <Shield size={56} />
        </div>
        <h1>שחזור כספת</h1>

        {step === 1 && (
          <>
            <p className="auth-subtitle">הזן את מפתח השחזור שקיבלת בהרשמה</p>
            <div className="input-group">
              <input
                type="text"
                value={recoveryInput}
                onChange={(e) => setRecoveryInput(e.target.value.toUpperCase())}
                placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                autoFocus
                className="input recovery-key-input"
              />
            </div>
            {error && <p className="error-text">{error}</p>}
            <button
              className="btn btn-primary btn-full"
              disabled={recoveryInput.replace(/-/g, '').length < 24}
              onClick={() => setStep(2)}
            >
              המשך
            </button>
          </>
        )}

        {step === 2 && (
          <form onSubmit={handleRecover}>
            <p className="auth-subtitle">בחר סיסמה ראשית חדשה</p>
            <div className="input-group">
              <input
                type={showPassword ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="סיסמה ראשית חדשה (לפחות 8 תווים)"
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

            {newPassword && (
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
                placeholder="אמת סיסמה חדשה"
                className="input"
              />
            </div>

            {confirm && newPassword !== confirm && (
              <p className="error-text">הסיסמאות לא תואמות</p>
            )}

            {error && <p className="error-text">{error}</p>}

            <button type="submit" className="btn btn-primary btn-full" disabled={!isValidPassword}>
              שחזר כספת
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
