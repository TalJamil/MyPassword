// @vitest-environment jsdom
//
// Exercises VaultContext directly, for the behaviour that has no single button
// in the UI: write ordering under concurrency, what a failed write does to
// in-memory state, and what locking actually clears.

import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act, waitFor, cleanup } from '@testing-library/react';
import { VaultProvider, useVault } from '../../src/context/VaultContext.jsx';
import { installElectronApiMock, uninstallElectronApiMock } from './electronApiMock.js';
import { unlockVault, createVault, recoverVaultWithKey } from '../../src/utils/crypto.js';

const PASSWORD = 'context-test-password';
const TIMEOUT = 120_000;

let harness;
let api;

function Probe() {
  api = useVault();
  return null;
}

// Returns the vault's recovery key, so tests can assert it still opens the file
// after whatever they do next.
async function mountUnlocked() {
  render(
    <VaultProvider>
      <Probe />
    </VaultProvider>,
  );
  await waitFor(() => expect(api.loading).toBe(false));
  let recoveryKey;
  await act(async () => { recoveryKey = await api.setup(PASSWORD); });
  await act(async () => { await api.enterVault(); });
  expect(api.isUnlocked).toBe(true);
  return recoveryKey;
}

beforeEach(() => {
  harness = installElectronApiMock();
  window.localStorage.clear();
});

afterEach(() => {
  // Testing Library only auto-registers cleanup when Vitest globals are enabled.
  cleanup();
  uninstallElectronApiMock();
  api = undefined;
});

describe('concurrent edits', () => {
  it('does not lose an edit when several are fired at once', async () => {
    await mountUnlocked();

    // Every mutation used to read `entries` out of the closure it was created
    // in, so three edits started from the same render each wrote their own
    // version of the array and only the last one survived.
    await act(async () => {
      await Promise.all([
        api.addEntry({ title: 'First' }),
        api.addEntry({ title: 'Second' }),
        api.addEntry({ title: 'Third' }),
      ]);
    });

    const opened = await unlockVault(harness.state.disk.get('vault.json'), PASSWORD);
    expect(opened.data.entries.map((e) => e.title).sort()).toEqual(['First', 'Second', 'Third']);
    expect(api.entries).toHaveLength(3);
  }, TIMEOUT);

  it('serialises mixed entry, folder and category edits', async () => {
    await mountUnlocked();

    await act(async () => {
      await Promise.all([
        api.addEntry({ title: 'E1' }),
        api.addFolder('תיקייה', '📁'),
        api.addCustomCategory('קטגוריה חדשה'),
        api.addEntry({ title: 'E2' }),
      ]);
    });

    const opened = await unlockVault(harness.state.disk.get('vault.json'), PASSWORD);
    expect(opened.data.entries).toHaveLength(2);
    expect(opened.data.folders).toHaveLength(1);
    expect(opened.data.customCategories.some((c) => c.label === 'קטגוריה חדשה')).toBe(true);
  }, TIMEOUT);

  it('keeps every save under the DEK, never re-deriving from the password', async () => {
    await mountUnlocked();

    const started = performance.now();
    await act(async () => {
      for (let i = 0; i < 15; i++) await api.addEntry({ title: `Entry ${i}` });
    });
    const perEdit = (performance.now() - started) / 15;

    // A save that re-derived the wrapping key would cost ~600ms each.
    expect(perEdit).toBeLessThan(100);
    expect(api.entries).toHaveLength(15);
  }, TIMEOUT);
});

describe('failed writes', () => {
  it('surfaces the failure, rejects the call, and does not update state', async () => {
    await mountUnlocked();
    await act(async () => { await api.addEntry({ title: 'Saved fine' }); });

    harness.state.failWrites = true;
    await act(async () => {
      await expect(api.addEntry({ title: 'Doomed' })).rejects.toThrow();
    });

    expect(api.saveError).toBeTruthy();
    expect(api.entries.map((e) => e.title)).toEqual(['Saved fine']);
  }, TIMEOUT);

  it('recovers on the next edit instead of wedging the write queue forever', async () => {
    await mountUnlocked();

    harness.state.failWrites = true;
    await act(async () => {
      await expect(api.addEntry({ title: 'Doomed' })).rejects.toThrow();
    });

    // The queue is chained; if a rejection were left on the chain, every later
    // edit would reject too.
    harness.state.failWrites = false;
    await act(async () => { await api.addEntry({ title: 'Works again' }); });

    expect(api.saveError).toBe('');
    expect(api.entries.map((e) => e.title)).toEqual(['Works again']);
    const opened = await unlockVault(harness.state.disk.get('vault.json'), PASSWORD);
    expect(opened.data.entries.map((e) => e.title)).toEqual(['Works again']);
  }, TIMEOUT);

  it('refuses to save at all when the vault is locked', async () => {
    await mountUnlocked();
    act(() => { api.lock(); });
    await act(async () => {
      await expect(api.addEntry({ title: 'While locked' })).rejects.toThrow('נעולה');
    });
  }, TIMEOUT);
});

