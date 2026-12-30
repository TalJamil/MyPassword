import { describe, it, expect } from 'vitest';
import { mergeVaultData, replaceVaultData, normalizeVaultData } from '../src/utils/mergeVault.js';

const entry = (over = {}) => ({
  id: over.id ?? crypto.randomUUID(),
  title: 'Gmail',
  username: 'me@example.com',
  password: 'p@ss',
  ...over,
});

const vault = (over = {}) => ({ entries: [], folders: [], customCategories: [], ...over });

describe('normalizeVaultData', () => {
  it('accepts the pre-folders array shape', () => {
    expect(normalizeVaultData([{ id: 'a' }])).toEqual({
      entries: [{ id: 'a' }], folders: [], customCategories: [],
    });
  });

  it('fills in missing sections', () => {
    expect(normalizeVaultData({ entries: [{ id: 'a' }] })).toEqual({
      entries: [{ id: 'a' }], folders: [], customCategories: [],
    });
    expect(normalizeVaultData(null)).toEqual({ entries: [], folders: [], customCategories: [] });
  });
});

describe('replace', () => {
  it('takes the file wholesale and reports what came in', () => {
    const imported = vault({ entries: [entry({ id: 'x' })], folders: [{ id: 'f', name: 'עבודה' }] });
    const { data, stats } = replaceVaultData(imported);

    expect(data.entries).toHaveLength(1);
    expect(data.folders).toHaveLength(1);
    expect(stats).toMatchObject({ entriesAdded: 1, foldersAdded: 1, replaced: true });
  });
});

