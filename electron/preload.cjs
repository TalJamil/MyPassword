const { contextBridge, ipcRenderer } = require('electron');

// The renderer only ever sees these functions — never `ipcRenderer` itself, and
// never a channel name it can choose. Each one maps to a single fixed channel.
contextBridge.exposeInMainWorld('electronAPI', {
  // Vault storage
  readVault: () => ipcRenderer.invoke('vault-read'),
  writeVault: (data, options) => ipcRenderer.invoke('vault-write', data, options),
  vaultExists: () => ipcRenderer.invoke('vault-exists'),

  // Backup export / import
  exportBackup: () => ipcRenderer.invoke('backup-export'),
  importBackup: () => ipcRenderer.invoke('backup-import'),

  // Image picker
  pickImage: () => ipcRenderer.invoke('pick-image'),

  // 2FA setup QR code, from 'screen' or 'image'
  scanQr: (source) => ipcRenderer.invoke('scan-qr', source),

  // Clipboard. Goes through the main process because the renderer's own
  // navigator.clipboard is refused by the permission handler.
  copySecret: (text, clearAfterMs) => ipcRenderer.invoke('clipboard-copy', text, clearAfterMs),

  // Document attachments (PDF / Word / text / images stored inside an entry)
  pickDocuments: () => ipcRenderer.invoke('pick-documents'),
  saveAttachment: (attachment) => ipcRenderer.invoke('attachment-save', attachment),

  // Recovery-key PDF
  saveRecoveryPdf: (recoveryKey) => ipcRenderer.invoke('recovery-pdf-save', recoveryKey),
  loadRecoveryPdf: () => ipcRenderer.invoke('recovery-pdf-load'),
  revealInFolder: (filePath) => ipcRenderer.invoke('reveal-in-folder', filePath),

  // Window controls
  minimize: () => ipcRenderer.send('window-minimize'),
  maximize: () => ipcRenderer.send('window-maximize'),
  close: () => ipcRenderer.send('window-close'),
});
