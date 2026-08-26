import React, { useState } from 'react';
import { HashRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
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

function AppContent() {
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
      <Sidebar />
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
  return (
    <ThemeProvider>
      <VaultProvider>
        <ToastProvider>
          <Router>
            <TitleBar />
            <AppContent />
          </Router>
        </ToastProvider>
      </VaultProvider>
    </ThemeProvider>
  );
}
