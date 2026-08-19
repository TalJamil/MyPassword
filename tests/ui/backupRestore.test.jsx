// @vitest-environment jsdom
//
// The whole point of backup export/import is moving a vault between machines
// with no cloud sync involved, so these drive that scenario for real: create a
// vault under one mock "disk", capture what export hands the user, then start a
// second mock "disk" (a different machine) and import it there through every
// screen that offers the option.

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

describe('exporting a backup', () => {
  it('saves a copy of the vault file that opens with the same password', async () => {
    await createVaultThroughUi(PASSWORD_A);
    await addEntry('Gmail');

    await user.click(screen.getByRole('button', { name: 'גיבוי ושחזור' }));
    await user.click(await screen.findByRole('button', { name: 'ייצוא גיבוי' }));
    await screen.findByText('הגיבוי נשמר בהצלחה', {}, waitOpts);

    const exported = harness.state.disk.get('C:\\Users\\Test\\Documents\\MyPassword-Backup.mpbackup');
    expect(exported).toBe(harness.state.disk.get('vault.json'));

    const opened = await unlockVault(exported, PASSWORD_A);
    expect(opened.data.entries.map((e) => e.title)).toEqual(['Gmail']);
  }, TIMEOUT);

  it('surfaces a failed save instead of pretending it worked', async () => {
    await createVaultThroughUi(PASSWORD_A);
    harness.state.exportBackupResult = { ok: false, error: 'write-failed' };

    await user.click(screen.getByRole('button', { name: 'גיבוי ושחזור' }));
    await user.click(await screen.findByRole('button', { name: 'ייצוא גיבוי' }));

    await screen.findByText('שמירת קובץ הגיבוי נכשלה.', {}, waitOpts);
  }, TIMEOUT);
});

describe('importing a backup on a new machine', () => {
  it('brings a vault in from the Setup screen without ever creating a new one', async () => {
    await createVaultThroughUi(PASSWORD_A);
    await addEntry('Gmail');
    const backupContent = harness.state.disk.get('vault.json');

    switchToANewMachine();
    harness.state.importBackupResult = { ok: true, content: backupContent, fileName: 'from-computer-a.mpbackup' };

    render(<App />);
    await user.click(await screen.findByRole('button', { name: /יש לך כבר קובץ גיבוי/ }));
    await screen.findByText(/לייבא את הקובץ/, {}, waitOpts);
    await user.click(screen.getByRole('button', { name: 'ייבא' }));

    await screen.findByText('הזן את הסיסמה הראשית שלך', {}, waitOpts);
    await user.type(screen.getByPlaceholderText('סיסמה ראשית'), PASSWORD_A);
    await user.click(submitButton('פתח כספת'));

    await screen.findByRole('heading', { name: 'Gmail' }, waitOpts);
  }, TIMEOUT);
});

describe('importing a backup over an existing vault', () => {
  it('replaces the current vault, keeps the old one as a .bak, and opens under the imported password', async () => {
    await createVaultThroughUi(PASSWORD_A);
    await addEntry('Gmail');
    const backupContent = harness.state.disk.get('vault.json');

    switchToANewMachine();

    // This machine already has its own, different vault.
    await createVaultThroughUi(PASSWORD_B);
    await addEntry('Local Bank');
    const localVault = harness.state.disk.get('vault.json');
    await user.click(screen.getByRole('button', { name: /נעל כספת/ }));
    await screen.findByText('הזן את הסיסמה הראשית שלך', {}, waitOpts);

    harness.state.importBackupResult = { ok: true, content: backupContent, fileName: 'from-computer-a.mpbackup' };
    await user.click(screen.getByRole('button', { name: 'ייבוא כספת ממחשב אחר' }));
    await screen.findByText(/יחליף את כל הנתונים הנוכחיים/, {}, waitOpts);
    await user.click(screen.getByRole('button', { name: 'ייבא' }));

    await screen.findByText('הזן את הסיסמה הראשית שלך', {}, waitOpts);
    expect(harness.state.disk.get('vault.json')).toBe(backupContent);
    expect(harness.state.disk.get('vault.json.bak')).toBe(localVault);

    await user.type(screen.getByPlaceholderText('סיסמה ראשית'), PASSWORD_A);
    await user.click(submitButton('פתח כספת'));

    await screen.findByRole('heading', { name: 'Gmail' }, waitOpts);
    expect(screen.queryByRole('heading', { name: 'Local Bank' })).toBeNull();
  }, TIMEOUT);
});

describe('canceling and invalid files', () => {
  it('does nothing when the file picker is canceled', async () => {
    await createVaultThroughUi(PASSWORD_A);
    await addEntry('Gmail');
    const before = harness.state.disk.get('vault.json');

    await user.click(screen.getByRole('button', { name: 'גיבוי ושחזור' }));
    await user.click(await screen.findByRole('button', { name: 'בחר קובץ גיבוי לייבוא' }));

    // No confirm dialog (its title renders as a heading) and nothing on disk changed.
    expect(screen.queryByRole('heading', { name: 'ייבוא גיבוי' })).toBeNull();
    expect(harness.state.disk.get('vault.json')).toBe(before);
  }, TIMEOUT);

  it('reports a file that is not a valid backup instead of importing it', async () => {
    await createVaultThroughUi(PASSWORD_A);
    harness.state.importBackupResult = { ok: false, error: 'invalid-file' };

    await user.click(screen.getByRole('button', { name: 'גיבוי ושחזור' }));
    await user.click(await screen.findByRole('button', { name: 'בחר קובץ גיבוי לייבוא' }));

    await screen.findByText(/אינו קובץ גיבוי תקין/, {}, waitOpts);
    // The vault must stay open — an invalid file must not lock the user out.
    expect(screen.getByRole('button', { name: /נעל כספת/ })).toBeTruthy();
  }, TIMEOUT);
});