describe('merge', () => {
  it('adds what is new and keeps what was there', () => {
    const current = vault({ entries: [entry({ id: 'a', title: 'Bank' })] });
    const imported = vault({ entries: [entry({ id: 'b', title: 'Gmail' })] });

    const { data, stats } = mergeVaultData(current, imported);

    expect(data.entries.map((e) => e.title)).toEqual(['Bank', 'Gmail']);
    expect(stats).toMatchObject({ entriesAdded: 1, entriesSkipped: 0, replaced: false });
  });

  it('re-importing a backup of the same vault changes nothing', () => {
    const current = vault({
      entries: [entry({ id: 'a', title: 'Bank' }), entry({ id: 'b', title: 'Gmail' })],
      folders: [{ id: 'f1', name: 'עבודה' }],
      customCategories: [{ key: 'email', label: 'אימייל' }],
    });

    const { data, stats } = mergeVaultData(current, structuredClone(current));

    expect(data.entries).toHaveLength(2);
    expect(data.folders).toHaveLength(1);
    expect(data.customCategories).toHaveLength(1);
    expect(stats).toMatchObject({ entriesAdded: 0, entriesSkipped: 2, foldersAdded: 0, categoriesAdded: 0 });
  });

  it('treats site + user + password as the identity of an account', () => {
    const current = vault({ entries: [entry({ id: 'a', notes: 'mine', folderId: null })] });
    // Same account, edited on the other machine: different id, different notes.
    const imported = vault({ entries: [entry({ id: 'z', notes: 'theirs' })] });

    const { data, stats } = mergeVaultData(current, imported);

    expect(data.entries).toHaveLength(1);
    expect(data.entries[0].notes).toBe('mine');
    expect(stats.entriesSkipped).toBe(1);
  });

  it('ignores case and stray whitespace when spotting a duplicate', () => {
    const current = vault({ entries: [entry({ id: 'a', title: 'Gmail', username: 'Me@Example.com' })] });
    const imported = vault({ entries: [entry({ id: 'z', title: ' gmail ', username: 'me@example.com ' })] });

    expect(mergeVaultData(current, imported).stats.entriesSkipped).toBe(1);
  });

  it('keeps a genuinely different entry that happens to reuse an id', () => {
    const current = vault({ entries: [entry({ id: 'shared', title: 'Bank' })] });
    const imported = vault({ entries: [entry({ id: 'shared', title: 'Gmail' })] });

    const { data } = mergeVaultData(current, imported);

    expect(data.entries).toHaveLength(2);
    expect(new Set(data.entries.map((e) => e.id)).size).toBe(2);
  });

  it('folds a same-named folder into the existing one and re-points its entries', () => {
    const current = vault({ folders: [{ id: 'local', name: 'עבודה' }] });
    const imported = vault({
      folders: [{ id: 'remote', name: 'עבודה' }],
      entries: [entry({ id: 'x', folderId: 'remote' })],
    });

    const { data, stats } = mergeVaultData(current, imported);

    expect(data.folders).toHaveLength(1);
    expect(stats.foldersAdded).toBe(0);
    expect(data.entries[0].folderId).toBe('local');
  });

  it('brings a new folder across with its entries still attached', () => {
    const current = vault({ folders: [{ id: 'local', name: 'בית' }] });
    const imported = vault({
      folders: [{ id: 'remote', name: 'עבודה' }],
      entries: [entry({ id: 'x', folderId: 'remote' })],
    });

    const { data } = mergeVaultData(current, imported);

    expect(data.folders.map((f) => f.name)).toEqual(['בית', 'עבודה']);
    expect(data.entries[0].folderId).toBe('remote');
  });

  it('renames a colliding folder id rather than merging two different folders', () => {
    const current = vault({ folders: [{ id: 'shared', name: 'בית' }] });
    const imported = vault({
      folders: [{ id: 'shared', name: 'עבודה' }],
      entries: [entry({ id: 'x', folderId: 'shared' })],
    });

    const { data } = mergeVaultData(current, imported);

    expect(data.folders).toHaveLength(2);
    const work = data.folders.find((f) => f.name === 'עבודה');
    expect(work.id).not.toBe('shared');
    // The imported entry follows its own folder, not the local one it collided with.
    expect(data.entries[0].folderId).toBe(work.id);
  });

  it('detaches an imported entry whose folder did not travel with it', () => {
    const current = vault();
    const imported = vault({ entries: [entry({ id: 'x', folderId: 'missing' })] });

    expect(mergeVaultData(current, imported).data.entries[0].folderId).toBeNull();
  });

  it('adds unseen categories and leaves existing labels alone', () => {
    const current = vault({ customCategories: [{ key: 'email', label: 'אימייל' }] });
    const imported = vault({
      customCategories: [{ key: 'email', label: 'Email' }, { key: 'games', label: 'משחקים' }],
    });

    const { data, stats } = mergeVaultData(current, imported);

    expect(data.customCategories).toEqual([
      { key: 'email', label: 'אימייל' },
      { key: 'games', label: 'משחקים' },
    ]);
    expect(stats.categoriesAdded).toBe(1);
  });

  it('does not mutate either side', () => {
    const current = vault({ entries: [entry({ id: 'a', title: 'Bank' })], folders: [{ id: 'f', name: 'בית' }] });
    const imported = vault({ entries: [entry({ id: 'b', title: 'Gmail' })] });
    const currentSnapshot = structuredClone(current);
    const importedSnapshot = structuredClone(imported);

    mergeVaultData(current, imported);

    expect(current).toEqual(currentSnapshot);
    expect(imported).toEqual(importedSnapshot);
  });

  it('handles the pre-folders array shape on either side', () => {
    const { data } = mergeVaultData([entry({ id: 'a', title: 'Bank' })], [entry({ id: 'b', title: 'Gmail' })]);
    expect(data.entries.map((e) => e.title)).toEqual(['Bank', 'Gmail']);
  });
});

describe('merging 2FA keys', () => {
  const account = (id, ...keys) => ({
    id,
    title: 'GitHub',
    username: 'me',
    password: 'pw',
    fields: keys.map((value, i) => ({ id: `${id}-${i}`, kind: 'totp', label: '', value })),
  });
  const vault = (...entries) => ({ entries, folders: [], customCategories: [] });

  it('keeps an imported entry whose key the open vault does not have', () => {
    const { data } = mergeVaultData(vault(account('a')), vault(account('b', 'JBSWY3DPEHPK3PXP')));
    expect(data.entries).toHaveLength(2);
  });

  it('still skips a copy that adds no new key', () => {
    const current = vault(account('a', 'JBSWY3DPEHPK3PXP'));
    expect(mergeVaultData(current, vault(account('b'))).stats.entriesAdded).toBe(0);
    expect(mergeVaultData(current, vault(account('b', 'jbsw y3dp ehpk 3pxp'))).stats.entriesAdded).toBe(0);
  });
});
