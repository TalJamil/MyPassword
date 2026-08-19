// @vitest-environment jsdom
//
// One invariant, enforced across every screen that can hand a user a recovery
// key:
//
//   At the moment a recovery key is on screen, that key must already open the
//   vault file on disk.
//
// This is the rule the app broke in practice. A user recovered their vault,
// saved the freshly issued PDF, and the key inside it opened nothing — the
// re-keyed vault was only written when the *last* button was pressed, so the
// file on disk still carried the previous recovery wrapper. A recovery key is
// the one artefact in this app with no second chance: if it does not match the
// file, the vault is gone the moment the password is forgotten.
//
// So these tests never check "does the flow complete". They stop at the exact
// point where the user is holding the key, and interrogate the bytes on disk —
// including by killing and relaunching the app there, which is how the original
// failure actually happened.

import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../../src/App.jsx';
import { installElectronApiMock, uninstallElectronApiMock, recoveryPdf } from './electronApiMock.js';
import { unlockVault, recoverVaultWithKey, isValidRecoveryKey } from '../../src/utils/crypto.js';

const PASSWORD = 'first-master-password-1';
const SECOND_PASSWORD = 'second-master-password-2';
const THIRD_PASSWORD = 'third-master-password-33';

const TIMEOUT = 180_000;
const waitOpts = { timeout: 45_000 };

let harness;
let user;

beforeEach(() => {
  harness = installElectronApiMock();
  user = userEvent.setup();
  window.localStorage.clear();
  window.location.hash = '';
});

afterEach(() => {
  cleanup();
  uninstallElectronApiMock();
});

const submitButton = (name) => {
  const buttons = screen.getAllByRole('button', { name });
  return buttons.find((b) => b.closest('form')) ?? buttons[0];
};

const stored = () => harness.state.disk.get('vault.json');

const savedPdfKey = () => {
  const entry = [...harness.state.disk.entries()].find(([name]) => name.endsWith('.pdf'));
  return entry ? recoveryPdf.extractRecoveryKey(entry[1]) : null;
};

// Reads the key the user is being shown, from the card itself rather than from
// anything the test arranged. Both routes out of this screen — the PDF and the
// hand-copied reveal — have to carry the same key, and it is the *displayed*
// one that a user transcribes onto paper.
async function revealedKey() {
  const toggle = screen.queryByRole('button', { name: /הצג את המפתח לגיבוי ידני/ });
  if (!toggle) return null;
  await user.click(toggle);
  const key = document.querySelector('.recovery-key-text')?.textContent?.trim() ?? null;
  await user.click(screen.getByRole('button', { name: /הסתר את המפתח/ }));
  return key;
}

// The whole invariant, in one place.
async function expectKeyOnScreenOpensDisk({ password, retired = [] }) {
  const onDisk = stored();
  expect(onDisk, 'a vault must exist on disk before any key is shown').toBeTruthy();

  const shown = await revealedKey();
  expect(isValidRecoveryKey(shown)).toBe(true);
  expect(savedPdfKey()).toBe(shown);

  // The key in the user's hand opens the file on disk, right now.
  const byKey = await recoverVaultWithKey(onDisk, shown);
  expect(byKey.data).toBeTruthy();

  // And so does the password they just chose.
  const byPassword = await unlockVault(onDisk, password);
  expect(byPassword.data).toBeTruthy();

  // Everything the rotation retired is genuinely dead — against the vault and
  // against any backup copy left lying beside it.
  for (const secret of retired) {
    const attempt = isValidRecoveryKey(secret)
      ? recoverVaultWithKey(onDisk, secret)
      : unlockVault(onDisk, secret);
    await expect(attempt, `a retired secret still opened the vault: ${secret}`).rejects.toThrow();

    const bak = harness.state.disk.get('vault.json.bak');
    if (bak) {
      const bakAttempt = isValidRecoveryKey(secret)
        ? recoverVaultWithKey(bak, secret)
        : unlockVault(bak, secret);
      await expect(bakAttempt, `a retired secret still opened the .bak: ${secret}`).rejects.toThrow();
    }
  }

  return shown;
}

