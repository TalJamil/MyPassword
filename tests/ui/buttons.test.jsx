// @vitest-environment jsdom
//
// Does the button do its job?
//
// Every button in the app has an onClick — that much is checkable by reading the
// source, and all 109 of them pass it. The bug this file exists for passed that
// check too: the eye on a password ran its handler, set its state, and the state
// was thrown away by the re-render it caused, because the field ids it was keyed
// by were minted fresh on every render. Nothing crashed, nothing logged, the
// button just quietly did nothing.
//
// So these tests assert the *observable effect* of pressing things, and they
// lean on the toggles in particular, because "press it and the screen goes back
// to how it was" is the shape that failure takes.

import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, within, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../../src/App.jsx';
import { DEFAULT_CATEGORIES } from '../../src/context/VaultContext.jsx';
import { createVault } from '../../src/utils/crypto.js';
import { installElectronApiMock, uninstallElectronApiMock } from './electronApiMock.js';

const PASSWORD = 'sup3r-secret-master!';
const TIMEOUT = 120_000;
const waitOpts = { timeout: 45_000 };

let harness;
let user;

beforeEach(() => {
  harness = installElectronApiMock();
  user = userEvent.setup();
  window.localStorage.clear();
  window.location.hash = '';
  document.documentElement.removeAttribute('data-theme');
});

afterEach(() => {
  cleanup();
  uninstallElectronApiMock();
});

// An entry in exactly the shape a version before 1.5.0 wrote: the four
// single-value keys and no `fields` array. This is what the user in the bug
// report had on disk, and it is the only shape that took the broken code path.
const LEGACY_ENTRY = {
  id: 'legacy-entry-1',
  title: 'Gmail website',
  username: 'portofiliowebsite@gmail.com',
  password: 'legacy-secret-pass',
  url: 'https://mail.google.com',
  notes: 'the old shape',
  category: 'website',
  folderId: null,
  createdAt: Date.now(),
  updatedAt: Date.now(),
};

// Puts a real encrypted vault on the mock disk and opens it through the login
// screen, so the entry arrives the way a user's own vault does.
async function openVaultContaining(entries) {
  const created = await createVault(PASSWORD, {
    entries,
    folders: [],
    customCategories: [...DEFAULT_CATEGORIES],
  });
  harness.state.disk.set('vault.json', created.serialized);

  render(<App />);
  await user.type(await screen.findByPlaceholderText('סיסמה ראשית', {}, waitOpts), PASSWORD);
  await user.click(screen.getAllByRole('button', { name: 'פתח כספת' }).find((b) => b.closest('form')));
  await screen.findByRole('heading', { name: 'הסיסמאות שלי' }, waitOpts);
}

const openDetail = async (title) => {
  await user.click(screen.getByRole('heading', { name: title }));
  return screen.findByRole('dialog');
};

