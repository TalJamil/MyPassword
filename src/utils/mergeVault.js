// Combining an imported backup with the vault that is already open.
//
// An import used to mean "overwrite vault.json with this file and go back to
// the lock screen". That is fine for moving a vault to a new machine and wrong
// for everything else: it throws away whatever was already there, and it can
// only ever work with the *file's* master password, so it has to log the user
// out. Both import modes here work on the decrypted contents instead — the
// result is re-encrypted under the keys of the vault that is already open, so
// the session survives and the user's own password keeps working.
//
// `mergeVaultData` is the interesting half. Two vaults that were once the same
// vault (exported, edited on both machines, brought back together) share ids,
// folder names and entry contents, so a naive concatenation produces a vault
// full of duplicates. The rules below are chosen so that re-importing a backup
// of the vault you are already in is a no-op.

import { toFieldList } from './entryFields';
import { parseTotp } from './totp';

// Two entries describe the same account when the site, the user and the
// password all match. Folder, notes, icons and timestamps deliberately do not
// count — those are the fields most likely to have drifted between two copies,
// and treating a re-tagged entry as new is exactly the duplicate we are trying
// to avoid.
function entryFingerprint(entry) {
  return [entry.title, entry.username, entry.password]
    .map((v) => String(v ?? '').trim().toLowerCase())
    .join('\u0000');
}

// The 2FA keys an entry carries. These are the exception to the rule above: an
// imported entry whose key exists nowhere in the open vault is kept even when
// the rest matches, because dropping it can lock the user out of that account.
function totpKeys(entry) {
  return toFieldList(entry)
    .filter((f) => f.kind === 'totp')
    .map((f) => parseTotp(f.value).secret ?? f.value.trim());
}

function folderKey(folder) {
  return String(folder.name ?? '').trim().toLowerCase();
}

// An entry whose folderId names no existing folder is invisible: no folder view
// lists it, so it is a password the user cannot find. `deleteFolder` detaches
// its entries precisely to avoid that, but an imported file carries whatever
// references it was written with, and nothing has vetted those. Both import
// modes therefore re-point unresolvable entries at the vault root.
function attachToExistingFolders(entries, folders) {
  const ids = new Set(folders.map((f) => f.id));
  return entries.map((entry) => (
    entry.folderId != null && !ids.has(entry.folderId) ? { ...entry, folderId: null } : entry
  ));
}

export function normalizeVaultData(data) {
  if (Array.isArray(data)) return { entries: data, folders: [], customCategories: [] };
  return {
    entries: data?.entries ?? [],
    folders: data?.folders ?? [],
    customCategories: data?.customCategories ?? [],
  };
}

// Replaces the open vault's contents with the file's, keeping the current
// encryption keys. The vault stays unlocked and the current master password and
// recovery key keep working — only the data changes.
export function replaceVaultData(imported) {
  const next = normalizeVaultData(imported);
  const data = { ...next, entries: attachToExistingFolders(next.entries, next.folders) };
  return {
    data,
    stats: {
      entriesAdded: next.entries.length,
      entriesSkipped: 0,
      foldersAdded: next.folders.length,
      categoriesAdded: next.customCategories.length,
      replaced: true,
    },
  };
}

export function mergeVaultData(current, imported) {
  const base = normalizeVaultData(current);
  const incoming = normalizeVaultData(imported);

  // Folders are resolved first because entries reference them by id, and an
  // imported folder can end up under a different id than it had in the file.
  const folders = [...base.folders];
  const foldersById = new Map(folders.map((f) => [f.id, f]));
  const foldersByName = new Map(folders.map((f) => [folderKey(f), f]));
  const folderIdMap = new Map();
  let foldersAdded = 0;

  for (const folder of incoming.folders) {
    // Same name means same folder, whatever the ids say — otherwise every
    // import would leave a second "עבודה" sitting next to the first.
    const existing = foldersByName.get(folderKey(folder));
    if (existing) {
      folderIdMap.set(folder.id, existing.id);
      continue;
    }
    // A colliding id with a different name is a genuinely different folder
    // that happens to share an id, so it gets a new one.
    const id = foldersById.has(folder.id) ? crypto.randomUUID() : folder.id;
    const added = { ...folder, id };
    folders.push(added);
    foldersById.set(id, added);
    foldersByName.set(folderKey(added), added);
    folderIdMap.set(folder.id, id);
    foldersAdded++;
  }

  const entries = [...base.entries];
  const entryIds = new Set(entries.map((e) => e.id));
  // fingerprint -> every 2FA key already held by an entry with that fingerprint
  const seen = new Map();
  const remember = (entry) => {
    const fingerprint = entryFingerprint(entry);
    seen.set(fingerprint, new Set([...(seen.get(fingerprint) ?? []), ...totpKeys(entry)]));
  };
  entries.forEach(remember);
  let entriesAdded = 0;
  let entriesSkipped = 0;

  for (const entry of incoming.entries) {
    // An imported entry pointing at a folder the file did not carry would
    // otherwise become invisible — it would keep a folderId that matches
    // nothing, so no folder view would list it.
    const folderId = entry.folderId ? folderIdMap.get(entry.folderId) ?? null : null;
    const candidate = { ...entry, folderId };

    const known = seen.get(entryFingerprint(candidate));
    if (known && totpKeys(candidate).every((key) => known.has(key))) {
      entriesSkipped++;
      continue;
    }

    const id = entryIds.has(candidate.id) ? crypto.randomUUID() : candidate.id;
    const added = { ...candidate, id };
    entries.push(added);
    entryIds.add(id);
    remember(added);
    entriesAdded++;
  }

  const customCategories = [...base.customCategories];
  const categoryKeys = new Set(customCategories.map((c) => c.key));
  let categoriesAdded = 0;

  for (const category of incoming.customCategories) {
    if (categoryKeys.has(category.key)) continue;
    customCategories.push(category);
    categoryKeys.add(category.key);
    categoriesAdded++;
  }

  return {
    // Applied to the merged result rather than to the imported half alone: the
    // open vault can be carrying dangling references of its own, most obviously
    // after a `replace` import of a file that had them.
    data: { entries: attachToExistingFolders(entries, folders), folders, customCategories },
    stats: { entriesAdded, entriesSkipped, foldersAdded, categoriesAdded, replaced: false },
  };
}
