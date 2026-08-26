import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { CheckCircle2, AlertTriangle, X } from 'lucide-react';

const ToastContext = createContext(null);

const DEFAULT_DURATION_MS = 3000;

// A single transient message, at the app root rather than inside any one screen.
//
// It lives here because the thing most worth confirming — "the password is on
// your clipboard" — happens inside a dialog that is itself stacked over the
// list, and a toast rendered inside that dialog would be trapped in its stacking
// context and painted under the delete confirmation. One layer above everything
// avoids the whole class of problem.
export function ToastProvider({ children }) {
  const [toast, setToast] = useState(null);
  const timer = useRef(null);

  const dismiss = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback((message, tone = 'success', duration = DEFAULT_DURATION_MS) => {
    if (timer.current) clearTimeout(timer.current);
    // The counter gives each message a fresh key, so copying twice in a row
    // replays the animation and restarts the countdown instead of leaving the
    // first toast to expire on the second one's schedule.
    setToast((prev) => ({ id: (prev?.id ?? 0) + 1, message, tone }));
    timer.current = setTimeout(() => {
      timer.current = null;
      setToast(null);
    }, duration);
  }, []);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  return (
    <ToastContext.Provider value={showToast}>
      {children}
      {toast && (
        <div className="toast-layer">
          <div
            key={toast.id}
            className={`toast toast-${toast.tone}`}
            role="status"
            aria-live="polite"
          >
            <span className="toast-icon">
              {toast.tone === 'success' ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
            </span>
            <span className="toast-message">{toast.message}</span>
            <button className="toast-close" onClick={dismiss} aria-label="סגור הודעה">
              <X size={14} />
            </button>
          </div>
        </div>
      )}
    </ToastContext.Provider>
  );
}

// Returns showToast(message, tone?, duration?). Falls back to a no-op rather
// than throwing, so a screen rendered outside the provider still works.
export function useToast() {
  return useContext(ToastContext) ?? (() => {});
}
