// @vitest-environment jsdom
//
// Drives the real screens through the real VaultContext and the real crypto, with
// only the Electron bridge swapped for an in-memory equivalent. These are the
// journeys a user actually takes, and the ones where a regression loses data or
// locks someone out of their own vault.

import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, within, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../../src/App.jsx';
import { installElectronApiMock, uninstallElectronApiMock, recoveryPdf } from './electronApiMock.js';
import { unlockVault, recoverVaultWithKey } from '../../src/utils/crypto.js';

const PASSWORD = 'sup3r-secret-master!';
const NEW_PASSWORD = 'an-entirely-new-one-9';

// PBKDF2 runs 600k iterations by design, and several of these journeys chain
// three or four derivations back to back.
const TIMEOUT = 120_000;
const waitOpts = { timeout: 45_000 };

let harness;
let user;

beforeEach(() => {
  harness = installElectronApiMock();
  user = userEvent.setup();
  window.localStorage.clear();
  // jsdom keeps one location for the whole file, so a test that navigated to
  // /add or /change-password would otherwise hand the next test's HashRouter a
  // stale starting route.
  window.location.hash = '';
});

afterEach(() => {
  // Testing Library only auto-registers cleanup when Vitest globals are enabled;
  // without this every render would stack up in the same document and `screen`
  // queries would match leftovers from earlier tests.
  cleanup();
  uninstallElectronApiMock();
});

// Several form submit buttons share their label with the sidebar item that
// navigates to the same screen ("שנה סיסמה ראשית"). Checking `type === 'submit'`
// is not enough to tell them apart — a <button> with no type attribute reports
// type "submit" too, and the sidebar comes first in DOM order — so match on
// actually being inside the form.
const submitButton = (name) => {
  const buttons = screen.getAllByRole('button', { name });
  return buttons.find((b) => b.closest('form')) ?? buttons[0];
};
const savedPdfKey = () => {
  const entry = [...harness.state.disk.entries()].find(([name]) => name.endsWith('.pdf'));
  return recoveryPdf.extractRecoveryKey(entry[1]);
};

