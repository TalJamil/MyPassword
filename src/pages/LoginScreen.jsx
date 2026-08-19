import React, { useState } from 'react';
import { useVault } from '../context/VaultContext';
import ImportBackupButton from '../components/ImportBackupButton';
import { Shield, Eye, EyeOff } from 'lucide-react';

export default function LoginScreen({ onRecovery }) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [shaking, setShaking] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const { unlock, error } = useVault();

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (unlocking || !password) return;
    // Deriving the key from the password is intentionally slow (600k PBKDF2
    // iterations), so the button has to report that it is working.
    setUnlocking(true);
    try {
      await unlock(password);
    } catch {
      setShaking(true);
      setTimeout(() => setShaking(false), 500);
    } finally {
      setUnlocking(false);
    }
  };

  return (
    <div className="auth-screen">
      <div className={`auth-card ${shaking ? 'shake' : ''}`}>
        <div className="auth-icon">
          <Shield size={56} />
        </div>
        <h1>MyPassword</h1>
        <p className="auth-subtitle">הזן את הסיסמה הראשית שלך</p>

        <form onSubmit={handleSubmit}>
          <div className="input-group">
            <input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="סיסמה ראשית"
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
          {error && <p className="error-text">{error}</p>}
          <button type="submit" className="btn btn-primary btn-full" disabled={!password || unlocking}>
            {unlocking ? 'מפענח...' : 'פתח כספת'}
          </button>
          <button type="button" className="btn btn-ghost btn-full mt-8" onClick={onRecovery} disabled={unlocking}>
            שכחתי סיסמה
          </button>
        </form>

        <ImportBackupButton
          label="ייבוא כספת ממחשב אחר"
          warnOverwrite
          className="btn btn-ghost btn-full mt-8"
        />
      </div>
    </div>
  );
}
