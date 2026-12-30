import React, { useCallback, useEffect, useState } from 'react';
import { HashRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AlertTriangle, X } from 'lucide-react';
import TitleBar from './components/TitleBar';
import Sidebar from './components/Sidebar';
import LoginScreen from './pages/LoginScreen';
import SetupScreen from './pages/SetupScreen';
import RecoveryScreen from './pages/RecoveryScreen';
import VaultUpgraded from './pages/VaultUpgraded';
import VaultList from './pages/VaultList';
import AddEntry from './pages/AddEntry';
import PasswordGenerator from './pages/PasswordGenerator';
import ChangePassword from './pages/ChangePassword';
import SecurityDashboard from './pages/SecurityDashboard';
import BackupRestore from './pages/BackupRestore';
import { VaultProvider, useVault } from './context/VaultContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';

function AppContent({ menuOpen, onCloseMenu }) {
  const {
    isUnlocked,
    isNewUser,
    loading,
    migrationRecoveryKey,
    acknowledgeMigration,
    saveError,
    dismissSaveError,
  } = useVault();
  const [showRecovery, setShowRecovery] = useState(false);
  const location = useLocation();

  // The drawer has done its job once it took the user somewhere, and it must
  // not still be open when the vault is unlocked again.
  useEffect(() => { onCloseMenu(); }, [location, isUnlocked, onCloseMenu]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (e) => {
      // Inside a text box Escape cancels the folder being named.
      if (e.key === 'Escape' && e.target.tagName !== 'INPUT') onCloseMenu();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen, onCloseMenu]);

  if (loading) {
    return (
      <div className="app-loading">
        <div className="spinner" />
      </div>
    );
  }

  if (!isUnlocked) {
    if (isNewUser) return <SetupScreen />;
    if (showRecovery) return <RecoveryScreen onBack={() => setShowRecovery(false)} />;
    return <LoginScreen onRecovery={() => setShowRecovery(true)} />;
  }

  if (migrationRecoveryKey) {
    return <VaultUpgraded recoveryKey={migrationRecoveryKey} onContinue={acknowledgeMigration} />;
  }

  return (
    <div className="app-layout">
      <Sidebar open={menuOpen} />
      {menuOpen && <div className="sidebar-backdrop" onClick={onCloseMenu} />}
      <main className="app-main">
        {/* A failed write means the vault on disk no longer matches what the user
            just did. That is the one failure in this app that must never be
            silent, so it is surfaced at the top level rather than per-screen. */}
        {saveError && (
          <div className="save-error-banner" role="alert">
            <AlertTriangle size={18} />
            <span>{saveError}</span>
            <button onClick={dismissSaveError} aria-label="סגור">
              <X size={16} />
            </button>
          </div>
        )}
        <Routes>
          <Route path="/" element={<VaultList />} />
          <Route path="/add" element={<AddEntry />} />
          <Route path="/edit/:id" element={<AddEntry />} />
          <Route path="/generator" element={<PasswordGenerator />} />
          <Route path="/security" element={<SecurityDashboard />} />
          <Route path="/change-password" element={<ChangePassword />} />
          <Route path="/backup" element={<BackupRestore />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}

export default function App() {
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);

  return (
    <ThemeProvider>
      <VaultProvider>
        <ToastProvider>
          <Router>
            <TitleBar menuOpen={menuOpen} onToggleMenu={() => setMenuOpen((open) => !open)} />
            <AppContent menuOpen={menuOpen} onCloseMenu={closeMenu} />
          </Router>
        </ToastProvider>
      </VaultProvider>
    </ThemeProvider>
  );
}