async function createVaultThroughUi({ savePdf = true } = {}) {
  render(<App />);

  await user.type(await screen.findByPlaceholderText(/סיסמה ראשית \(לפחות/), PASSWORD);
  await user.type(screen.getByPlaceholderText('אמת סיסמה ראשית'), PASSWORD);
  await user.click(submitButton('צור כספת'));

  await screen.findByText('שמור את מפתח השחזור', {}, waitOpts);

  if (savePdf) {
    await user.click(screen.getByRole('button', { name: /שמור את מפתח השחזור כקובץ PDF/ }));
    await screen.findByText('הקובץ נשמר', {}, waitOpts);
  }
}

async function finishRecoveryKeyStep() {
  await user.click(screen.getByRole('checkbox'));
  await user.click(screen.getByRole('button', { name: 'המשך לכספת' }));
  await screen.findByRole('heading', { name: 'הסיסמאות שלי' }, waitOpts);
}

async function addEntry(fields) {
  await user.click(screen.getAllByRole('button', { name: /הוסף סיסמה/ })[0]);
  await user.type(await screen.findByPlaceholderText(/לדוגמה: Gmail/), fields.title);

  for (const [fieldLabel, placeholder, value] of fields.extra ?? []) {
    await user.click(screen.getByRole('button', { name: 'הוסף שדה' }));
    await user.click(screen.getByRole('button', { name: fieldLabel }));
    await user.type(screen.getByPlaceholderText(placeholder), value);
  }

  await user.click(submitButton(/הוסף לכספת/));
}

async function lockVault() {
  await user.click(screen.getByRole('button', { name: /נעל כספת/ }));
  await screen.findByText('הזן את הסיסמה הראשית שלך', {}, waitOpts);
}

describe('first-run setup', () => {
  it('writes the vault before showing the key, so the saved PDF always matches the file', async () => {
    await createVaultThroughUi({ savePdf: false });

    // The vault is on disk by the time the key is on screen. The other order
    // let a user save a recovery PDF for a vault that was never written — the
    // file on disk kept its previous recovery wrapper, so the brand-new key in
    // the user's hand opened nothing.
    expect(harness.state.disk.has('vault.json')).toBe(true);

    await user.click(screen.getByRole('button', { name: /שמור את מפתח השחזור כקובץ PDF/ }));
    await screen.findByText('הקובץ נשמר', {}, waitOpts);

    // The key printed into the PDF opens what is already on disk — checked
    // before the user ever reaches the continue button.
    const opened = await recoverVaultWithKey(harness.state.disk.get('vault.json'), savedPdfKey());
    expect(opened.data.entries).toEqual([]);

    await finishRecoveryKeyStep();
  }, TIMEOUT);

  it('will not let the user continue before the key has been delivered', async () => {
    await createVaultThroughUi({ savePdf: false });

    await user.click(screen.getByRole('checkbox'));
    // Ticking the box alone is not enough.
    expect(screen.getByRole('button', { name: 'המשך לכספת' }).disabled).toBe(true);
    expect(screen.getByText('שמור את הקובץ כדי להמשיך.')).toBeTruthy();
  }, TIMEOUT);

  it('offers no clipboard copy of the key', async () => {
    await createVaultThroughUi({ savePdf: false });
    expect(screen.queryByRole('button', { name: /העתק/ })).toBeNull();
  }, TIMEOUT);

  it('falls back to revealing the key when PDF export fails, so nobody is locked out', async () => {
    harness.state.savePdfResult = { ok: false, error: 'write-failed' };
    await createVaultThroughUi({ savePdf: false });

    await user.click(screen.getByRole('button', { name: /שמור את מפתח השחזור כקובץ PDF/ }));
    await screen.findByText(/כתיבת הקובץ נכשלה/, {}, waitOpts);

    await user.click(screen.getByRole('button', { name: /הצג את המפתח לגיבוי ידני/ }));
    await finishRecoveryKeyStep();
  }, TIMEOUT);

  it('writes a vault that both the password and the PDF key open', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();

    const stored = harness.state.disk.get('vault.json');
    const byPassword = await unlockVault(stored, PASSWORD);
    expect(byPassword.data.entries).toEqual([]);
    expect(byPassword.data.customCategories.length).toBeGreaterThan(0);

    const byKey = await recoverVaultWithKey(stored, savedPdfKey());
    expect(byKey.data.entries).toEqual([]);
  }, TIMEOUT);

  it('rejects a too-short or mismatched password before doing any work', async () => {
    render(<App />);
    const password = await screen.findByPlaceholderText(/סיסמה ראשית \(לפחות/);
    const confirm = screen.getByPlaceholderText('אמת סיסמה ראשית');

    await user.type(password, 'short');
    await user.type(confirm, 'short');
    expect(submitButton('צור כספת').disabled).toBe(true);

    await user.clear(password);
    await user.clear(confirm);
    await user.type(password, PASSWORD);
    await user.type(confirm, 'something else');
    expect(screen.getByText('הסיסמאות לא תואמות')).toBeTruthy();
    expect(submitButton('צור כספת').disabled).toBe(true);
    expect(harness.state.writes).toBe(0);
  }, TIMEOUT);
});

describe('entry management', () => {
  it('persists a new entry to disk before showing it', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();

    await addEntry({ title: 'Gmail', extra: [['סיסמה', 'הזן או חולל סיסמה', 'my-entry-password']] });
    await screen.findByRole('heading', { name: 'Gmail' }, waitOpts);

    const opened = await unlockVault(harness.state.disk.get('vault.json'), PASSWORD);
    expect(opened.data.entries).toHaveLength(1);
    expect(opened.data.entries[0].title).toBe('Gmail');
    expect(opened.data.entries[0].password).toBe('my-entry-password');
  }, TIMEOUT);

  it('does not display an entry that failed to save', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();

    harness.state.failWrites = true;
    await addEntry({ title: 'Never Saved' });

    // The old code set React state first and awaited the write afterwards, so a
    // failed write left the entry on screen as though it had been stored.
    await screen.findByText(/שמירת הכספת נכשלה/, {}, waitOpts);
    expect(screen.queryByRole('heading', { name: 'Never Saved' })).toBeNull();

    harness.state.failWrites = false;
    const opened = await unlockVault(harness.state.disk.get('vault.json'), PASSWORD);
    expect(opened.data.entries).toHaveLength(0);
  }, TIMEOUT);

  it('offers no duplicate category options in the entry form', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();

    await user.click(screen.getAllByRole('button', { name: /הוסף סיסמה/ })[0]);
    await user.click(await screen.findByRole('button', { name: 'הוסף שדה' }));
    await user.click(screen.getByRole('button', { name: 'קטגוריה' }));

    const options = within(screen.getByRole('combobox')).getAllByRole('option');
    // The default categories are seeded into the vault at setup and used to be
    // rendered a second time from a hardcoded list, duplicating every option and
    // producing duplicate React keys.
    const labels = options.map((o) => o.textContent);
    const values = options.map((o) => o.value);
    expect(new Set(labels).size).toBe(labels.length);
    expect(new Set(values).size).toBe(values.length);
  }, TIMEOUT);

  it('does not offer a link for a URL that is unsafe to open', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();

    await addEntry({
      title: 'Sketchy',
      extra: [[/כתובת אתר/, 'https://example.com', 'javascript:alert(1)']],
    });
    await screen.findByRole('heading', { name: 'Sketchy' }, waitOpts);
    expect(screen.queryByRole('link', { name: /פתח אתר/ })).toBeNull();
  }, TIMEOUT);

  it('does offer a link for an ordinary URL', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();

    await addEntry({ title: 'Normal', extra: [[/כתובת אתר/, 'https://example.com', 'example.com/login']] });
    await screen.findByRole('heading', { name: 'Normal' }, waitOpts);
    const link = screen.getByRole('link', { name: /פתח אתר/ });
    expect(link.getAttribute('href')).toBe('https://example.com/login');
    // Opening it must not be able to reach back into the app window.
    expect(link.getAttribute('rel')).toContain('noopener');
  }, TIMEOUT);
});

