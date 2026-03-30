import React from 'react';
import { Minus, Square, X, Shield } from 'lucide-react';

export default function TitleBar() {
  const minimize = () => window.electronAPI?.minimize();
  const maximize = () => window.electronAPI?.maximize();
  const close = () => window.electronAPI?.close();

  return (
    <div className="titlebar">
      <div className="titlebar-drag">
        <Shield size={18} />
        <span className="titlebar-title">MyPassword</span>
      </div>
      <div className="titlebar-controls">
        <button onClick={minimize} className="titlebar-btn">
          <Minus size={14} />
        </button>
        <button onClick={maximize} className="titlebar-btn">
          <Square size={12} />
        </button>
        <button onClick={close} className="titlebar-btn titlebar-btn-close">
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
