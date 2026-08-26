import React, { useState, useCallback, useEffect } from 'react';
import { generatePassword, getPasswordStrength, MIN_LENGTH, MAX_LENGTH } from '../utils/passwordGenerator';
import { copyToClipboard as copyWithAutoClear } from '../utils/clipboard';
import { useToast } from '../context/ToastContext';
import { Copy, RefreshCw } from 'lucide-react';

export default function PasswordGenerator() {
  const showToast = useToast();
  const [password, setPassword] = useState('');
  const [copied, setCopied] = useState(null);
  const [options, setOptions] = useState({
    length: 16,
    uppercase: true,
    lowercase: true,
    numbers: true,
    symbols: true,
  });

  const generate = useCallback(() => {
    setPassword(generatePassword(options));
    setCopied(null);
  }, [options]);

  // Open with a usable password already on screen rather than a placeholder.
  useEffect(() => {
    setPassword(generatePassword({ length: 16 }));
  }, []);

  const copyToClipboard = async () => {
    if (!password) return;
    // Announcing the copy without checking is what hid a clipboard that was
    // refusing every write.
    const ok = await copyWithAutoClear(password);
    setCopied(ok ? 'ok' : 'failed');
    showToast(ok ? 'הסיסמה הועתקה בהצלחה' : 'העתקת הסיסמה נכשלה', ok ? 'success' : 'error');
    setTimeout(() => setCopied(null), 2000);
  };

  const strength = getPasswordStrength(password);

  return (
    <div className="generator-page page-enter">
      <h1>מחולל סיסמאות</h1>

      <div className="generator-card">
        <div className="generator-output">
          <span className="generated-password" dir="ltr">
            {password || 'לחץ על "חולל" ליצירת סיסמה'}
          </span>
          <div className="generator-output-actions">
            <button onClick={copyToClipboard} disabled={!password} title="העתק">
              <Copy size={18} />
              {copied === 'ok' && <span className="copied-badge">הועתק!</span>}
              {copied === 'failed' && <span className="copied-badge copied-badge-failed">נכשל</span>}
            </button>
          </div>
        </div>

        {password && (
          <div className="strength-bar large" style={{ '--strength-width': `${(strength.score / 6) * 100}%`, '--strength-color': strength.color }}>
            <div className="strength-fill" />
            <span className="strength-label">
              {strength.label} · {strength.bits} ביט
            </span>
          </div>
        )}

        <div className="generator-options">
          <div className="option-row">
            <label>אורך: {options.length}</label>
            <input
              type="range"
              min={MIN_LENGTH}
              max={MAX_LENGTH}
              value={options.length}
              onChange={(e) => setOptions((prev) => ({ ...prev, length: +e.target.value }))}
              className="range-input"
            />
          </div>

          <div className="option-row">
            <label>אותיות גדולות (A-Z)</label>
            <input
              type="checkbox"
              checked={options.uppercase}
              onChange={(e) => setOptions((prev) => ({ ...prev, uppercase: e.target.checked }))}
              className="checkbox"
            />
          </div>

          <div className="option-row">
            <label>אותיות קטנות (a-z)</label>
            <input
              type="checkbox"
              checked={options.lowercase}
              onChange={(e) => setOptions((prev) => ({ ...prev, lowercase: e.target.checked }))}
              className="checkbox"
            />
          </div>

          <div className="option-row">
            <label>מספרים (0-9)</label>
            <input
              type="checkbox"
              checked={options.numbers}
              onChange={(e) => setOptions((prev) => ({ ...prev, numbers: e.target.checked }))}
              className="checkbox"
            />
          </div>

          <div className="option-row">
            <label>סימנים מיוחדים (!@#$...)</label>
            <input
              type="checkbox"
              checked={options.symbols}
              onChange={(e) => setOptions((prev) => ({ ...prev, symbols: e.target.checked }))}
              className="checkbox"
            />
          </div>
        </div>

        <button className="btn btn-primary btn-full" onClick={generate}>
          <RefreshCw size={18} />
          חולל סיסמה
        </button>
      </div>
    </div>
  );
}