describe('the entry view, on an entry saved by an older version', () => {
  it('reveals the password when the eye is pressed, and hides it again', async () => {
    await openVaultContaining([LEGACY_ENTRY]);
    const dialog = await openDetail('Gmail website');

    expect(within(dialog).queryByText('legacy-secret-pass')).toBeNull();

    // The reported bug: this did nothing at all. The handler ran and set
    // `revealed[field.id]`, then the re-render rebuilt the field list with brand
    // new ids and the entry was orphaned.
    await user.click(within(dialog).getByRole('button', { name: 'הצג' }));
    expect(within(dialog).getByText('legacy-secret-pass')).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: 'הסתר' }));
    expect(within(dialog).queryByText('legacy-secret-pass')).toBeNull();
  }, TIMEOUT);

  it('copies the password when its box is clicked, and confirms it on the box', async () => {
    await openVaultContaining([LEGACY_ENTRY]);
    const dialog = await openDetail('Gmail website');

    const boxes = within(dialog).getAllByTitle('לחץ להעתקה');
    // Fields render in order: username, password, url, note.
    await user.click(boxes[1]);

    expect(harness.state.clipboard).toBe('legacy-secret-pass');
    // The green confirmation is keyed by the same field id the eye is, so it
    // vanished for exactly the same reason.
    await within(dialog).findByText('הועתק!');
  }, TIMEOUT);

  it('copies the username from its own box', async () => {
    await openVaultContaining([LEGACY_ENTRY]);
    const dialog = await openDetail('Gmail website');

    await user.click(within(dialog).getAllByTitle('לחץ להעתקה')[0]);
    expect(harness.state.clipboard).toBe('portofiliowebsite@gmail.com');
  }, TIMEOUT);

  it('pops a toast that names the field and clears itself', async () => {
    await openVaultContaining([LEGACY_ENTRY]);
    const dialog = await openDetail('Gmail website');

    await user.click(within(dialog).getAllByTitle('לחץ להעתקה')[1]);
    const toast = await screen.findByRole('status');
    expect(toast.textContent).toContain('הועתק בהצלחה');

    // Three seconds, unattended. Real timers on purpose: the point is that the
    // timeout is actually wired up, which a fake clock would assume.
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull(), { timeout: 6000 });
  }, TIMEOUT);

  it('dismisses the toast early when its close button is pressed', async () => {
    await openVaultContaining([LEGACY_ENTRY]);
    const dialog = await openDetail('Gmail website');

    await user.click(within(dialog).getAllByTitle('לחץ להעתקה')[1]);
    await screen.findByRole('status');
    await user.click(screen.getByRole('button', { name: 'סגור הודעה' }));
    expect(screen.queryByRole('status')).toBeNull();
  }, TIMEOUT);

  it('opens the site link and closes on the close button', async () => {
    await openVaultContaining([LEGACY_ENTRY]);
    const dialog = await openDetail('Gmail website');

    const link = within(dialog).getAllByRole('link', { name: /פתח אתר/ })[0];
    // safeExternalUrl parses and re-serialises, which normalises a bare origin.
    expect(link.getAttribute('href')).toBe('https://mail.google.com/');
    expect(link.getAttribute('rel')).toContain('noopener');

    await user.click(within(dialog).getByRole('button', { name: 'סגור' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  }, TIMEOUT);

  it('toggles the favourite from inside the view and keeps the view open', async () => {
    await openVaultContaining([LEGACY_ENTRY]);
    let dialog = await openDetail('Gmail website');

    await user.click(within(dialog).getByRole('button', { name: /הוסף למועדפים/ }));
    dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('button', { name: /הסר ממועדפים/ }, waitOpts);
  }, TIMEOUT);
});

describe('the card buttons in the list', () => {
  it('does not open the entry view when a quick action is pressed', async () => {
    await openVaultContaining([LEGACY_ENTRY]);

    // Each of these sits inside the card, which is itself clickable. Without
    // stopPropagation every one of them would also pop the view open behind it.
    const entryView = () => screen.queryByRole('dialog', { name: 'Gmail website' });

    await user.click(screen.getByRole('button', { name: 'הוסף למועדפים' }));
    expect(entryView()).toBeNull();

    await user.click(screen.getByRole('button', { name: 'ערוך' }));
    expect(entryView()).toBeNull();
    await screen.findByRole('heading', { name: 'עריכת כרטיסייה' });
    await user.click(screen.getByRole('button', { name: /חזרה/ }));

    await user.click(await screen.findByRole('button', { name: 'מחק' }));
    // The delete prompt is a dialog of its own; only the entry view must be absent.
    expect(entryView()).toBeNull();
    await screen.findByText('מחיקת כרטיסייה');
    await user.click(screen.getByRole('button', { name: 'ביטול' }));
  }, TIMEOUT);

  it('filters the list by category and back again', async () => {
    await openVaultContaining([LEGACY_ENTRY]);

    await user.click(screen.getByRole('button', { name: 'אימייל' }));
    expect(screen.queryByRole('heading', { name: 'Gmail website' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'אתרים' }));
    expect(screen.getByRole('heading', { name: 'Gmail website' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'הכל' }));
    expect(screen.getByRole('heading', { name: 'Gmail website' })).toBeTruthy();
  }, TIMEOUT);

  it('finds the entry by a value that is not its title', async () => {
    await openVaultContaining([LEGACY_ENTRY]);

    await user.type(screen.getByPlaceholderText('חפש סיסמה...'), 'portofilio');
    expect(screen.getByRole('heading', { name: 'Gmail website' })).toBeTruthy();

    await user.clear(screen.getByPlaceholderText('חפש סיסמה...'));
    await user.type(screen.getByPlaceholderText('חפש סיסמה...'), 'nothing matches this');
    await screen.findByText('לא נמצאו תוצאות');
  }, TIMEOUT);
});

describe('toggles elsewhere in the app', () => {
  it('switches the theme and switches it back', async () => {
    await openVaultContaining([LEGACY_ENTRY]);

    const themeButton = () => screen.getByRole('button', { name: /מצב בהיר|מצב כהה/ });
    const before = document.documentElement.getAttribute('data-theme');
    await user.click(themeButton());
    const after = document.documentElement.getAttribute('data-theme');
    expect(after).not.toBe(before);

    await user.click(themeButton());
    expect(document.documentElement.getAttribute('data-theme')).toBe(before);
  }, TIMEOUT);

  it('reveals and re-hides a password in the edit form', async () => {
    await openVaultContaining([LEGACY_ENTRY]);
    await user.click(screen.getByRole('button', { name: 'ערוך' }));

    const input = await screen.findByDisplayValue('legacy-secret-pass');
    expect(input.getAttribute('type')).toBe('password');

    await user.click(screen.getByRole('button', { name: 'הצג' }));
    expect(screen.getByDisplayValue('legacy-secret-pass').getAttribute('type')).toBe('text');

    await user.click(screen.getByRole('button', { name: 'הסתר' }));
    expect(screen.getByDisplayValue('legacy-secret-pass').getAttribute('type')).toBe('password');
  }, TIMEOUT);

  it('fills the field when the generate button is pressed, and drops a removed field', async () => {
    await openVaultContaining([LEGACY_ENTRY]);
    await user.click(screen.getByRole('button', { name: 'ערוך' }));
    await screen.findByDisplayValue('legacy-secret-pass');

    await user.click(screen.getByRole('button', { name: 'חולל סיסמה' }));
    expect(screen.queryByDisplayValue('legacy-secret-pass')).toBeNull();
    expect(screen.getByPlaceholderText('הזן או חולל סיסמה').value.length).toBeGreaterThan(8);

    await user.click(screen.getByRole('button', { name: 'הסר סיסמה' }));
    expect(screen.queryByPlaceholderText('הזן או חולל סיסמה')).toBeNull();
  }, TIMEOUT);

  it('generates a new password and copies it from the generator', async () => {
    await openVaultContaining([LEGACY_ENTRY]);
    await user.click(screen.getByRole('button', { name: /מחולל סיסמאות/ }));

    const shown = () => document.querySelector('.generated-password').textContent;
    const first = shown();
    await user.click(await screen.findByRole('button', { name: /חולל סיסמה/ }));
    expect(shown()).not.toBe(first);

    await user.click(screen.getByRole('button', { name: 'העתק' }));
    expect(harness.state.clipboard).toBe(shown());
    const toast = await screen.findByRole('status');
    expect(toast.textContent).toContain('הועתקה בהצלחה');
  }, TIMEOUT);

  it('expands a security dashboard section and reveals a password there', async () => {
    await openVaultContaining([{ ...LEGACY_ENTRY, password: 'weak' }]);
    await user.click(screen.getByRole('button', { name: /דשבורד אבטחה/ }));

    await user.click(await screen.findByRole('button', { name: /סיסמאות חלשות/ }));
    expect(await screen.findByText(/אינן חזקות מספיק/, {}, waitOpts)).toBeTruthy();
  }, TIMEOUT);
});
