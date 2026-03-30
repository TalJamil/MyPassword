import React from 'react';
import { AlertTriangle, X } from 'lucide-react';

export default function ConfirmDialog({ open, title, message, confirmText, cancelText, onConfirm, onCancel, danger }) {
  if (!open) return null;

  return (
    <div className="confirm-overlay" onClick={onCancel}>
      <div className="confirm-dialog" onClick={(e) => e.stopPropagation()}>
        <button className="confirm-close" onClick={onCancel}>
          <X size={18} />
        </button>
        <div className={`confirm-icon ${danger ? 'danger' : ''}`}>
          <AlertTriangle size={28} />
        </div>
        <h3 className="confirm-title">{title || 'אישור'}</h3>
        <p className="confirm-message">{message}</p>
        <div className="confirm-actions">
          <button className="btn btn-ghost" onClick={onCancel}>
            {cancelText || 'ביטול'}
          </button>
          <button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm}>
            {confirmText || 'אישור'}
          </button>
        </div>
      </div>
    </div>
  );
}