describe('lock and unlock', () => {
  it('clears the vault from view on lock and reopens it with the password', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();
    await lockVault();

    // Locking must show the login screen, never the setup screen — that used to
    // be reachable, and re-entering a password there overwrote the real vault
    // with an empty one.
    expect(screen.queryByText('ברוך הבא ל-MyPassword')).toBeNull();

    await user.type(screen.getByPlaceholderText('סיסמה ראשית'), PASSWORD);
    await user.click(submitButton('פתח כספת'));
    await screen.findByRole('heading', { name: 'הסיסמאות שלי' }, waitOpts);
  }, TIMEOUT);

  it('reports a wrong password without unlocking', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();
    await lockVault();

    await user.type(screen.getByPlaceholderText('סיסמה ראשית'), 'wrong password');
    await user.click(submitButton('פתח כספת'));

    await screen.findByText('סיסמה ראשית שגויה', {}, waitOpts);
    expect(screen.queryByRole('heading', { name: 'הסיסמאות שלי' })).toBeNull();
  }, TIMEOUT);
});

describe('recovery from the PDF', () => {
  it('recovers the vault from the saved PDF with no typing at all', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();
    await lockVault();

    await user.click(screen.getByRole('button', { name: 'שכחתי סיסמה' }));
    await user.click(await screen.findByRole('button', { name: /בחר את קובץ ה-PDF/ }));
    await screen.findByText('המפתח נקרא מהקובץ', {}, waitOpts);

    await user.type(screen.getByPlaceholderText(/סיסמה ראשית חדשה/), NEW_PASSWORD);
    await user.type(screen.getByPlaceholderText('אמת סיסמה חדשה'), NEW_PASSWORD);
    await user.click(submitButton('שחזר כספת'));

    await screen.findByText('הכספת שוחזרה!', {}, waitOpts);
    await user.click(screen.getByRole('button', { name: /שמור את מפתח השחזור כקובץ PDF/ }));
    await screen.findByText('הקובץ נשמר', {}, waitOpts);
    await finishRecoveryKeyStep();

    // Recovery re-keys the vault: the new password works, the old one no longer
    // does, and the recovery key has been rotated too.
    const stored = harness.state.disk.get('vault.json');
    await expect(unlockVault(stored, NEW_PASSWORD)).resolves.toBeTruthy();
    await expect(unlockVault(stored, PASSWORD)).rejects.toThrow();
  }, TIMEOUT);

  // This is the regression that sent a user round in circles: they recovered
  // the vault, saved the freshly issued PDF, and the key inside it did not open
  // their vault. The new key only ever existed in memory — the re-keyed vault
  // was not written until the final button, so the file on disk still carried
  // the *previous* recovery wrapper.
  it('re-keys the vault on disk before issuing the new PDF, not after', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();
    const originalKey = savedPdfKey();
    await lockVault();

    await user.click(screen.getByRole('button', { name: 'שכחתי סיסמה' }));
    await user.click(await screen.findByRole('button', { name: /בחר את קובץ ה-PDF/ }));
    await screen.findByText('המפתח נקרא מהקובץ', {}, waitOpts);
    await user.type(screen.getByPlaceholderText(/סיסמה ראשית חדשה/), NEW_PASSWORD);
    await user.type(screen.getByPlaceholderText('אמת סיסמה חדשה'), NEW_PASSWORD);
    await user.click(submitButton('שחזר כספת'));
    await screen.findByText('הכספת שוחזרה!', {}, waitOpts);

    // Stop here — exactly where the user who hit this bug stopped — and save
    // the new PDF without ever pressing "continue".
    await user.click(screen.getByRole('button', { name: /שמור את מפתח השחזור כקובץ PDF/ }));
    await screen.findByText('הקובץ נשמר', {}, waitOpts);

    const stored = harness.state.disk.get('vault.json');
    const newKey = savedPdfKey();
    expect(newKey).not.toBe(originalKey);

    // The key in the user's hand opens the vault on disk, and the old one does
    // not — even though the flow was abandoned before the last screen.
    await expect(recoverVaultWithKey(stored, newKey)).resolves.toBeTruthy();
    await expect(recoverVaultWithKey(stored, originalKey)).rejects.toThrow();
    await expect(unlockVault(stored, NEW_PASSWORD)).resolves.toBeTruthy();
  }, TIMEOUT);

  it('explains a PDF with no embedded key and offers manual entry', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();
    await lockVault();

    harness.state.loadPdfResult = { ok: false, error: 'no-key-in-pdf' };
    await user.click(screen.getByRole('button', { name: 'שכחתי סיסמה' }));
    await user.click(await screen.findByRole('button', { name: /בחר את קובץ ה-PDF/ }));

    await screen.findByText(/לא נמצא מפתח שחזור בקובץ/, {}, waitOpts);
    expect(screen.getByRole('button', { name: /אקליד את המפתח/ })).toBeTruthy();
  }, TIMEOUT);

  it('accepts a hand-typed key from a printed copy', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();
    const printedKey = savedPdfKey();
    await lockVault();

    await user.click(screen.getByRole('button', { name: 'שכחתי סיסמה' }));
    await user.click(await screen.findByRole('button', { name: /אקליד את המפתח/ }));
    await user.type(screen.getByPlaceholderText('XXXX-XXXX-XXXX-XXXX-XXXX-XXXX'), printedKey);
    await screen.findByText('המפתח הוזן', {}, waitOpts);

    await user.type(screen.getByPlaceholderText(/סיסמה ראשית חדשה/), NEW_PASSWORD);
    await user.type(screen.getByPlaceholderText('אמת סיסמה חדשה'), NEW_PASSWORD);
    await user.click(submitButton('שחזר כספת'));
    await screen.findByText('הכספת שוחזרה!', {}, waitOpts);
  }, TIMEOUT);

  it('refuses a wrong recovery key', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();
    await lockVault();

    await user.click(screen.getByRole('button', { name: 'שכחתי סיסמה' }));
    await user.click(await screen.findByRole('button', { name: /אקליד את המפתח/ }));
    await user.type(screen.getByPlaceholderText('XXXX-XXXX-XXXX-XXXX-XXXX-XXXX'), 'ABCDEFGHJKLMNPQRSTUVWXYZ'.slice(0, 24));

    await user.type(screen.getByPlaceholderText(/סיסמה ראשית חדשה/), NEW_PASSWORD);
    await user.type(screen.getByPlaceholderText('אמת סיסמה חדשה'), NEW_PASSWORD);
    await user.click(submitButton('שחזר כספת'));

    await screen.findByText('מפתח שחזור שגוי', {}, waitOpts);
  }, TIMEOUT);
});

