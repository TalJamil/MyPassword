import React, { useState } from 'react';
import { useVault } from '../context/VaultContext';
import ConfirmDialog from './ConfirmDialog';
import { FileUp } from 'lucide-react';

const IMPORT_ERRORS = {
  'invalid-file': 'הקובץ שנבחר אינו קובץ גיבוי תקין של MyPassword.',
  'read-failed': 'קריאת הקובץ נכשלה. בדוק שהקובץ קיים ונסה שוב.',
  unavailable: 'ייבוא גיבוי זמין רק באפליקציית המחשב.',
};

// Shared by every screen that can import a backup (setup, login, and the
// in-app backup page) so the pick → confirm → restore flow — and its warning
// copy — stays in one place instead of three.
export default function ImportBackupButton({
  label = 'ייבוא מקובץ גיבוי',
  warnOverwrite = true,
  className = 'btn btn-ghost btn-full',
}) {
  const { pickBackupFile, restoreBackup } = useVault();
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handlePick = async () => {
    setError('');
    const result = await pickBackupFile();
    if (result?.ok) {
      setPending({ content: result.content, fileName: result.fileName });
    } else if (!result?.canceled) {
      setError(IMPORT_ERRORS[result?.error] ?? IMPORT_ERRORS['read-failed']);
    }
  };

  const handleConfirm = async () => {
    setBusy(true);
    try {
      await restoreBackup(pending.content);
      // On success the vault flips to the lock screen and this component
      // unmounts, so there is nothing left to reset here.
    } catch (err) {
      setError(err.message || 'ייבוא הגיבוי נכשל');
      setBusy(false);
      setPending(null);
    }
  };

  return (
    <>
      <button type="button" className={className} onClick={handlePick} disabled={busy}>
        <FileUp size={16} />
        {label}
      </button>
      {error && <p className="error-text">{error}</p>}
      <ConfirmDialog
        open={!!pending}
        title="ייבוא גיבוי"
        message={
          warnOverwrite
            ? `הקובץ "${pending?.fileName}" יחליף את כל הנתונים הנוכחיים בכספת. הפעולה אינה הפיכה. להמשיך?`
            : `לייבא את הקובץ "${pending?.fileName}"?`
        }
        confirmText="ייבא"
        danger={warnOverwrite}
        onConfirm={handleConfirm}
        onCancel={() => setPending(null)}
      />
    </>
  );
}
