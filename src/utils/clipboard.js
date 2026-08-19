// Clears the clipboard automatically after a copied secret, so a password
// left on the OS clipboard doesn't linger indefinitely for any other app
// (or clipboard history manager) to read. Only clears if the clipboard still
// holds exactly what we copied, so we never clobber something copied since.

const CLEAR_DELAY_MS = 30000;

let pendingClear = null;

export async function copyToClipboard(text, clearDelayMs = CLEAR_DELAY_MS) {
  await navigator.clipboard.writeText(text);

  if (pendingClear) clearTimeout(pendingClear);
  pendingClear = setTimeout(async () => {
    try {
      const current = await navigator.clipboard.readText();
      if (current === text) {
        await navigator.clipboard.writeText('');
      }
    } catch {
      // Clipboard read can be denied/unavailable in some environments; safe to ignore.
    }
  }, clearDelayMs);
}
