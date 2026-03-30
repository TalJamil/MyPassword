import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { encryptVault, decryptVault, decryptVaultWithRecovery, generateRecoveryKey } from '../utils/crypto';

const VaultContext = createContext(null);

const AUTO_LOCK_MINUTES = 5;

const DEFAULT_CATEGORIES = [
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
  write: async (data) => {
    if (window.electronAPI) return window.electronAPI.writeVault(data);
    localStorage.setItem('vault', data);
  },
  exists: async () => {
    if (window.electronAPI) return window.electronAPI.vaultExists();
    return localStorage.getItem('vault') !== null;
  },
};

export function VaultProvider({ children }) {
  const [entries, setEntries] = useState([]);
  const [folders, setFolders] = useState([]);
  const [customCategories, setCustomCategories] = useState([]);
  const [masterPassword, setMasterPassword] = useState(null);
  const [recoveryKey, setRecoveryKey] = useState(null);
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [isNewUser, setIsNewUser] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const autoLockTimer = useRef(null);

  useEffect(() => {
    storage.exists().then((exists) => {
      setIsNewUser(!exists);
      setLoading(false);
    });
  }, []);

  // Auto-lock after inactivity
  const resetAutoLock = useCallback(() => {
    if (autoLockTimer.current) clearTimeout(autoLockTimer.current);
    if (isUnlocked) {
      autoLockTimer.current = setTimeout(() => {
        setMasterPassword(null);
        setRecoveryKey(null);
        setEntries([]);
        setFolders([]);
        setCustomCategories([]);
        setIsUnlocked(false);
        setError('');
      }, AUTO_LOCK_MINUTES * 60 * 1000);
    }
  }, [isUnlocked]);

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

  const saveVault = useCallback(async (newEntries, newFolders, password, recKey, newCustomCategories) => {
    const vaultData = { entries: newEntries, folders: newFolders, customCategories: newCustomCategories || [] };
    const encrypted = encryptVault(vaultData, password, recKey);
    await storage.write(encrypted);
  }, []);

  const setup = useCallback(async (password) => {
    const initialEntries = [];
    const initialFolders = [];
    const initialCustomCategories = [...DEFAULT_CATEGORIES];
    const recKey = generateRecoveryKey();
    setMasterPassword(password);
    setRecoveryKey(recKey);
    setEntries(initialEntries);
    setFolders(initialFolders);
    setCustomCategories(initialCustomCategories);
    await saveVault(initialEntries, initialFolders, password, recKey, initialCustomCategories);
    setError('');
    return recKey;
  }, [saveVault]);

  const unlock = useCallback(async (password) => {
    try {
      const raw = await storage.read();
      if (!raw) throw new Error('לא נמצא כספת');
      const data = decryptVault(raw, password);
      setMasterPassword(password);
      // Support both old (array) and new (object) vault formats
      if (Array.isArray(data)) {
        setEntries(data);
        setFolders([]);
        setCustomCategories([]);
      } else {
        setEntries(data.entries || []);
        setFolders(data.folders || []);
        setCustomCategories(data.customCategories || []);
      }
      setIsUnlocked(true);
      setError('');
    } catch (e) {
      setError(e.message);
      throw e;
    }
  }, []);

  const recoverVault = useCallback(async (recKey, newPassword) => {
    try {
      const raw = await storage.read();
      if (!raw) throw new Error('לא נמצא כספת');
      const data = decryptVaultWithRecovery(raw, recKey);
      const newRecKey = generateRecoveryKey();
      setMasterPassword(newPassword);
      setRecoveryKey(newRecKey);
      let restoredEntries, restoredFolders, restoredCustomCategories;
      if (Array.isArray(data)) {
        restoredEntries = data;
        restoredFolders = [];
        restoredCustomCategories = [];
      } else {
        restoredEntries = data.entries || [];
        restoredFolders = data.folders || [];
        restoredCustomCategories = data.customCategories || [];
      }
      setEntries(restoredEntries);
      setFolders(restoredFolders);
      setCustomCategories(restoredCustomCategories);
      await saveVault(restoredEntries, restoredFolders, newPassword, newRecKey, restoredCustomCategories);
      setError('');
      return newRecKey;
    } catch (e) {
      setError(e.message);
      throw e;
    }
  }, [saveVault]);

  const lock = useCallback(() => {
    setMasterPassword(null);
    setRecoveryKey(null);
    setEntries([]);
    setFolders([]);
    setCustomCategories([]);
    setIsUnlocked(false);
    setError('');
    if (autoLockTimer.current) clearTimeout(autoLockTimer.current);
  }, []);

  // Change master password (from within unlocked vault)
  const changeMasterPassword = useCallback(async (currentPassword, newPassword) => {
    try {
      const raw = await storage.read();
      if (!raw) throw new Error('לא נמצא כספת');
      // Verify current password
      const data = decryptVault(raw, currentPassword);
      // Re-encrypt with new password and new recovery key
      const newRecKey = generateRecoveryKey();
      setMasterPassword(newPassword);
      setRecoveryKey(newRecKey);
      let currentEntries, currentFolders, currentCustomCategories;
      if (Array.isArray(data)) {
        currentEntries = data;
        currentFolders = [];
        currentCustomCategories = [];
      } else {
        currentEntries = data.entries || [];
        currentFolders = data.folders || [];
        currentCustomCategories = data.customCategories || [];
      }
      await saveVault(currentEntries, currentFolders, newPassword, newRecKey, currentCustomCategories);
      setError('');
      return newRecKey;
    } catch (e) {
      throw new Error('סיסמה נוכחית שגויה');
    }
  }, [saveVault]);

  // Toggle favorite on entry
  const toggleFavorite = useCallback(async (id) => {
    const newEntries = entries.map((e) =>
      e.id === id ? { ...e, favorite: !e.favorite } : e
    );
    setEntries(newEntries);
    await saveVault(newEntries, folders, masterPassword, recoveryKey, customCategories);
  }, [entries, folders, masterPassword, recoveryKey, customCategories, saveVault]);

  // Folder operations
  const addFolder = useCallback(async (name, icon) => {
    const newFolder = { id: crypto.randomUUID(), name, icon: icon || 'folder', createdAt: Date.now() };
    const newFolders = [...folders, newFolder];
    setFolders(newFolders);
    await saveVault(entries, newFolders, masterPassword, recoveryKey, customCategories);
    return newFolder;
  }, [folders, entries, masterPassword, recoveryKey, customCategories, saveVault]);

  const updateFolder = useCallback(async (id, name, icon) => {
    const newFolders = folders.map((f) => f.id === id ? { ...f, name, icon: icon || f.icon } : f);
    setFolders(newFolders);
    await saveVault(entries, newFolders, masterPassword, recoveryKey, customCategories);
  }, [folders, entries, masterPassword, recoveryKey, customCategories, saveVault]);

  const deleteFolder = useCallback(async (id) => {
    const newFolders = folders.filter((f) => f.id !== id);
    const newEntries = entries.map((e) => e.folderId === id ? { ...e, folderId: null } : e);
    setFolders(newFolders);
    setEntries(newEntries);
    await saveVault(newEntries, newFolders, masterPassword, recoveryKey, customCategories);
  }, [folders, entries, masterPassword, recoveryKey, customCategories, saveVault]);

  // Custom category operations
  const addCustomCategory = useCallback(async (label) => {
    const key = label.trim().toLowerCase().replace(/\s+/g, '_');
    if (customCategories.some((c) => c.key === key)) return key;
    const newCats = [...customCategories, { key, label: label.trim() }];
    setCustomCategories(newCats);
    await saveVault(entries, folders, masterPassword, recoveryKey, newCats);
    return key;
  }, [customCategories, entries, folders, masterPassword, recoveryKey, saveVault]);

  const deleteCustomCategory = useCallback(async (key) => {
    const newCats = customCategories.filter((c) => c.key !== key);
    const newEntries = entries.map((e) => e.category === key ? { ...e, category: '' } : e);
    setCustomCategories(newCats);
    setEntries(newEntries);
    await saveVault(newEntries, folders, masterPassword, recoveryKey, newCats);
  }, [customCategories, entries, folders, masterPassword, recoveryKey, saveVault]);

  // Move entry to a folder (for drag & drop)
  const moveEntryToFolder = useCallback(async (entryId, folderId) => {
    const newEntries = entries.map((e) =>
      e.id === entryId ? { ...e, folderId: folderId || null } : e
    );
    setEntries(newEntries);
    await saveVault(newEntries, folders, masterPassword, recoveryKey, customCategories);
  }, [entries, folders, masterPassword, recoveryKey, customCategories, saveVault]);

  // Reorder folders (for drag & drop)
  const reorderFolders = useCallback(async (newFolders) => {
    setFolders(newFolders);
    await saveVault(entries, newFolders, masterPassword, recoveryKey, customCategories);
  }, [entries, masterPassword, recoveryKey, customCategories, saveVault]);

  // Reorder categories (for drag & drop)
  const reorderCategories = useCallback(async (newCategories) => {
    setCustomCategories(newCategories);
    await saveVault(entries, folders, masterPassword, recoveryKey, newCategories);
  }, [entries, folders, masterPassword, recoveryKey, saveVault]);

  // Entry operations
  const addEntry = useCallback(async (entry) => {
    const newEntries = [...entries, { ...entry, id: crypto.randomUUID(), createdAt: Date.now(), updatedAt: Date.now() }];
    setEntries(newEntries);
    await saveVault(newEntries, folders, masterPassword, recoveryKey, customCategories);
  }, [entries, folders, masterPassword, recoveryKey, customCategories, saveVault]);

  const updateEntry = useCallback(async (id, updatedFields) => {
    const newEntries = entries.map((e) => {
      if (e.id !== id) return e;
      // Save password history if password changed
      let passwordHistory = e.passwordHistory || [];
      if (updatedFields.password && updatedFields.password !== e.password) {
        passwordHistory = [
          { password: e.password, changedAt: Date.now() },
          ...passwordHistory,
        ].slice(0, 20);
      }
      return { ...e, ...updatedFields, passwordHistory, updatedAt: Date.now() };
    });
    setEntries(newEntries);
    await saveVault(newEntries, folders, masterPassword, recoveryKey, customCategories);
  }, [entries, folders, masterPassword, recoveryKey, customCategories, saveVault]);

  const deleteEntry = useCallback(async (id) => {
    const newEntries = entries.filter((e) => e.id !== id);
    setEntries(newEntries);
    await saveVault(newEntries, folders, masterPassword, recoveryKey, customCategories);
  }, [entries, folders, masterPassword, recoveryKey, customCategories, saveVault]);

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
        setup,
        unlock,
        recoverVault,
        lock,
        changeMasterPassword,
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
