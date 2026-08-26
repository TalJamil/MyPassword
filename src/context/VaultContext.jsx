import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import {
  createVault,
  unlockVault,
  recoverVaultWithKey,
  saveVaultData,
  rewrapVault,
  isValidRecoveryKey,
} from '../utils/crypto';
import { mergeVaultData, replaceVaultData, normalizeVaultData } from '../utils/mergeVault';

const VaultContext = createContext(null);

const AUTO_LOCK_MINUTES = 5;

export const DEFAULT_CATEGORIES = [
  { key: 'website', label: 'אתרים' },
  { key: 'app', label: 'אפליקציות' },
  { key: 'email', label: 'אימייל' },
  { key: 'finance', label: 'פיננסי' },
  { key: 'api', label: 'API' },
  { key: 'other', label: 'אחר' },
];

// Fallback for browser (dev without Electron)
const storage = {
  read: async () => {
    if (window.electronAPI) return window.electronAPI.readVault();
    return localStorage.getItem('vault');
  },
  // `purgeBackup` is set by the paths that re-wrap the vault under a new secret
  // (password change, recovery, legacy migration). The on-disk .bak is a copy of
  // the vault as wrapped under the *previous* master password, so leaving it in
  // place after a deliberate rotation would keep the old password working
  // against a file on disk.
  write: async (data, { purgeBackup = false } = {}) => {
    if (window.electronAPI) return window.electronAPI.writeVault(data, { purgeBackup });
    localStorage.setItem('vault', data);
  },
  exists: async () => {
    if (window.electronAPI) return window.electronAPI.vaultExists();
    return localStorage.getItem('vault') !== null;
  },
};

const SAVE_FAILED_MESSAGE = 'שמירת הכספת לדיסק נכשלה — השינוי לא נשמר. בדוק מקום פנוי והרשאות ונסה שוב.';

const EMPTY_VAULT = { entries: [], folders: [], customCategories: [] };

const normalizeLoadedData = normalizeVaultData;

// Reading the user's own vault off disk.
//
// A vault written before `customCategories` existed carries no such key, and the
// screens used to paper over that by rendering a hardcoded DEFAULT_CATEGORIES
// list whenever the stored one was empty. That made deleting a category
// impossible on those vaults: the chips on screen came from a constant, so
// filtering the (empty) stored array removed nothing and the category came
// straight back.
//
// Seeding here instead means the list on screen is always the list in the vault.
// The distinction that matters is absent vs. empty — an empty array is a user
// who deleted every category, and re-seeding that would resurrect all six on the
// next unlock. Only a missing key gets the defaults.
function normalizeOwnVault(data) {
  const normalized = normalizeVaultData(data);
  if (Array.isArray(data?.customCategories)) return normalized;
  return { ...normalized, customCategories: [...DEFAULT_CATEGORIES] };
}