describe('changing the master password', () => {
  it('re-keys the vault, issues a new PDF key, and drops the stale backup', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();

    // Make an edit first, so a .bak exists to be purged.
    await addEntry({ title: 'Bank' });
    await screen.findByRole('heading', { name: 'Bank' }, waitOpts);
    expect(harness.state.disk.has('vault.json.bak')).toBe(true);

    await user.click(screen.getByRole('button', { name: /שנה סיסמה ראשית/ }));
    await user.type(await screen.findByPlaceholderText('הזן את הסיסמה הנוכחית'), PASSWORD);
    await user.type(screen.getByPlaceholderText(/לפחות 8 תווים/), NEW_PASSWORD);
    await user.type(screen.getByPlaceholderText('הזן שוב את הסיסמה החדשה'), NEW_PASSWORD);
    await user.click(submitButton(/שנה סיסמה ראשית/));

    await screen.findByText('הסיסמה שונתה בהצלחה!', {}, waitOpts);

    const stored = harness.state.disk.get('vault.json');
    const opened = await unlockVault(stored, NEW_PASSWORD);
    expect(opened.data.entries.map((e) => e.title)).toEqual(['Bank']);
    await expect(unlockVault(stored, PASSWORD)).rejects.toThrow();

    // The .bak was still wrapped under the *old* password. Leaving it behind
    // would mean rotating the password never actually retired it on disk.
    expect(harness.state.disk.has('vault.json.bak')).toBe(false);
  }, TIMEOUT);

  it('rejects a wrong current password and leaves the vault untouched', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();
    const before = harness.state.disk.get('vault.json');

    await user.click(screen.getByRole('button', { name: /שנה סיסמה ראשית/ }));
    await user.type(await screen.findByPlaceholderText('הזן את הסיסמה הנוכחית'), 'not the password');
    await user.type(screen.getByPlaceholderText(/לפחות 8 תווים/), NEW_PASSWORD);
    await user.type(screen.getByPlaceholderText('הזן שוב את הסיסמה החדשה'), NEW_PASSWORD);
    await user.click(submitButton(/שנה סיסמה ראשית/));

    await screen.findByText('סיסמה נוכחית שגויה', {}, waitOpts);
    expect(harness.state.disk.get('vault.json')).toBe(before);
  }, TIMEOUT);
});

