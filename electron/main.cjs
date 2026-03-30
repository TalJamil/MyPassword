const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

// Move userData to a local folder (not OneDrive) to avoid cache permission errors
const localAppData = path.join(os.homedir(), 'AppData', 'Local', 'MyPassword');
app.setPath('userData', localAppData);

const isDev = !app.isPackaged;

function getDataPath() {
  const userDataPath = app.getPath('userData');
  const dataDir = path.join(userDataPath, 'vault');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  return dataDir;
}

function getVaultFile() {
  return path.join(getDataPath(), 'vault.json');
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1000,
    height: 700,
    minWidth: 800,
    minHeight: 600,
    frame: false,
    titleBarStyle: 'hidden',
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (isDev) {
    win.loadURL('http://localhost:5173');
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  // Window controls
  ipcMain.on('window-minimize', () => win.minimize());
  ipcMain.on('window-maximize', () => {
    if (win.isMaximized()) {
      win.unmaximize();
    } else {
      win.maximize();
    }
  });
  ipcMain.on('window-close', () => win.close());
}

// IPC handlers for vault data
ipcMain.handle('vault-read', async () => {
  const file = getVaultFile();
  if (fs.existsSync(file)) {
    return fs.readFileSync(file, 'utf-8');
  }
  return null;
});

ipcMain.handle('vault-write', async (_event, data) => {
  const file = getVaultFile();
  fs.writeFileSync(file, data, 'utf-8');
  return true;
});

ipcMain.handle('vault-exists', async () => {
  return fs.existsSync(getVaultFile());
});

ipcMain.handle('pick-image', async () => {
  const result = await dialog.showOpenDialog({
    title: 'בחר תמונה לתיקייה',
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico'] }],
    properties: ['openFile'],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const filePath = result.filePaths[0];
  const ext = path.extname(filePath).slice(1).toLowerCase();
  const mimeMap = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon' };
  const mime = mimeMap[ext] || 'image/png';
  const data = fs.readFileSync(filePath);
  const base64 = data.toString('base64');
  return `data:${mime};base64,${base64}`;
});

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
