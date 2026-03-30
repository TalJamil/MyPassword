import React, { useState, useEffect } from 'react';
import { HashRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import TitleBar from './components/TitleBar';
import Sidebar from './components/Sidebar';
import LoginScreen from './pages/LoginScreen';
import SetupScreen from './pages/SetupScreen';
import RecoveryScreen from './pages/RecoveryScreen';
import VaultList from './pages/VaultList';
import AddEntry from './pages/AddEntry';
import PasswordGenerator from './pages/PasswordGenerator';
import ChangePassword from './pages/ChangePassword';
import SecurityDashboard from './pages/SecurityDashboard';
import { VaultProvider, useVault } from './context/VaultContext';
import { ThemeProvider } from './context/ThemeContext';

function AppContent() {
  const { isUnlocked, isNewUser, loading } = useVault();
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

  return (
    <div className="app-layout">
      <Sidebar />
      <main className="app-main">
        <Routes>
          <Route path="/" element={<VaultList />} />
          <Route path="/add" element={<AddEntry />} />
          <Route path="/edit/:id" element={<AddEntry />} />
          <Route path="/generator" element={<PasswordGenerator />} />
          <Route path="/security" element={<SecurityDashboard />} />
          <Route path="/change-password" element={<ChangePassword />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <VaultProvider>
        <Router>
          <TitleBar />
          <AppContent />
        </Router>
      </VaultProvider>
    </ThemeProvider>
  );
}