export function VaultProvider({ children }) {
  const [entries, setEntries] = useState([]);
  const [folders, setFolders] = useState([]);
  const [customCategories, setCustomCategories] = useState([]);
  const [migrationRecoveryKey, setMigrationRecoveryKey] = useState(null);
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [isNewUser, setIsNewUser] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');

  // The keys and the current vault contents live in refs, not state, for two
  // reasons. Mutations must always compute from the newest committed data
  // rather than from whatever a component captured on its last render — two
  // quick edits reading the same stale `entries` array would otherwise make the
  // second silently drop the first. And keeping them out of the dependency
  // arrays lets every mutation callback stay referentially stable.
  const dekRef = useRef(null);
  const wrapsRef = useRef(null);
  const dataRef = useRef(EMPTY_VAULT);
  const writeQueue = useRef(Promise.resolve());
  const pendingSession = useRef(null);
  const autoLockTimer = useRef(null);

  useEffect(() => {
    let cancelled = false;
    storage.exists()
      .then((exists) => {
        if (cancelled) return;
        setIsNewUser(!exists);
      })
      .catch(() => {
        if (cancelled) return;
        // If the existence check itself fails there is no safe way to know
        // whether a vault is there, so assume there is one. Showing the setup
        // screen on a false negative would invite the user to create a new vault
        // straight over an existing one; showing the login screen can at worst
        // fail to unlock, which destroys nothing. Without this the rejection was
        // unhandled and the app sat on the loading spinner forever.
        setIsNewUser(false);
        setError('לא ניתן לגשת לקובץ הכספת. הפעל מחדש את האפליקציה.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  const applyData = useCallback((data) => {
    dataRef.current = data;
    setEntries(data.entries);
    setFolders(data.folders);
    setCustomCategories(data.customCategories);
  }, []);

  const clearSession = useCallback(() => {
    dekRef.current = null;
    wrapsRef.current = null;
    pendingSession.current = null;
    applyData(EMPTY_VAULT);
    setMigrationRecoveryKey(null);
    setIsUnlocked(false);
    setError('');
    setSaveError('');
  }, [applyData]);

  // Auto-lock after inactivity
  const resetAutoLock = useCallback(() => {
    if (autoLockTimer.current) clearTimeout(autoLockTimer.current);
    if (!isUnlocked) return;
    autoLockTimer.current = setTimeout(clearSession, AUTO_LOCK_MINUTES * 60 * 1000);
  }, [isUnlocked, clearSession]);

  useEffect(() => {
    if (!isUnlocked) return;
    resetAutoLock();
    const events = ['mousedown', 'keydown', 'mousemove', 'scroll', 'touchstart'];
    const handler = () => resetAutoLock();
    events.forEach((e) => window.addEventListener(e, handler, { passive: true }));
    return () => {
      events.forEach((e) => window.removeEventListener(e, handler));
      if (autoLockTimer.current) clearTimeout(autoLockTimer.current);
    };
  }, [isUnlocked, resetAutoLock]);

  // Every vault edit goes through here. Changes are written to disk *before*
  // they are shown, so a failed write can never leave the UI displaying an
  // entry that was never persisted, and writes are serialised through a queue
  // so concurrent edits cannot overwrite one another.
  //
  // Only the data block is re-encrypted, under the DEK already in memory — the
  // master and recovery wrappers are reused untouched, so a routine save runs no
  // password-based key derivation at all.
  const mutate = useCallback((updater) => {
    const run = writeQueue.current.then(async () => {
      if (!dekRef.current || !wrapsRef.current) throw new Error('הכספת נעולה');
      const next = { ...dataRef.current, ...updater(dataRef.current) };
      const serialized = await saveVaultData(dekRef.current, wrapsRef.current, next);
      try {
        await storage.write(serialized);
      } catch (e) {
        setSaveError(SAVE_FAILED_MESSAGE);
        throw e;
      }
      setSaveError('');
      applyData(next);
      return next;
    });
    // The queue must survive a rejected write, or one failure would wedge every
    // later edit. Callers still see the rejection through `run`.
    writeQueue.current = run.then(undefined, () => {});
    return run;
  }, [applyData]);

  // Creates the vault in memory and hands back the recovery key. The caller is
  // expected to call `commitPendingVault()` before showing that key to the user
  // — see the comment there for why the order matters.
  const setup = useCallback(async (password) => {
    const initialData = {
      entries: [],
      folders: [],
      customCategories: [...DEFAULT_CATEGORIES],
    };
    const created = await createVault(password, initialData);
    pendingSession.current = {
      dek: created.dek,
      wraps: created.wraps,
      data: initialData,
      serialized: created.serialized,
    };
    setError('');
    return created.recoveryKey;
  }, []);

  // Writes whatever `setup()` or `recoverVault()` prepared to disk, without
  // opening it yet.
  //
  // This has to happen *before* the matching recovery key is handed to the user,
  // and that ordering is the whole point of the function. When the write came
  // last instead, a user could save their recovery-key PDF and then never reach
  // the final button — the app closed, the write failed silently — and be left
  // holding a PDF for a key that exists nowhere: the vault on disk still carried
  // its previous recovery wrapper, so the brand-new key opened nothing. The
  // reverse ordering has no equivalent failure: the user has just typed the
  // master password themselves, so a vault written a few seconds before its PDF
  // is saved is always still reachable.
  const commitPendingVault = useCallback(async () => {
    const pending = pendingSession.current;
    if (!pending) throw new Error('אין כספת ממתינה');
    if (pending.committed) return;
    try {
      await storage.write(pending.serialized, { purgeBackup: true });
    } catch {
      // Whatever the filesystem said (EACCES, ENOSPC) is not something to put
      // in front of the user, and the caller must not treat this as success:
      // failing here is precisely what has to stop a recovery key from being
      // handed out for a vault that is not on disk.
      throw new Error(SAVE_FAILED_MESSAGE);
    }
    pending.committed = true;
  }, []);

  // Opens whatever `setup()` or `recoverVault()` prepared, committing it first
  // if the caller has not already. Deliberately re-uses the DEK already in
  // memory instead of unlocking again from disk, which would mean a second
  // ~600k-iteration derivation for no gain.
  const enterVault = useCallback(async () => {
    await commitPendingVault();
    const pending = pendingSession.current;
    dekRef.current = pending.dek;
    wrapsRef.current = pending.wraps;
    pendingSession.current = null;
    applyData(pending.data);
    setIsNewUser(false);
    setIsUnlocked(true);
    setError('');
  }, [applyData, commitPendingVault]);

  const unlock = useCallback(async (password) => {
    try {
      const raw = await storage.read();
      if (!raw) throw new Error('לא נמצא כספת');
      const result = await unlockVault(raw, password);
      const data = normalizeOwnVault(result.data);

      if (result.migrated) {
        // Legacy vault: upgrade to the new envelope format right now, with a
        // fresh DEK and a fresh recovery key (the old recovery key can't be
        // carried forward — we only ever saw the master password here).
        const freshDek = crypto.getRandomValues(new Uint8Array(32));
        const upgraded = await rewrapVault(freshDek, data, password);
        await storage.write(upgraded.serialized, { purgeBackup: true });
        dekRef.current = freshDek;
        wrapsRef.current = upgraded.wraps;
        setMigrationRecoveryKey(upgraded.recoveryKey);
      } else {
        dekRef.current = result.dek;
        wrapsRef.current = result.wraps;
      }

      applyData(data);
      // A successful unlock proves a vault exists. Setting this here (rather
      // than at setup time) keeps it in lockstep with isUnlocked, so the UI
      // never flips to isNewUser=false while isUnlocked is still false — which
      // would swap SetupScreen out for LoginScreen mid-flow, before the user
      // ever sees their recovery key. It is also what prevents a later lock()
      // from showing SetupScreen again, which previously risked the user
      // re-entering their password there and overwriting their real vault with
      // an empty one.
      setIsNewUser(false);
      setIsUnlocked(true);
      setError('');
    } catch (e) {
      setError(e.message);
      throw e;
    }
  }, [applyData]);

  const acknowledgeMigration = useCallback(() => {
    setMigrationRecoveryKey(null);
  }, []);

  // Unwraps the DEK with the recovery key, re-wraps it under a new master
  // password, and stages the result. The caller shows the new recovery key and
  // then calls enterVault().
  const recoverVault = useCallback(async (recKeyInput, newPassword) => {
    try {
      const raw = await storage.read();
      if (!raw) throw new Error('לא נמצא כספת');
      const result = await recoverVaultWithKey(raw, recKeyInput);
      const data = normalizeOwnVault(result.data);
      const dek = result.dek ?? crypto.getRandomValues(new Uint8Array(32));
      const rewrapped = await rewrapVault(dek, data, newPassword);
      pendingSession.current = { dek, wraps: rewrapped.wraps, data, serialized: rewrapped.serialized };
      setError('');
      return rewrapped.recoveryKey;
    } catch (e) {
      setError(e.message);
      throw e;
    }
  }, []);

  const lock = useCallback(() => {
    clearSession();
    if (autoLockTimer.current) clearTimeout(autoLockTimer.current);
  }, [clearSession]);

  // Copies the vault file as-is to a location the user picks. No decryption
  // happens here — the file is already a self-contained encrypted envelope
  // (master + recovery wraps travel with the data), so the copy alone is
  // enough to move a vault to another machine.
  //
  // Export and import are both reachable only from inside an unlocked vault.
  // Offering them on the lock screen meant anyone at the machine could hand the
  // app a file and overwrite the vault without ever proving they could open
  // either one.
  const exportBackup = useCallback(async () => {
    if (!window.electronAPI?.exportBackup) return { ok: false, error: 'unavailable' };
    return window.electronAPI.exportBackup();
  }, []);

  // Lets the user pick a backup file and reads its bytes back, without touching
  // disk or the open vault. It is still encrypted at this point — `readBackup()`
  // below is what opens it.
  const pickBackupFile = useCallback(async () => {
    if (!window.electronAPI?.importBackup) return { ok: false, error: 'unavailable' };
    return window.electronAPI.importBackup();
  }, []);

  // Decrypts a picked backup file, without touching the open vault or the disk.
  //
  // A backup is a whole encrypted envelope with its own DEK — the key material
  // in memory cannot open it — so importing its *contents* means unwrapping it
  // with the secret it was sealed under. That is usually the master password the
  // file was exported with, which on a backup from another machine is not the
  // password of the vault the user is currently sitting in. A recovery key works
  // just as well, so one field accepts either.
  const readBackup = useCallback(async (content, secret) => {
    const attempts = isValidRecoveryKey(secret)
      // A 24-character string from the recovery alphabet is a recovery key far
      // more often than it is a master password, and trying the wrong one first
      // costs a full ~600k-iteration derivation.
      ? [() => recoverVaultWithKey(content, secret), () => unlockVault(content, secret)]
      : [() => unlockVault(content, secret)];

    for (const attempt of attempts) {
      try {
        const result = await attempt();
        return normalizeLoadedData(result.data);
      } catch {
        // Fall through to the next secret interpretation.
      }
    }
    throw new Error('הסיסמה או מפתח השחזור של קובץ הגיבוי שגויים');
  }, []);

  // Writes decrypted backup contents into the vault that is already open,
  // re-encrypted under its existing DEK and wrappers. Because nothing about the
  // envelope changes, the session stays open and the user's own master password
  // and recovery key keep working — importing no longer logs anyone out.
  const importBackupData = useCallback((imported, mode) => {
    const apply = mode === 'replace' ? replaceVaultData : mergeVaultData;
    let stats = null;
    return mutate((current) => {
      const result = mode === 'replace' ? apply(imported) : apply(current, imported);
      stats = result.stats;
      return result.data;
    }).then(() => stats);
  }, [mutate]);

  // Change master password (from within an unlocked vault).
  const changeMasterPassword = useCallback(async (currentPassword, newPassword) => {
    const raw = await storage.read();
    if (!raw) throw new Error('לא נמצא כספת');

    // Verifying against the file on disk (rather than the DEK in memory) is what
    // proves the caller actually knows the current password.
    let verified;
    try {
      verified = await unlockVault(raw, currentPassword);
    } catch {
      throw new Error('סיסמה נוכחית שגויה');
    }
    if (verified.migrated) {
      throw new Error('נדרש לפתוח מחדש את הכספת לפני שינוי סיסמה');
    }

    // Re-wrap the newest in-memory data, not the copy just read from disk — an
    // edit could have landed between the two, and this write is the one that
    // wins.
    const rewrapped = await rewrapVault(verified.dek, dataRef.current, newPassword);
    await storage.write(rewrapped.serialized, { purgeBackup: true });
    dekRef.current = verified.dek;
    wrapsRef.current = rewrapped.wraps;
    setSaveError('');
    return rewrapped.recoveryKey;
  }, []);

  // ---- Entry operations ----
  const addEntry = useCallback((entry) => mutate(({ entries: prev }) => ({
    entries: [...prev, { ...entry, id: crypto.randomUUID(), createdAt: Date.now(), updatedAt: Date.now() }],
  })), [mutate]);

  const updateEntry = useCallback((id, updatedFields) => mutate(({ entries: prev }) => ({
    entries: prev.map((e) => {
      if (e.id !== id) return e;
      // Keep the previous password in history when it actually changed.
      let passwordHistory = e.passwordHistory || [];
      if (updatedFields.password && updatedFields.password !== e.password) {
        passwordHistory = [{ password: e.password, changedAt: Date.now() }, ...passwordHistory].slice(0, 20);
      }
      return { ...e, ...updatedFields, passwordHistory, updatedAt: Date.now() };
    }),
  })), [mutate]);

  const deleteEntry = useCallback((id) => mutate(({ entries: prev }) => ({
    entries: prev.filter((e) => e.id !== id),
  })), [mutate]);

  const toggleFavorite = useCallback((id) => mutate(({ entries: prev }) => ({
    entries: prev.map((e) => (e.id === id ? { ...e, favorite: !e.favorite } : e)),
  })), [mutate]);

  const moveEntryToFolder = useCallback((entryId, folderId) => mutate(({ entries: prev }) => ({
    entries: prev.map((e) => (e.id === entryId ? { ...e, folderId: folderId || null } : e)),
  })), [mutate]);

  // ---- Folder operations ----
  const addFolder = useCallback(async (name, icon) => {
    const newFolder = { id: crypto.randomUUID(), name, icon: icon || 'folder', createdAt: Date.now() };
    await mutate(({ folders: prev }) => ({ folders: [...prev, newFolder] }));
    return newFolder;
  }, [mutate]);

  const updateFolder = useCallback((id, name, icon) => mutate(({ folders: prev }) => ({
    folders: prev.map((f) => (f.id === id ? { ...f, name, icon: icon || f.icon } : f)),
  })), [mutate]);

  const deleteFolder = useCallback((id) => mutate(({ folders: prevFolders, entries: prevEntries }) => ({
    folders: prevFolders.filter((f) => f.id !== id),
    entries: prevEntries.map((e) => (e.folderId === id ? { ...e, folderId: null } : e)),
  })), [mutate]);

  const reorderFolders = useCallback((newFolders) => mutate(() => ({ folders: newFolders })), [mutate]);

  // ---- Custom category operations ----
  const addCustomCategory = useCallback(async (label) => {
    const key = label.trim().toLowerCase().replace(/\s+/g, '_');
    if (dataRef.current.customCategories.some((c) => c.key === key)) return key;
    await mutate(({ customCategories: prev }) => ({
      customCategories: [...prev, { key, label: label.trim() }],
    }));
    return key;
  }, [mutate]);

  const deleteCustomCategory = useCallback((key) => mutate(({ customCategories: prev, entries: prevEntries }) => ({
    customCategories: prev.filter((c) => c.key !== key),
    entries: prevEntries.map((e) => (e.category === key ? { ...e, category: '' } : e)),
  })), [mutate]);

  const reorderCategories = useCallback((newCategories) => mutate(() => ({
    customCategories: newCategories,
  })), [mutate]);

  return (
    <VaultContext.Provider
      value={{
        entries,
        folders,
        customCategories,
        isUnlocked,
        isNewUser,
        loading,
        error,
        saveError,
        dismissSaveError: () => setSaveError(''),
        migrationRecoveryKey,
        acknowledgeMigration,
        setup,
        commitPendingVault,
        enterVault,
        unlock,
        recoverVault,
        lock,
        changeMasterPassword,
        exportBackup,
        pickBackupFile,
        readBackup,
        importBackupData,
        toggleFavorite,
        addFolder,
        updateFolder,
        deleteFolder,
        addCustomCategory,
        deleteCustomCategory,
        moveEntryToFolder,
        reorderFolders,
        reorderCategories,
        addEntry,
        updateEntry,
        deleteEntry,
      }}
    >
      {children}
    </VaultContext.Provider>
  );
}

export function useVault() {
  const ctx = useContext(VaultContext);
  if (!ctx) throw new Error('useVault must be used within VaultProvider');
  return ctx;
}
