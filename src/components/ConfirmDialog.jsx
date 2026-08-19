import React, { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';

export default function ConfirmDialog({ open, title, message, confirmText, cancelText, onConfirm, onCancel, danger }) {
  // Escape closes the dialog. Every use of this component so far guards a
  // destructive action, so dismissing has to be as easy as confirming.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onCancel?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div className="confirm-overlay" onClick={onCancel}>
      <div className="confirm-dialog" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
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