describe('several fields of the same kind', () => {
  it('keeps every password and every address, and mirrors the first of each', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();

    await user.click(screen.getAllByRole('button', { name: /הוסף סיסמה/ })[0]);
    await user.type(await screen.findByPlaceholderText(/לדוגמה: Gmail/), 'Router');

    await user.click(screen.getByRole('button', { name: 'הוסף שדה' }));
    await user.click(screen.getByRole('button', { name: 'סיסמה' }));
    await user.type(screen.getAllByPlaceholderText('הזן או חולל סיסמה')[0], 'admin-pass');

    // The + on the row itself is what makes a second password reachable at all.
    // The picker used to remove each field from its own menu the moment it was
    // used, so one entry could never hold two of anything.
    await user.click(screen.getAllByRole('button', { name: 'הוסף עוד סיסמה' })[0]);
    await user.type(screen.getAllByPlaceholderText('הזן או חולל סיסמה')[1], 'wifi-pass');

    await user.click(screen.getByRole('button', { name: 'הוסף שדה' }));
    await user.click(screen.getByRole('button', { name: 'שם משתמש / אימייל' }));
    await user.type(screen.getAllByPlaceholderText('user@example.com')[0], 'me@work.com');
    await user.click(screen.getAllByRole('button', { name: 'הוסף עוד שם משתמש / אימייל' })[0]);
    await user.type(screen.getAllByPlaceholderText('user@example.com')[1], 'me@home.com');

    await user.click(submitButton(/הוסף לכספת/));
    await screen.findByRole('heading', { name: 'Router' }, waitOpts);

    const opened = await unlockVault(harness.state.disk.get('vault.json'), PASSWORD);
    const stored = opened.data.entries[0];
    expect(stored.fields.filter((f) => f.kind === 'password').map((f) => f.value))
      .toEqual(['admin-pass', 'wifi-pass']);
    expect(stored.fields.filter((f) => f.kind === 'username').map((f) => f.value))
      .toEqual(['me@work.com', 'me@home.com']);

    // The single-value keys the security dashboard, the search box and the
    // import de-duplicator read still carry the first field of their kind.
    expect(stored.password).toBe('admin-pass');
    expect(stored.username).toBe('me@work.com');
  }, TIMEOUT);

  it('reopens an entry for editing with all its fields intact and none doubled', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();

    await addEntry({
      title: 'Legacy',
      extra: [
        ['סיסמה', 'הזן או חולל סיסמה', 'old-pass'],
        ['שם משתמש / אימייל', 'user@example.com', 'old@example.com'],
      ],
    });
    await screen.findByRole('heading', { name: 'Legacy' }, waitOpts);

    // A saved entry carries both the field list and the legacy mirrors. Reading
    // the two together would show every value twice in the form.
    await user.click(screen.getByRole('button', { name: 'ערוך' }));
    expect(await screen.findByDisplayValue('old-pass')).toBeTruthy();
    expect(screen.getAllByPlaceholderText('הזן או חולל סיסמה')).toHaveLength(1);
    expect(screen.getAllByPlaceholderText('user@example.com')).toHaveLength(1);
  }, TIMEOUT);
});

