// Putting a secret on the OS clipboard, and taking it back off again.
//
// This lives in the main process because the renderer cannot do it. The app
// denies every permission request, and `clipboard-sanitized-write` is one of
// them, so `navigator.clipboard.writeText()` in the renderer fails with
// "NotAllowedError: Write permission denied" in the packaged build. Loosening
// the permission handler was the other option and the worse one: the auto-clear
// also needs to *read* the clipboard, and `clipboard-read` is a much more
// dangerous grant than a copy button justifies. Electron's clipboard module
// needs neither permission nor a secure context.
//
// Split out of main.cjs so the Electron test suite can drive it against the real
// system clipboard — the previous silent failure was invisible to every jsdom
// test precisely because nothing ever exercised the real one.

const { clipboard } = require('electron');

const CLIPBOARD_CLEAR_MS = 30000;

let clearTimer = null;
let lastSecret = null;

// Wipes the copied secret, but only while it is still the thing on the
// clipboard — a password left there is readable by every other program on the
// machine and by any clipboard-history tool, and clobbering whatever the user
// copied since would be its own small betrayal.
function clearIfUnchanged() {
  if (lastSecret !== null && clipboard.readText() === lastSecret) {
    clipboard.clear();
  }
  lastSecret = null;
  if (clearTimer) {
    clearTimeout(clearTimer);
    clearTimer = null;
  }
}

// Returns { ok } — verified, not assumed. The renderer shows "copied" off this
// result, and reporting success for a write that never happened is the exact bug
// this module exists to end.
function copySecret(text, clearAfterMs) {
  if (typeof text !== 'string' || text.length === 0) return { ok: false, error: 'empty' };

  clipboard.writeText(text);
  if (clipboard.readText() !== text) return { ok: false, error: 'write-failed' };

  if (clearTimer) clearTimeout(clearTimer);
  lastSecret = text;
  const delay = Number.isFinite(clearAfterMs) && clearAfterMs > 0 ? clearAfterMs : CLIPBOARD_CLEAR_MS;
  clearTimer = setTimeout(clearIfUnchanged, delay);
  return { ok: true };
}

module.exports = { copySecret, clearIfUnchanged, CLIPBOARD_CLEAR_MS };
