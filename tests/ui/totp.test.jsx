// @vitest-environment jsdom
//
// The 2FA journey through the real screens: add a key, see the live code, copy it.

import React from 'react';
import { it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, within, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../../src/App.jsx';
import { installElectronApiMock, uninstallElectronApiMock } from './electronApiMock.js';
import { createVault, unlockVault } from '../../src/utils/crypto.js';
import { parseTotp, generateTotp } from '../../src/utils/totp.js';

const PASSWORD = 'sup3r-secret-master!';
const KEY = 'JBSWY3DPEHPK3PXP';
const waitOpts = { timeout: 45_000 };
let harness;

beforeEach(() => {
  harness = installElectronApiMock();
  window.location.hash = '';
});
afterEach(() => {
  cleanup();
  uninstallElectronApiMock();
});

it('stores a 2FA key, shows its live code and copies the code rather than the key', async () => {
  const user = userEvent.setup();
  const copied = [];
  window.electronAPI.copySecret = async (text) => { copied.push(text); return { ok: true }; };
  const { serialized } = await createVault(PASSWORD, { entries: [], folders: [], customCategories: [] });
  harness.state.disk.set('vault.json', serialized);

  render(<App />);
  await user.type(await screen.findByPlaceholderText(/סיסמה ראשית/), `${PASSWORD}{Enter}`);
  await screen.findByRole('heading', { name: 'הסיסמאות שלי' }, waitOpts);

  await user.click(screen.getAllByRole('button', { name: /הוסף סיסמה/ })[0]);
  await user.type(await screen.findByPlaceholderText(/לדוגמה: Gmail/), 'GitHub');
  await user.click(screen.getByRole('button', { name: 'הוסף שדה' }));
  await user.click(screen.getByRole('button', { name: 'קוד אימות (2FA)' }));
  const input = screen.getByPlaceholderText(/מפתח ההגדרה/);

  // A pasted six-digit code must not be saved as though it were a key.
  await user.type(input, '123456');
  await user.click(screen.getByRole('button', { name: /הוסף לכספת/ }));
  expect(screen.getByText(/המפתח אינו תקין/)).toBeTruthy();
  expect(harness.state.writes).toBe(0);

  // Scanning: a failure explains itself and keeps the field, a success fills it.
  harness.state.scanQrResult = { error: 'no-qr' };
  await user.click(screen.getByRole('button', { name: 'סרוק QR מהמסך' }));
  await screen.findByText(/לא נמצא קוד QR/);
  expect(input.value).toBe('123456');

  const uri = `otpauth://totp/GitHub:me?secret=${KEY}`;
  harness.state.scanQrResult = { text: uri };
  await user.click(screen.getByRole('button', { name: 'QR מתמונה' }));
  await screen.findByText(/^\d{3} \d{3}$/, {}, waitOpts);
  expect(input.value).toBe(uri);
  expect(screen.queryByText(/לא נמצא קוד QR/)).toBeNull();
  expect(window.electronAPI.scanQr.mock.calls).toEqual([['screen'], ['image']]);

  // ...and typing a key by hand still works.
  await user.clear(input);
  await user.type(input, KEY);
  await screen.findByText(/^\d{3} \d{3}$/, {}, waitOpts);
  await user.click(screen.getByRole('button', { name: /הוסף לכספת/ }));

  await user.click(await screen.findByRole('heading', { name: 'GitHub' }, waitOpts));
  const dialog = within(screen.getByRole('dialog'));
  await dialog.findByText(/^\d{3} \d{3}$/, {}, waitOpts);
  expect(dialog.queryByText(KEY)).toBeNull();

  const before = await generateTotp(parseTotp(KEY));
  await user.click(dialog.getByTitle('לחץ להעתקה'));
  await dialog.findByText(/הועתק!/, {}, waitOpts);
  const after = await generateTotp(parseTotp(KEY));
  expect([before, after]).toContain(copied[0]);

  const stored = harness.state.disk.get('vault.json');
  expect(stored).not.toContain(KEY);
  const opened = await unlockVault(stored, PASSWORD);
  expect(opened.data.entries[0].fields[0]).toMatchObject({ kind: 'totp', value: KEY });
}, 120_000);
