// Copying a secret to the OS clipboard.
//
// This goes through the main process rather than `navigator.clipboard`, and that
// is not a style preference. The app denies every permission request (see the
// handler in electron/main.cjs), and `clipboard-sanitized-write` is one of them,
// so in the packaged app the web API fails with:
//
//   NotAllowedError: Failed to execute 'writeText' on 'Clipboard':
//   Write permission denied.
//
// Every copy button in the app was hitting that and reporting success anyway.
// Electron's own clipboard module needs neither a permission nor a secure
// context, and — unlike the web API, where `clipboard-read` is also denied — it
// can read the clipboard back, which is what makes the auto-clear below able to
// check it is not wiping something the user copied since.
//
// The boolean return is part of the fix: a caller must never show "copied"
// unless the value is actually on the clipboard.

const CLEAR_DELAY_MS = 30000;

let pendingClear = null;

// Used when the UI runs outside Electron (browser dev, jsdom tests), where the
// permission handler is not in the picture and the web API is all there is.
async function copyInPage(text, clearDelayMs) {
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

// Resolves to true only if the value reached the clipboard.
export async function copyToClipboard(text, clearDelayMs = CLEAR_DELAY_MS) {
  if (typeof text !== 'string' || text === '') return false;

  // `globalThis.window` rather than `window`: the unit tests for this file run
  // in the plain node environment, where the bare identifier throws.
  const viaMain = globalThis.window?.electronAPI?.copySecret;
  if (viaMain) {
    try {
      const result = await viaMain(text, clearDelayMs);
      return Boolean(result && result.ok);
    } catch {
      return false;
    }
  }

  try {
    await copyInPage(text, clearDelayMs);
    return true;
  } catch {
    return false;
  }
}