describe('the floating entry view', () => {
  it('opens on a card click instead of the edit form, and copies a value in one click', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();
    await addEntry({ title: 'Gmail', extra: [['סיסמה', 'הזן או חולל סיסמה', 'my-entry-password']] });
    await screen.findByRole('heading', { name: 'Gmail' }, waitOpts);

    await user.click(screen.getByRole('heading', { name: 'Gmail' }));
    const dialog = await screen.findByRole('dialog');

    // Clicking a card used to land straight in the edit form, with every stored
    // value sitting in a text input one keystroke away from being changed.
    expect(screen.queryByRole('button', { name: /שמור שינויים/ })).toBeNull();

    await user.click(within(dialog).getAllByTitle('לחץ להעתקה')[0]);
    // Asserted against what the main process was handed, not against
    // user-event's clipboard stub — the renderer's own navigator.clipboard is
    // refused by the permission handler in the packaged app, so a test that
    // watched the stub would pass with copying completely broken.
    expect(harness.state.clipboard).toBe('my-entry-password');
    await within(dialog).findByText('הועתק!');
  }, TIMEOUT);

  it('says so instead of claiming success when the copy is refused', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();
    await addEntry({ title: 'Gmail', extra: [['סיסמה', 'הזן או חולל סיסמה', 'my-entry-password']] });
    await screen.findByRole('heading', { name: 'Gmail' }, waitOpts);

    // Exactly what the packaged app did on every copy for its whole life: the
    // write is denied, and the UI reported "הועתק!" regardless.
    harness.state.copyFails = true;

    await user.click(screen.getByRole('heading', { name: 'Gmail' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getAllByTitle('לחץ להעתקה')[0]);

    await within(dialog).findByText(/ההעתקה נכשלה/);
    expect(within(dialog).queryByText('הועתק!')).toBeNull();
    expect(harness.state.clipboard).toBeNull();
  }, TIMEOUT);

  it('keeps a secret masked until it is asked for', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();
    await addEntry({ title: 'Bank', extra: [['סיסמה', 'הזן או חולל סיסמה', 'v3ry-secret']] });
    await screen.findByRole('heading', { name: 'Bank' }, waitOpts);

    await user.click(screen.getByRole('heading', { name: 'Bank' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText('v3ry-secret')).toBeNull();

    await user.click(within(dialog).getByRole('button', { name: 'הצג' }));
    expect(within(dialog).getByText('v3ry-secret')).toBeTruthy();
  }, TIMEOUT);

  it('closes on Escape', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();
    await addEntry({ title: 'Gmail' });
    await screen.findByRole('heading', { name: 'Gmail' }, waitOpts);

    await user.click(screen.getByRole('heading', { name: 'Gmail' }));
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  }, TIMEOUT);
});

