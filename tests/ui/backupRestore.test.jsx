// @vitest-environment jsdom
//
// The whole point of backup export/import is moving a vault between machines
// with no cloud sync involved, so these drive that scenario for real: create a
// vault under one mock "disk", capture what export hands the user, then start a
// second mock "disk" (a different machine) and bring it in there.
//
// Both halves live behind the unlocked vault now. Export is only offered to
// someone who has just proved they can open the vault, and import writes into
// the open vault rather than swapping the file underneath it — so it asks for
// the *file's* password, and the session survives.

import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../../src/App.jsx';
import { installElectronApiMock, uninstallElectronApiMock } from './electronApiMock.js';
import { unlockVault } from '../../src/utils/crypto.js';

const PASSWORD_A = 'computer-a-master-pw!';
const PASSWORD_B = 'computer-b-master-pw!';

const TIMEOUT = 120_000;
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

async function createVaultThroughUi(password) {
  render(<App />);
  await user.type(await screen.findByPlaceholderText(/סיסמה ראשית \(לפחות/), password);
  await user.type(screen.getByPlaceholderText('אמת סיסמה ראשית'), password);
  await user.click(submitButton('צור כספת'));
  await screen.findByText('שמור את מפתח השחזור', {}, waitOpts);

  // The continue button stays disabled until the recovery key has actually
  // been delivered — ticking the box alone is not enough.
  await user.click(screen.getByRole('button', { name: /שמור את מפתח השחזור כקובץ PDF/ }));
  await screen.findByText('הקובץ נשמר', {}, waitOpts);
  await user.click(screen.getByRole('checkbox'));
  await user.click(screen.getByRole('button', { name: 'המשך לכספת' }));
  await screen.findByRole('heading', { name: 'הסיסמאות שלי' }, waitOpts);
}

async function addEntry(title) {
  await user.click(screen.getAllByRole('button', { name: /הוסף סיסמה/ })[0]);
  await user.type(await screen.findByPlaceholderText(/לדוגמה: Gmail/), title);
  await user.click(submitButton(/הוסף לכספת/));
  await screen.findByRole('heading', { name: title }, waitOpts);
}

// Tears down the current mock and starts a fresh one with an empty "disk",
// simulating the app running on an entirely different machine.
function switchToANewMachine() {
  cleanup();
  uninstallElectronApiMock();
  harness = installElectronApiMock();
  window.location.hash = '';
}

async function goToBackupPage() {
  await user.click(screen.getByRole('button', { name: 'גיבוי ושחזור' }));
  await screen.findByRole('heading', { name: 'גיבוי ושחזור' }, waitOpts);
}

// Picks the staged file, types the secret it was sealed with, chooses a mode
// and runs the import.
async function importPickedFile({ secret, mode }) {
  await user.click(screen.getByRole('button', { name: 'בחר קובץ גיבוי' }));
  await screen.findByText('הקובץ נבחר', {}, waitOpts);
  await user.type(screen.getByPlaceholderText('סיסמה ראשית או מפתח שחזור'), secret);

  if (mode === 'replace') {
    await user.click(screen.getByRole('button', { name: /כספת לפי הקובץ בלבד/ }));
    await user.click(submitButton('החלף את תוכן הכספת'));
    await user.click(await screen.findByRole('button', { name: 'החלף' }));
  } else {
    await user.click(submitButton('שלב עם הכספת'));
  }
}

describe('exporting a backup', () => {
  it('saves a copy of the vault file that opens with the same password', async () => {
    await createVaultThroughUi(PASSWORD_A);
    await addEntry('Gmail');

    await goToBackupPage();
    await user.click(screen.getByRole('button', { name: 'ייצוא גיבוי' }));
    await screen.findByText('הגיבוי נשמר בהצלחה', {}, waitOpts);

    const exported = harness.state.disk.get('C:\\Users\\Test\\Documents\\MyPassword-Backup.mpbackup');
    expect(exported).toBe(harness.state.disk.get('vault.json'));

    const opened = await unlockVault(exported, PASSWORD_A);
    expect(opened.data.entries.map((e) => e.title)).toEqual(['Gmail']);
  }, TIMEOUT);

  it('surfaces a failed save instead of pretending it worked', async () => {
    await createVaultThroughUi(PASSWORD_A);
    harness.state.exportBackupResult = { ok: false, error: 'write-failed' };

    await goToBackupPage();
    await user.click(screen.getByRole('button', { name: 'ייצוא גיבוי' }));

    await screen.findByText('שמירת קובץ הגיבוי נכשלה.', {}, waitOpts);
  }, TIMEOUT);
});

describe('neither half is offered before the vault is open', () => {
  it('shows no import control on the login screen', async () => {
    await createVaultThroughUi(PASSWORD_A);
    await user.click(screen.getByRole('button', { name: /נעל כספת/ }));
    await screen.findByText('הזן את הסיסמה הראשית שלך', {}, waitOpts);

    expect(screen.queryByRole('button', { name: /ייבוא|ייבא|גיבוי/ })).toBeNull();
  }, TIMEOUT);

  it('shows no import control on the first-run setup screen', async () => {
    render(<App />);
    await screen.findByText('צור סיסמה ראשית לכספת שלך', {}, waitOpts);

    expect(screen.queryByRole('button', { name: /ייבוא|ייבא|גיבוי/ })).toBeNull();
  }, TIMEOUT);
});

describe('bringing a vault in from another machine', () => {
  it('replaces the local contents with the file, keeping this vault open under its own password', async () => {
    await createVaultThroughUi(PASSWORD_A);
    await addEntry('Gmail');
    const backupContent = harness.state.disk.get('vault.json');

    switchToANewMachine();

    // This machine has its own vault, with its own password.
    await createVaultThroughUi(PASSWORD_B);
    await addEntry('Local Bank');

    harness.state.importBackupResult = { ok: true, content: backupContent, fileName: 'from-computer-a.mpbackup' };
    await goToBackupPage();
    await importPickedFile({ secret: PASSWORD_A, mode: 'replace' });

    await screen.findByText('תוכן הכספת הוחלף', {}, waitOpts);

    // Still inside the vault — importing no longer logs anyone out.
    await user.click(screen.getByRole('button', { name: 'חזרה' }));
    await screen.findByRole('heading', { name: 'Gmail' }, waitOpts);
    expect(screen.queryByRole('heading', { name: 'Local Bank' })).toBeNull();

    // The file on disk is sealed under *this* machine's password, not the
    // imported file's — only the contents crossed over.
    const stored = harness.state.disk.get('vault.json');
    await expect(unlockVault(stored, PASSWORD_B)).resolves.toBeTruthy();
    await expect(unlockVault(stored, PASSWORD_A)).rejects.toThrow();
  }, TIMEOUT);

  it('merges the file into what is already here, keeping both sides', async () => {
    await createVaultThroughUi(PASSWORD_A);
    await addEntry('Gmail');
    const backupContent = harness.state.disk.get('vault.json');

    switchToANewMachine();
    await createVaultThroughUi(PASSWORD_B);
    await addEntry('Local Bank');

    harness.state.importBackupResult = { ok: true, content: backupContent, fileName: 'from-computer-a.mpbackup' };
    await goToBackupPage();
    await importPickedFile({ secret: PASSWORD_A, mode: 'merge' });

    await screen.findByText('הייבוא הושלם', {}, waitOpts);

    await user.click(screen.getByRole('button', { name: 'חזרה' }));
    await screen.findByRole('heading', { name: 'Gmail' }, waitOpts);
    expect(screen.getByRole('heading', { name: 'Local Bank' })).toBeTruthy();
  }, TIMEOUT);

  it('reports a wrong password for the file and leaves the vault untouched', async () => {
    await createVaultThroughUi(PASSWORD_A);
    await addEntry('Gmail');
    const backupContent = harness.state.disk.get('vault.json');

    switchToANewMachine();
    await createVaultThroughUi(PASSWORD_B);
    await addEntry('Local Bank');
    const before = harness.state.disk.get('vault.json');

    harness.state.importBackupResult = { ok: true, content: backupContent, fileName: 'from-computer-a.mpbackup' };
    await goToBackupPage();
    // PASSWORD_B opens this machine's vault but not the imported file.
    await importPickedFile({ secret: PASSWORD_B, mode: 'merge' });

    await screen.findByText(/הסיסמה או מפתח השחזור של קובץ הגיבוי שגויים/, {}, waitOpts);
    expect(harness.state.disk.get('vault.json')).toBe(before);

    await user.click(screen.getByRole('button', { name: 'חזרה' }));
    await screen.findByRole('heading', { name: 'Local Bank' }, waitOpts);
  }, TIMEOUT);
});

describe('canceling and invalid files', () => {
  it('does nothing when the file picker is canceled', async () => {
    await createVaultThroughUi(PASSWORD_A);
    await addEntry('Gmail');
    const before = harness.state.disk.get('vault.json');

    await goToBackupPage();
    await user.click(screen.getByRole('button', { name: 'בחר קובץ גיבוי' }));

    expect(screen.queryByText('הקובץ נבחר')).toBeNull();
    expect(harness.state.disk.get('vault.json')).toBe(before);
  }, TIMEOUT);

  it('reports a file that is not a valid backup instead of importing it', async () => {
    await createVaultThroughUi(PASSWORD_A);
    harness.state.importBackupResult = { ok: false, error: 'invalid-file' };

    await goToBackupPage();
    await user.click(screen.getByRole('button', { name: 'בחר קובץ גיבוי' }));

    await screen.findByText(/אינו קובץ גיבוי תקין/, {}, waitOpts);
    // The vault must stay open — an invalid file must not lock the user out.
    expect(screen.getByRole('button', { name: /נעל כספת/ })).toBeTruthy();
  }, TIMEOUT);
});
