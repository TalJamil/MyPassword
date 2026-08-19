import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import {
  createVault,
  unlockVault,
  recoverVaultWithKey,
  saveVaultData,
  rewrapVault,
} from '../utils/crypto';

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

function normalizeLoadedData(data) {
  if (Array.isArray(data)) {
    return { entries: data, folders: [], customCategories: [] };
  }
  return {
    entries: data?.entries || [],
    folders: data?.folders || [],
    customCategories: data?.customCategories || [],
  };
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

  // Creates the vault in memory only and hands back the recovery key. Nothing
  // is written until `enterVault()`, so a user who abandons the flow at the
  // recovery-key step is not left with a vault on disk whose recovery key they
  // never saved.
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

  // Commits whatever `setup()` or `recoverVault()` prepared and opens the vault.
  // Deliberately re-uses the DEK already in memory instead of unlocking again
  // from disk, which would mean a second ~600k-iteration derivation for no gain.
  const enterVault = useCallback(async () => {
    const pending = pendingSession.current;
    if (!pending) throw new Error('אין כספת ממתינה');
    if (pending.serialized) {
      await storage.write(pending.serialized, { purgeBackup: true });
    }
    dekRef.current = pending.dek;
    wrapsRef.current = pending.wraps;
    pendingSession.current = null;
    applyData(pending.data);
    setIsNewUser(false);
    setIsUnlocked(true);
    setError('');
  }, [applyData]);

  const unlock = useCallback(async (password) => {
    try {
      const raw = await storage.read();
      if (!raw) throw new Error('לא נמצא כספת');
      const result = await unlockVault(raw, password);
      const data = normalizeLoadedData(result.data);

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
      const data = normalizeLoadedData(result.data);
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
  const exportBackup = useCallback(async () => {
    if (!window.electronAPI?.exportBackup) return { ok: false, error: 'unavailable' };
    return window.electronAPI.exportBackup();
  }, []);

  // Lets the user pick a backup file and reads it back, without touching disk.
  // The caller confirms with the user before actually committing it with
  // restoreBackup() below.
  const pickBackupFile = useCallback(async () => {
    if (!window.electronAPI?.importBackup) return { ok: false, error: 'unavailable' };
    return window.electronAPI.importBackup();
  }, []);

  // Overwrites the vault on disk with an already-picked backup and drops back
  // to the lock screen. The imported file carries its own master/recovery
  // wraps and DEK — nothing currently in memory can open it, so the only sane
  // next step is to unlock it fresh like any other vault.
  const restoreBackup = useCallback(async (content) => {
    await storage.write(content);
    clearSession();
    setIsNewUser(false);
  }, [clearSession]);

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
        enterVault,
        unlock,
        recoverVault,
        lock,
        changeMasterPassword,
        exportBackup,
        pickBackupFile,
        restoreBackup,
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