// Drives first-run setup and stops on the recovery-key card without pressing
// continue.
async function setupToKeyCard(password) {
  render(<App />);
  await user.type(await screen.findByPlaceholderText(/סיסמה ראשית \(לפחות/), password);
  await user.type(screen.getByPlaceholderText('אמת סיסמה ראשית'), password);
  await user.click(submitButton('צור כספת'));
  await screen.findByText('שמור את מפתח השחזור', {}, waitOpts);
  await user.click(screen.getByRole('button', { name: /שמור את מפתח השחזור כקובץ PDF/ }));
  await screen.findByText('הקובץ נשמר', {}, waitOpts);
}

async function continueIntoVault() {
  await user.click(screen.getByRole('checkbox'));
  await user.click(screen.getByRole('button', { name: /המשך לכספת|חזרה לכספת/ }));
}

async function lockVault() {
  await user.click(screen.getByRole('button', { name: /נעל כספת/ }));
  await screen.findByText('הזן את הסיסמה הראשית שלך', {}, waitOpts);
}

// Recovers with whatever key the PDF on the mock disk currently holds, stopping
// on the new key card.
async function recoverToKeyCard(newPassword) {
  await user.click(screen.getByRole('button', { name: 'שכחתי סיסמה' }));
  await user.click(await screen.findByRole('button', { name: /בחר את קובץ ה-PDF/ }));
  await screen.findByText('המפתח נקרא מהקובץ', {}, waitOpts);
  await user.type(screen.getByPlaceholderText(/סיסמה ראשית חדשה/), newPassword);
  await user.type(screen.getByPlaceholderText('אמת סיסמה חדשה'), newPassword);
  await user.click(submitButton('שחזר כספת'));
  await screen.findByText('הכספת שוחזרה!', {}, waitOpts);
  await user.click(screen.getByRole('button', { name: /שמור את מפתח השחזור כקובץ PDF/ }));
  await screen.findByText('הקובץ נשמר', {}, waitOpts);
}

async function changePasswordToKeyCard(current, next) {
  await user.click(screen.getByRole('button', { name: /שנה סיסמה ראשית/ }));
  await user.type(await screen.findByPlaceholderText('הזן את הסיסמה הנוכחית'), current);
  await user.type(screen.getByPlaceholderText(/לפחות 8 תווים/), next);
  await user.type(screen.getByPlaceholderText('הזן שוב את הסיסמה החדשה'), next);
  await user.click(submitButton(/שנה סיסמה ראשית/));
  await screen.findByText('הסיסמה שונתה בהצלחה!', {}, waitOpts);
  await user.click(screen.getByRole('button', { name: /שמור את מפתח השחזור כקובץ PDF/ }));
  await screen.findByText('הקובץ נשמר', {}, waitOpts);
}

// Throws the whole renderer away and starts again on the same "disk" — what
// happens when the user closes the window, or the app crashes, at exactly this
// point in the flow.
function relaunchApp() {
  cleanup();
  window.location.hash = '';
  render(<App />);
}

describe('the key on screen always opens the vault on disk', () => {
  it('holds on first-run setup', async () => {
    await setupToKeyCard(PASSWORD);
    await expectKeyOnScreenOpensDisk({ password: PASSWORD });
  }, TIMEOUT);

  it('holds after recovery, which is where it used to break', async () => {
    await setupToKeyCard(PASSWORD);
    const firstKey = await revealedKey();
    await continueIntoVault();
    await screen.findByRole('heading', { name: 'הסיסמאות שלי' }, waitOpts);
    await lockVault();

    await recoverToKeyCard(SECOND_PASSWORD);

    const secondKey = await expectKeyOnScreenOpensDisk({
      password: SECOND_PASSWORD,
      retired: [firstKey, PASSWORD],
    });
    expect(secondKey).not.toBe(firstKey);
  }, TIMEOUT);

  it('holds after a password change', async () => {
    await setupToKeyCard(PASSWORD);
    const firstKey = await revealedKey();
    await continueIntoVault();
    await screen.findByRole('heading', { name: 'הסיסמאות שלי' }, waitOpts);

    await changePasswordToKeyCard(PASSWORD, SECOND_PASSWORD);

    await expectKeyOnScreenOpensDisk({
      password: SECOND_PASSWORD,
      retired: [firstKey, PASSWORD],
    });
  }, TIMEOUT);

  it('holds through two rotations back to back, retiring every earlier secret', async () => {
    await setupToKeyCard(PASSWORD);
    const firstKey = await revealedKey();
    await continueIntoVault();
    await screen.findByRole('heading', { name: 'הסיסמאות שלי' }, waitOpts);

    await changePasswordToKeyCard(PASSWORD, SECOND_PASSWORD);
    const secondKey = await revealedKey();
    await continueIntoVault();
    await screen.findByRole('heading', { name: 'הסיסמאות שלי' }, waitOpts);

    await changePasswordToKeyCard(SECOND_PASSWORD, THIRD_PASSWORD);

    const thirdKey = await expectKeyOnScreenOpensDisk({
      password: THIRD_PASSWORD,
      retired: [firstKey, secondKey, PASSWORD, SECOND_PASSWORD],
    });
    expect(new Set([firstKey, secondKey, thirdKey]).size).toBe(3);
  }, TIMEOUT);
});

describe('abandoning the flow at the key screen', () => {
  it('leaves a vault that the new key and the new password both open (setup)', async () => {
    await setupToKeyCard(PASSWORD);
    const key = await revealedKey();

    // The user closes the window here, without pressing continue.
    relaunchApp();
    await screen.findByText('הזן את הסיסמה הראשית שלך', {}, waitOpts);

    await expect(unlockVault(stored(), PASSWORD)).resolves.toBeTruthy();
    await expect(recoverVaultWithKey(stored(), key)).resolves.toBeTruthy();

    // And the app agrees it is an existing vault, rather than offering to
    // create a second one over the top of it.
    await user.type(screen.getByPlaceholderText('סיסמה ראשית'), PASSWORD);
    await user.click(submitButton('פתח כספת'));
    await screen.findByRole('heading', { name: 'הסיסמאות שלי' }, waitOpts);
  }, TIMEOUT);

  it('leaves the recovered vault re-keyed, not half-recovered', async () => {
    await setupToKeyCard(PASSWORD);
    const firstKey = await revealedKey();
    await continueIntoVault();
    await screen.findByRole('heading', { name: 'הסיסמאות שלי' }, waitOpts);
    await lockVault();

    await recoverToKeyCard(SECOND_PASSWORD);
    const secondKey = await revealedKey();

    // This is the exact abandonment that produced a dead PDF.
    relaunchApp();
    await screen.findByText('הזן את הסיסמה הראשית שלך', {}, waitOpts);

    await expect(recoverVaultWithKey(stored(), secondKey)).resolves.toBeTruthy();
    await expect(unlockVault(stored(), SECOND_PASSWORD)).resolves.toBeTruthy();
    await expect(recoverVaultWithKey(stored(), firstKey)).rejects.toThrow();
    await expect(unlockVault(stored(), PASSWORD)).rejects.toThrow();

    await user.type(screen.getByPlaceholderText('סיסמה ראשית'), SECOND_PASSWORD);
    await user.click(submitButton('פתח כספת'));
    await screen.findByRole('heading', { name: 'הסיסמאות שלי' }, waitOpts);
  }, TIMEOUT);

  it('keeps the user\'s data through a recovery they walked away from', async () => {
    await setupToKeyCard(PASSWORD);
    await continueIntoVault();
    await screen.findByRole('heading', { name: 'הסיסמאות שלי' }, waitOpts);

    await user.click(screen.getAllByRole('button', { name: /הוסף סיסמה/ })[0]);
    await user.type(await screen.findByPlaceholderText(/לדוגמה: Gmail/), 'Gmail');
    await user.click(submitButton(/הוסף לכספת/));
    await screen.findByRole('heading', { name: 'Gmail' }, waitOpts);
    await lockVault();

    await recoverToKeyCard(SECOND_PASSWORD);
    relaunchApp();
    await screen.findByText('הזן את הסיסמה הראשית שלך', {}, waitOpts);

    const reopened = await unlockVault(stored(), SECOND_PASSWORD);
    expect(reopened.data.entries.map((e) => e.title)).toEqual(['Gmail']);
  }, TIMEOUT);
});

describe('a key is never issued for a vault that could not be written', () => {
  it('refuses to show a recovery key when the disk write fails during setup', async () => {
    harness.state.failWrites = true;

    render(<App />);
    await user.type(await screen.findByPlaceholderText(/סיסמה ראשית \(לפחות/), PASSWORD);
    await user.type(screen.getByPlaceholderText('אמת סיסמה ראשית'), PASSWORD);
    await user.click(submitButton('צור כספת'));

    await screen.findByText(/שמירת הכספת לדיסק נכשלה/, {}, waitOpts);
    // No key card, no key, nothing on disk to be out of step with it.
    expect(screen.queryByText('שמור את מפתח השחזור')).toBeNull();
    expect(harness.state.disk.has('vault.json')).toBe(false);
  }, TIMEOUT);

  it('refuses to show a new recovery key when the re-keyed vault cannot be written', async () => {
    await setupToKeyCard(PASSWORD);
    const firstKey = await revealedKey();
    await continueIntoVault();
    await screen.findByRole('heading', { name: 'הסיסמאות שלי' }, waitOpts);
    await lockVault();

    const before = stored();
    harness.state.failWrites = true;

    await user.click(screen.getByRole('button', { name: 'שכחתי סיסמה' }));
    await user.click(await screen.findByRole('button', { name: /בחר את קובץ ה-PDF/ }));
    await screen.findByText('המפתח נקרא מהקובץ', {}, waitOpts);
    await user.type(screen.getByPlaceholderText(/סיסמה ראשית חדשה/), SECOND_PASSWORD);
    await user.type(screen.getByPlaceholderText('אמת סיסמה חדשה'), SECOND_PASSWORD);
    await user.click(submitButton('שחזר כספת'));

    // The failure is reported, not swallowed into a silent shake.
    await screen.findByText(/שמירת הכספת לדיסק נכשלה/, {}, waitOpts);
    expect(screen.queryByText('הכספת שוחזרה!')).toBeNull();

    // The old secrets still work, because nothing was rotated.
    expect(stored()).toBe(before);
    await expect(unlockVault(stored(), PASSWORD)).resolves.toBeTruthy();
    await expect(recoverVaultWithKey(stored(), firstKey)).resolves.toBeTruthy();
  }, TIMEOUT);
});

describe('what the recovery key is', () => {
  it('is unique per issue and never reuses the previous one', async () => {
    const keys = new Set();

    await setupToKeyCard(PASSWORD);
    keys.add(await revealedKey());
    await continueIntoVault();
    await screen.findByRole('heading', { name: 'הסיסמאות שלי' }, waitOpts);

    await changePasswordToKeyCard(PASSWORD, SECOND_PASSWORD);
    keys.add(await revealedKey());
    await continueIntoVault();
    await screen.findByRole('heading', { name: 'הסיסמאות שלי' }, waitOpts);

    await changePasswordToKeyCard(SECOND_PASSWORD, THIRD_PASSWORD);
    keys.add(await revealedKey());

    expect(keys.size).toBe(3);
    for (const key of keys) {
      expect(key).toMatch(/^([ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-){5}[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/);
    }
  }, TIMEOUT);

  it('is the same key in the PDF, on the screen, and in the vault', async () => {
    await setupToKeyCard(PASSWORD);

    const shown = await revealedKey();
    const inPdf = savedPdfKey();
    expect(inPdf).toBe(shown);

    // Not just equal strings — the one extracted from the PDF file is the one
    // that actually unwraps the DEK.
    await expect(recoverVaultWithKey(stored(), inPdf)).resolves.toBeTruthy();
  }, TIMEOUT);
});