describe('locking', () => {
  it('clears entries and keys from memory but leaves the file on disk', async () => {
    await mountUnlocked();
    await act(async () => { await api.addEntry({ title: 'Secret' }); });
    const stored = harness.state.disk.get('vault.json');

    act(() => { api.lock(); });

    expect(api.isUnlocked).toBe(false);
    expect(api.entries).toEqual([]);
    expect(api.folders).toEqual([]);
    expect(api.customCategories).toEqual([]);
    // Locking must never look like a first run — showing the setup screen here
    // once let a user overwrite their real vault with an empty one.
    expect(api.isNewUser).toBe(false);
    expect(harness.state.disk.get('vault.json')).toBe(stored);
  }, TIMEOUT);

  it('auto-locks after the inactivity timeout', async () => {
    vi.useFakeTimers();
    try {
      render(
        <VaultProvider>
          <Probe />
        </VaultProvider>,
      );
      await vi.waitFor(() => expect(api.loading).toBe(false));
      await act(async () => { await api.setup(PASSWORD); });
      await act(async () => { await api.enterVault(); });
      expect(api.isUnlocked).toBe(true);

      await act(async () => { await vi.advanceTimersByTimeAsync(4 * 60 * 1000); });
      expect(api.isUnlocked).toBe(true);

      await act(async () => { await vi.advanceTimersByTimeAsync(2 * 60 * 1000); });
      expect(api.isUnlocked).toBe(false);
      expect(api.entries).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  }, TIMEOUT);
});

describe('unlock', () => {
  it('reuses the DEK from setup rather than deriving a second time', async () => {
    render(
      <VaultProvider>
        <Probe />
      </VaultProvider>,
    );
    await waitFor(() => expect(api.loading).toBe(false));

    await act(async () => { await api.setup(PASSWORD); });
    const started = performance.now();
    await act(async () => { await api.enterVault(); });

    // Entering the vault after setup must not re-run PBKDF2 — the DEK is already
    // in memory. Doing so used to add a second ~600ms wait for no benefit.
    expect(performance.now() - started).toBeLessThan(150);
    expect(api.isUnlocked).toBe(true);
  }, TIMEOUT);

  it('reports a missing vault file distinctly', async () => {
    render(
      <VaultProvider>
        <Probe />
      </VaultProvider>,
    );
    await waitFor(() => expect(api.loading).toBe(false));
    await act(async () => {
      await expect(api.unlock(PASSWORD)).rejects.toThrow('לא נמצא כספת');
    });
  }, TIMEOUT);

  it('detects an existing vault on mount', async () => {
    await mountUnlocked();
    act(() => { api.lock(); });

    // Remount against the same "disk".
    cleanup();
    api = undefined;
    render(
      <VaultProvider>
        <Probe />
      </VaultProvider>,
    );
    await waitFor(() => expect(api.loading).toBe(false));
    expect(api.isNewUser).toBe(false);
  }, TIMEOUT);
});

describe('backup export/import', () => {
  it('exports a copy of exactly what is on disk', async () => {
    await mountUnlocked();
    await act(async () => { await api.addEntry({ title: 'Gmail' }); });

    let result;
    await act(async () => { result = await api.exportBackup(); });

    expect(result.ok).toBe(true);
    expect(harness.state.disk.get(result.filePath)).toBe(harness.state.disk.get('vault.json'));
  }, TIMEOUT);

  it('reports export as unavailable outside Electron', async () => {
    await mountUnlocked();
    delete window.electronAPI.exportBackup;

    let result;
    await act(async () => { result = await api.exportBackup(); });
    expect(result).toEqual({ ok: false, error: 'unavailable' });
  }, TIMEOUT);

  // A vault "brought from another computer" — an independent envelope under its
  // own password, the way a real imported backup is.
  const OTHER_PASSWORD = 'a-different-computers-password';
  const foreignBackup = (data) => createVault(OTHER_PASSWORD, data);

  it('reads a foreign backup with its own password, without touching the open vault', async () => {
    await mountUnlocked();
    await act(async () => { await api.addEntry({ title: 'Original' }); });
    const before = harness.state.disk.get('vault.json');

    const other = await foreignBackup({ entries: [{ id: 'x', title: 'Imported' }], folders: [], customCategories: [] });

    let imported;
    await act(async () => { imported = await api.readBackup(other.serialized, OTHER_PASSWORD); });

    expect(imported.entries[0].title).toBe('Imported');
    // Reading is inert: nothing written, nothing locked, nothing replaced.
    expect(harness.state.disk.get('vault.json')).toBe(before);
    expect(api.isUnlocked).toBe(true);
    expect(api.entries.map((e) => e.title)).toEqual(['Original']);
  }, TIMEOUT);

  it('reads a foreign backup with its recovery key just as well as its password', async () => {
    await mountUnlocked();
    const other = await foreignBackup({ entries: [{ id: 'x', title: 'Imported' }], folders: [], customCategories: [] });

    let imported;
    await act(async () => { imported = await api.readBackup(other.serialized, other.recoveryKey); });
    expect(imported.entries[0].title).toBe('Imported');
  }, TIMEOUT);

  it('rejects a wrong secret without disturbing the open vault', async () => {
    await mountUnlocked();
    await act(async () => { await api.addEntry({ title: 'Original' }); });
    const before = harness.state.disk.get('vault.json');
    const other = await foreignBackup({ entries: [], folders: [], customCategories: [] });

    await act(async () => {
      await expect(api.readBackup(other.serialized, 'not-the-password')).rejects.toThrow(/שגוי/);
    });
    expect(harness.state.disk.get('vault.json')).toBe(before);
    expect(api.isUnlocked).toBe(true);
  }, TIMEOUT);

  it('merges imported data into the open vault under the open vault\'s own keys', async () => {
    await mountUnlocked();
    await act(async () => { await api.addEntry({ title: 'Original' }); });

    const other = await foreignBackup({
      entries: [{ id: 'x', title: 'Imported', password: 'p' }],
      folders: [], customCategories: [],
    });

    let stats;
    await act(async () => {
      const imported = await api.readBackup(other.serialized, OTHER_PASSWORD);
      stats = await api.importBackupData(imported, 'merge');
    });

    expect(stats).toMatchObject({ entriesAdded: 1, entriesSkipped: 0, replaced: false });
    expect(api.entries.map((e) => e.title).sort()).toEqual(['Imported', 'Original']);
    // The vault stays open, and the file on disk is still sealed under *this*
    // vault's password — the imported file's password does not open it.
    expect(api.isUnlocked).toBe(true);
    const stored = harness.state.disk.get('vault.json');
    await expect(unlockVault(stored, PASSWORD)).resolves.toBeTruthy();
    await expect(unlockVault(stored, OTHER_PASSWORD)).rejects.toThrow();
  }, TIMEOUT);

  it('replaces the contents outright when asked, and still keeps the vault open', async () => {
    await mountUnlocked();
    await act(async () => { await api.addEntry({ title: 'Original' }); });

    const other = await foreignBackup({
      entries: [{ id: 'x', title: 'Imported', password: 'p' }],
      folders: [], customCategories: [],
    });

    let stats;
    await act(async () => {
      const imported = await api.readBackup(other.serialized, OTHER_PASSWORD);
      stats = await api.importBackupData(imported, 'replace');
    });

    expect(stats).toMatchObject({ entriesAdded: 1, replaced: true });
    expect(api.entries.map((e) => e.title)).toEqual(['Imported']);
    expect(api.isUnlocked).toBe(true);

    const reopened = await unlockVault(harness.state.disk.get('vault.json'), PASSWORD);
    expect(reopened.data.entries.map((e) => e.title)).toEqual(['Imported']);
  }, TIMEOUT);

  it('leaves the vault untouched and open when the import cannot be written', async () => {
    await mountUnlocked();
    await act(async () => { await api.addEntry({ title: 'Original', password: 'p' }); });
    const before = harness.state.disk.get('vault.json');

    const other = await foreignBackup({
      entries: [{ id: 'x', title: 'Imported', password: 'q' }], folders: [], customCategories: [],
    });

    await act(async () => {
      const imported = await api.readBackup(other.serialized, OTHER_PASSWORD);
      harness.state.failWrites = true;
      await expect(api.importBackupData(imported, 'merge')).rejects.toThrow();
    });

    // A half-applied import is the worst possible outcome: the write is what
    // fails, so nothing may reach the screen either.
    expect(harness.state.disk.get('vault.json')).toBe(before);
    expect(api.entries.map((e) => e.title)).toEqual(['Original']);
    expect(api.isUnlocked).toBe(true);
    expect(api.saveError).toBeTruthy();
  }, TIMEOUT);

  it('does not rotate this vault\'s keys — the existing recovery PDF still works', async () => {
    const recoveryKey = await mountUnlocked();
    const other = await foreignBackup({
      entries: [{ id: 'x', title: 'Imported', password: 'q' }], folders: [], customCategories: [],
    });

    for (const mode of ['merge', 'replace']) {
      await act(async () => {
        const imported = await api.readBackup(other.serialized, OTHER_PASSWORD);
        await api.importBackupData(imported, mode);
      });

      // Importing changes the contents, never the envelope. A user whose
      // recovery key stopped working after an import would have no way back in.
      const stored = harness.state.disk.get('vault.json');
      await expect(recoverVaultWithKey(stored, recoveryKey), `after ${mode}`).resolves.toBeTruthy();
      await expect(unlockVault(stored, PASSWORD), `after ${mode}`).resolves.toBeTruthy();
    }
  }, TIMEOUT);

  it('refuses to import into a locked vault', async () => {
    await mountUnlocked();
    const other = await foreignBackup({ entries: [], folders: [], customCategories: [] });
    let imported;
    await act(async () => { imported = await api.readBackup(other.serialized, OTHER_PASSWORD); });

    await act(async () => { api.lock(); });
    await act(async () => {
      await expect(api.importBackupData(imported, 'replace')).rejects.toThrow('הכספת נעולה');
    });
  }, TIMEOUT);

  it('is a no-op when re-importing a backup of the vault you are already in', async () => {
    await mountUnlocked();
    await act(async () => { await api.addEntry({ title: 'Gmail', password: 'p' }); });
    await act(async () => { await api.addFolder('עבודה'); });

    let stats;
    await act(async () => {
      const self = await api.readBackup(harness.state.disk.get('vault.json'), PASSWORD);
      stats = await api.importBackupData(self, 'merge');
    });

    expect(stats).toMatchObject({ entriesAdded: 0, entriesSkipped: 1, foldersAdded: 0 });
    expect(api.entries).toHaveLength(1);
    expect(api.folders).toHaveLength(1);
  }, TIMEOUT);

  it('reports pickBackupFile as unavailable outside Electron', async () => {
    await mountUnlocked();
    delete window.electronAPI.importBackup;

    let result;
    await act(async () => { result = await api.pickBackupFile(); });
    expect(result).toEqual({ ok: false, error: 'unavailable' });
  }, TIMEOUT);
});

describe('deletions cascade correctly', () => {
  it('detaches entries from a deleted folder instead of orphaning them', async () => {
    await mountUnlocked();
    let folder;
    await act(async () => { folder = await api.addFolder('עבודה', '📁'); });
    await act(async () => { await api.addEntry({ title: 'Inside', folderId: folder.id }); });
    await act(async () => { await api.deleteFolder(folder.id); });

    const opened = await unlockVault(harness.state.disk.get('vault.json'), PASSWORD);
    expect(opened.data.folders).toHaveLength(0);
    expect(opened.data.entries).toHaveLength(1);
    expect(opened.data.entries[0].folderId).toBeNull();
  }, TIMEOUT);

  it('clears the category from entries when the category is deleted', async () => {
    await mountUnlocked();
    let key;
    await act(async () => { key = await api.addCustomCategory('בנקאות'); });
    await act(async () => { await api.addEntry({ title: 'Bank', category: key }); });
    await act(async () => { await api.deleteCustomCategory(key); });

    const opened = await unlockVault(harness.state.disk.get('vault.json'), PASSWORD);
    expect(opened.data.customCategories.some((c) => c.key === key)).toBe(false);
    expect(opened.data.entries[0].category).toBe('');
  }, TIMEOUT);

  it('keeps a password history entry when the password changes, and not otherwise', async () => {
    await mountUnlocked();
    await act(async () => { await api.addEntry({ title: 'Rotating', password: 'first' }); });
    const id = api.entries[0].id;

    await act(async () => { await api.updateEntry(id, { title: 'Renamed only' }); });
    expect(api.entries[0].passwordHistory ?? []).toHaveLength(0);

    await act(async () => { await api.updateEntry(id, { password: 'second' }); });
    expect(api.entries[0].passwordHistory).toHaveLength(1);
    expect(api.entries[0].passwordHistory[0].password).toBe('first');

    await act(async () => { await api.updateEntry(id, { password: 'second' }); });
    expect(api.entries[0].passwordHistory).toHaveLength(1);
  }, TIMEOUT);

  it('caps password history at 20 entries', async () => {
    await mountUnlocked();
    await act(async () => { await api.addEntry({ title: 'Churn', password: 'pw-0' }); });
    const id = api.entries[0].id;
    await act(async () => {
      for (let i = 1; i <= 25; i++) await api.updateEntry(id, { password: `pw-${i}` });
    });
    expect(api.entries[0].passwordHistory).toHaveLength(20);
    expect(api.entries[0].passwordHistory[0].password).toBe('pw-24');
  }, TIMEOUT);
});
