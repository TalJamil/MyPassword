// Reads a 2FA setup QR code through the main process and checks that the result
// is a key this app can actually generate codes from.

import { parseTotp, TOTP_ERRORS } from './totp';

const QR_ERRORS = {
  'no-qr': 'לא נמצא קוד QR. ודא שהקוד מוצג במלואו ונסה שוב, או הדבק את המפתח ידנית.',
  'not-2fa': 'נמצא קוד QR, אבל הוא לא קוד להפעלת 2FA.',
  'capture-failed': 'צילום המסך נכשל. נסה לסרוק מתמונה או להדביק את המפתח ידנית.',
  'read-failed': 'קריאת התמונה נכשלה. נסה קובץ PNG או JPG.',
};

// `source` is 'screen' or 'image'.
// Resolves to { value } | { error: <message to show> } | { canceled: true }.
export async function scanTotpQr(source) {
  let result;
  try {
    result = await window.electronAPI?.scanQr?.(source);
  } catch {
    result = null;
  }
  if (result?.canceled) return { canceled: true };
  if (!result?.text) {
    return { error: QR_ERRORS[result?.error] ?? QR_ERRORS[source === 'image' ? 'read-failed' : 'capture-failed'] };
  }
  const { error } = parseTotp(result.text);
  return error ? { error: TOTP_ERRORS[error] } : { value: result.text };
}
