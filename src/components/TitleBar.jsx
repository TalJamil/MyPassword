import React from 'react';
import { Menu, Minus, Square, X, Shield } from 'lucide-react';
import { useVault } from '../context/VaultContext';

export default function TitleBar({ menuOpen, onToggleMenu }) {
  const { isUnlocked } = useVault();
  const minimize = () => window.electronAPI?.minimize();
  const maximize = () => window.electronAPI?.maximize();
  const close = () => window.electronAPI?.close();

  return (
    <div className="titlebar">
      <div className="titlebar-drag">
        {/* Only visible in a narrow window, where the sidebar is a drawer. */}
        {isUnlocked && (
          <button
            className="titlebar-btn titlebar-menu-btn"
            onClick={onToggleMenu}
            aria-label="תפריט"
            aria-expanded={menuOpen}
            aria-controls="app-sidebar"
          >
            <Menu size={18} />
          </button>
        )}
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