describe('documents attached to an entry', () => {
  const fakePdf = () => {
    const bytes = Buffer.from('%PDF-1.7 fake contract');
    return {
      files: [{
        name: 'contract.pdf',
        mime: 'application/pdf',
        size: bytes.length,
        data: bytes.toString('base64'),
      }],
    };
  };

  const startEntryWithFiles = async (title) => {
    await user.click(screen.getAllByRole('button', { name: /הוסף סיסמה/ })[0]);
    await user.type(await screen.findByPlaceholderText(/לדוגמה: Gmail/), title);
    await user.click(screen.getByRole('button', { name: 'הוסף שדה' }));
    await user.click(screen.getByRole('button', { name: 'קבצים ומסמכים' }));
    await user.click(screen.getByRole('button', { name: 'הוסף קובץ' }));
  };

  it('stores the document inside the encrypted vault and hands it back on request', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();
    harness.state.pickDocumentsResult = fakePdf();

    await startEntryWithFiles('Lease');
    await screen.findByText('contract.pdf');
    await user.click(submitButton(/הוסף לכספת/));
    await screen.findByRole('heading', { name: 'Lease' }, waitOpts);

    // The document rides inside the encrypted envelope, which is what makes a
    // backup — a plain copy of that one file — carry it to another machine.
    const opened = await unlockVault(harness.state.disk.get('vault.json'), PASSWORD);
    const [attachment] = opened.data.entries[0].attachments;
    expect(attachment.name).toBe('contract.pdf');
    expect(Buffer.from(attachment.data, 'base64').toString()).toBe('%PDF-1.7 fake contract');

    await user.click(screen.getByRole('heading', { name: 'Lease' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'שמור את contract.pdf' }));
    expect(harness.state.savedAttachments.get('contract.pdf').toString()).toBe('%PDF-1.7 fake contract');
  }, TIMEOUT);

  it('refuses a file that is too large instead of bloating every later save', async () => {
    await createVaultThroughUi();
    await finishRecoveryKeyStep();
    harness.state.pickDocumentsResult = { error: 'too-large' };

    await startEntryWithFiles('Huge');
    await screen.findByText(/הקובץ גדול מדי/);
  }, TIMEOUT);
});
