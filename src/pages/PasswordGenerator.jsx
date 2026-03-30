import React, { useState, useCallback } from 'react';
import { generatePassword, getPasswordStrength } from '../utils/passwordGenerator';
import { Copy, RefreshCw } from 'lucide-react';

export default function PasswordGenerator() {
  const [password, setPassword] = useState('');
  const [copied, setCopied] = useState(false);
  const [options, setOptions] = useState({
    length: 16,
    uppercase: true,
    lowercase: true,
    numbers: true,
    symbols: true,
  });

  const generate = useCallback(() => {
    setPassword(generatePassword(options));
    setCopied(false);
  }, [options]);

  const copyToClipboard = async () => {
    if (!password) return;
    await navigator.clipboard.writeText(password);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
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
              {copied && <span className="copied-badge">הועתק!</span>}
            </button>
          </div>
        </div>

        {password && (
          <div className="strength-bar large" style={{ '--strength-width': `${(strength.score / 6) * 100}%`, '--strength-color': strength.color }}>
            <div className="strength-fill" />
            <span className="strength-label">
              {strength.label}
            </span>
          </div>
        )}

        <div className="generator-options">
          <div className="option-row">
            <label>אורך: {options.length}</label>
            <input
              type="range"
              min="8"
              max="64"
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
