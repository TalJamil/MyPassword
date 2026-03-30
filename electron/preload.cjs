const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // Vault operations
  readVault: () => ipcRenderer.invoke('vault-read'),
  writeVault: (data) => ipcRenderer.invoke('vault-write', data),
  vaultExists: () => ipcRenderer.invoke('vault-exists'),

  // Image picker
  pickImage: () => ipcRenderer.invoke('pick-image'),

  // Window controls
  minimize: () => ipcRenderer.send('window-minimize'),
  maximize: () => ipcRenderer.send('window-maximize'),
  close: () => ipcRenderer.send('window-close'),
});
