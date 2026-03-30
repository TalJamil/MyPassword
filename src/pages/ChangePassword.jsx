import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useVault } from '../context/VaultContext';
import { getPasswordStrength } from '../utils/passwordGenerator';
import { ArrowRight, Eye, EyeOff, Shield, Copy, Check } from 'lucide-react';

export default function ChangePassword() {
  const navigate = useNavigate();
  const { changeMasterPassword } = useVault();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [newRecoveryKey, setNewRecoveryKey] = useState(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const strength = getPasswordStrength(newPassword);
  const canSubmit = currentPassword && newPassword.length >= 8 && newPassword === confirmPassword && !saving;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      setError('הסיסמאות אינן תואמות');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const recKey = await changeMasterPassword(currentPassword, newPassword);
      setNewRecoveryKey(recKey);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  };

  const handleCopyKey = () => {
    navigator.clipboard.writeText(newRecoveryKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (newRecoveryKey) {
    return (
      <div className="add-page page-enter">
        <div className="page-header">
          <Shield size={28} className="icon-success" />
          <h1>הסיסמה שונתה בהצלחה!</h1>
        </div>
        <div className="entry-form">
          <p className="change-pw-description">
            מפתח שחזור חדש נוצר. שמור אותו במקום בטוח — הוא הדרך היחידה לשחזר את הכספת אם תשכח את הסיסמה.
          </p>
          <div className="recovery-key-box">
            <span className="recovery-key-text">{newRecoveryKey}</span>
            <button className="btn btn-primary copy-key-btn" onClick={handleCopyKey}>
              {copied ? <Check size={16} /> : <Copy size={16} />}
              {copied ? 'הועתק!' : 'העתק מפתח'}
            </button>
          </div>
          <button className="btn btn-primary btn-full mt-24" onClick={() => navigate('/')}>
            חזרה לכספת
          </button>
        </div>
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
            <button type="button" className="input-icon-btn" onClick={() => setShowCurrent(!showCurrent)}>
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
              placeholder="לפחות 8 תווים"
              className="input"
              required
              minLength={8}
            />
            <button type="button" className="input-icon-btn" onClick={() => setShowNew(!showNew)}>
              {showNew ? <EyeOff size={18} /> : <Eye size={18} />}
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

        <button type="submit" className="btn btn-primary btn-full" disabled={!canSubmit}>
          <Shield size={18} />
          {saving ? 'משנה סיסמה...' : 'שנה סיסמה ראשית'}
        </button>
      </form>
    </div>
  );
}
