const { app, BrowserWindow, ipcMain, dialog, shell, Menu, session } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const {
  isValidRecoveryKey,
  formatRecoveryKey,
  embedRecoveryKey,
  extractRecoveryKey,
  isPdf,
  buildRecoveryDocumentHtml,
} = require('./recoveryPdf.cjs');

// Move userData to a local folder (not OneDrive) to avoid cache permission errors
const localAppData = path.join(os.homedir(), 'AppData', 'Local', 'MyPassword');
app.setPath('userData', localAppData);

const isDev = !app.isPackaged;
const DEV_URL = 'http://localhost:5173';

// Two copies of the app writing the same vault file would race each other and
// could lose entries, so a second launch just focuses the window that exists.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}

let mainWindow = null;

function getDataPath() {
  const dataDir = path.join(app.getPath('userData'), 'vault');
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
    show: false,
    backgroundColor: '#0f1117',
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      spellcheck: false,
      // DevTools in a packaged password manager is a free memory dump of every
      // decrypted secret currently on screen. Dev builds keep it.
      devTools: isDev,
    },
  });

  win.once('ready-to-show', () => win.show());

  if (isDev) {
    win.loadURL(DEV_URL);
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow = win;
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  return win;
}

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

// ---------------------------------------------------------------------------
// Navigation hardening
//
// The vault stores user-supplied URLs and renders them as links. Without these
// guards a click would either navigate the application window itself to a
// remote page, or open that page in a brand-new Electron window — in both cases
// running untrusted web content inside the app's own process tree, alongside
// the decrypted vault. Instead: the app window can never leave its own origin,
// and outbound links are handed to the OS browser.
// ---------------------------------------------------------------------------
function isSafeExternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

function isInternalUrl(rawUrl) {
  if (isDev && rawUrl.startsWith(DEV_URL)) return true;
  return rawUrl.startsWith('file://');
}

app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  contents.on('will-navigate', (event, url) => {
    if (isInternalUrl(url)) return;
    event.preventDefault();
    if (isSafeExternalUrl(url)) shell.openExternal(url);
  });

  // Nothing in this app needs a camera, a microphone, notifications or the
  // user's location. Denying by default means a compromised renderer cannot
  // ask for them either.
  contents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));

  contents.on('will-attach-webview', (event) => event.preventDefault());
});

// ---------------------------------------------------------------------------
// Vault storage
// ---------------------------------------------------------------------------
ipcMain.handle('vault-read', async () => {
  const file = getVaultFile();
  if (!fs.existsSync(file)) return null;
  return fs.readFileSync(file, 'utf-8');
});

// Writes are atomic: a temp file is fsync'd and then renamed over the real one.
// If the process dies mid-write (crash, forced quit, power loss) the previous
// vault.json is left untouched rather than truncated — which would otherwise
// make a *correct* master password fail to decrypt on the next launch.
//
// `purgeBackup` is passed by the re-keying paths (password change, recovery,
// format migration). The .bak copy is a snapshot of the vault as it was wrapped
// under the *previous* master password, so keeping it after a deliberate
// password rotation would leave the old password still able to open a file on
// disk — defeating the point of rotating.
ipcMain.handle('vault-write', async (_event, data, options) => {
  if (typeof data !== 'string' || data.length === 0) {
    throw new Error('vault-write: expected a non-empty string');
  }
  const purgeBackup = Boolean(options && options.purgeBackup);
  const file = getVaultFile();
  const tmpFile = `${file}.tmp`;
  const bakFile = `${file}.bak`;

  const fd = fs.openSync(tmpFile, 'w');
  try {
    fs.writeFileSync(fd, data, 'utf-8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }

  if (fs.existsSync(file) && !purgeBackup) {
    fs.copyFileSync(file, bakFile);
  }
  fs.renameSync(tmpFile, file);

  if (purgeBackup && fs.existsSync(bakFile)) {
    fs.rmSync(bakFile, { force: true });
  }
  return true;
});

ipcMain.handle('vault-exists', async () => fs.existsSync(getVaultFile()));

// ---------------------------------------------------------------------------
// Backup export / import
//
// The vault file on disk is already a self-contained encrypted envelope — the
// master-password and recovery-key wraps travel with the data, so copying it
// as-is is enough to move a vault to another machine. Nothing here decrypts or
// re-encrypts anything; export is a plain file copy, and import only reads the
// chosen file back — committing it to vault.json goes through the same
// vault-write handler (and its .bak safety net) as every other save.
// ---------------------------------------------------------------------------
function defaultBackupName() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `MyPassword-Backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.mpbackup`;
}

ipcMain.handle('backup-export', async () => {
  const file = getVaultFile();
  if (!fs.existsSync(file)) return { ok: false, error: 'no-vault' };

  const result = await dialog.showSaveDialog(mainWindow ?? undefined, {
    title: 'שמור גיבוי כספת',
    defaultPath: path.join(app.getPath('documents'), defaultBackupName()),
    filters: [{ name: 'MyPassword Backup', extensions: ['mpbackup'] }],
    properties: ['createDirectory', 'showOverwriteConfirmation'],
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };

  try {
    fs.copyFileSync(file, result.filePath);
    return { ok: true, filePath: result.filePath };
  } catch (err) {
    return { ok: false, error: 'write-failed', detail: String(err && err.message) };
  }
});

ipcMain.handle('backup-import', async () => {
  const result = await dialog.showOpenDialog(mainWindow ?? undefined, {
    title: 'בחר קובץ גיבוי לייבוא',
    filters: [{ name: 'MyPassword Backup', extensions: ['mpbackup', 'json'] }],
    properties: ['openFile'],
  });
  if (result.canceled || result.filePaths.length === 0) return { ok: false, canceled: true };

  let raw;
  try {
    raw = fs.readFileSync(result.filePaths[0], 'utf-8');
  } catch {
    return { ok: false, error: 'read-failed' };
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'invalid-file' };
  }
  // The full crypto envelope is validated for real when the renderer next tries
  // to unlock it with a password or recovery key; this only rules out a file
  // that is obviously not a vault at all, before it gets anywhere near disk.
  const looksLikeVault = parsed && typeof parsed === 'object' && 'data' in parsed;
  if (!looksLikeVault) return { ok: false, error: 'invalid-file' };

  return { ok: true, content: raw, fileName: path.basename(result.filePaths[0]) };
});

// ---------------------------------------------------------------------------
// Image picker
// ---------------------------------------------------------------------------
const MAX_ICON_BYTES = 2 * 1024 * 1024;
const IMAGE_MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  ico: 'image/x-icon',
};

ipcMain.handle('pick-image', async () => {
  const result = await dialog.showOpenDialog(mainWindow ?? undefined, {
    title: 'בחר תמונה',
    filters: [{ name: 'Images', extensions: Object.keys(IMAGE_MIME) }],
    properties: ['openFile'],
  });
  if (result.canceled || result.filePaths.length === 0) return null;

  const filePath = result.filePaths[0];
  const ext = path.extname(filePath).slice(1).toLowerCase();
  const mime = IMAGE_MIME[ext];
  // Icons are inlined into the encrypted vault as data URLs, so an unbounded
  // file here would bloat every subsequent save (and the base64 of a 50 MB
  // image would have to be re-encrypted on each edit). SVG is excluded on
  // purpose: it is a script-bearing document format, not just pixels.
  if (!mime) return { error: 'unsupported' };

  const { size } = fs.statSync(filePath);
  if (size > MAX_ICON_BYTES) return { error: 'too-large' };

  const base64 = fs.readFileSync(filePath).toString('base64');
  return { dataUrl: `data:${mime};base64,${base64}` };
});

// ---------------------------------------------------------------------------
// Recovery-key PDF
// ---------------------------------------------------------------------------
const PDF_FILTERS = [{ name: 'PDF', extensions: ['pdf'] }];

function defaultPdfName() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `MyPassword-Recovery-Key-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.pdf`;
}

async function renderRecoveryPdf(recoveryKey) {
  const html = buildRecoveryDocumentHtml({ recoveryKey, createdAt: new Date() });

  // Rendered in a throwaway hidden window with JavaScript switched off. The
  // page is static markup with no external references, and it is handed over as
  // a data: URL rather than a temp file so the plaintext key is never written
  // anywhere except the PDF the user chose to save.
  const worker = new BrowserWindow({
    show: false,
    webPreferences: {
      offscreen: true,
      javascript: false,
      images: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      devTools: false,
      spellcheck: false,
    },
  });

  try {
    await worker.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    const pdf = await worker.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      margins: { marginType: 'none' },
    });
    return embedRecoveryKey(pdf, recoveryKey);
  } finally {
    if (!worker.isDestroyed()) worker.destroy();
  }
}

ipcMain.handle('recovery-pdf-save', async (_event, recoveryKey) => {
  // The renderer is the only caller, but validating here keeps anything that is
  // not a well-formed recovery key out of the PDF template entirely.
  if (!isValidRecoveryKey(recoveryKey)) return { ok: false, error: 'invalid-key' };

  const result = await dialog.showSaveDialog(mainWindow ?? undefined, {
    title: 'שמור את מפתח השחזור',
    defaultPath: path.join(app.getPath('documents'), defaultPdfName()),
    filters: PDF_FILTERS,
    properties: ['createDirectory', 'showOverwriteConfirmation'],
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };

  try {
    const pdf = await renderRecoveryPdf(formatRecoveryKey(recoveryKey));
    fs.writeFileSync(result.filePath, pdf);
    return { ok: true, filePath: result.filePath };
  } catch (err) {
    return { ok: false, error: 'write-failed', detail: String(err && err.message) };
  }
});

ipcMain.handle('recovery-pdf-load', async () => {
  const result = await dialog.showOpenDialog(mainWindow ?? undefined, {
    title: 'בחר את קובץ מפתח השחזור',
    filters: PDF_FILTERS,
    properties: ['openFile'],
  });
  if (result.canceled || result.filePaths.length === 0) return { ok: false, canceled: true };

  try {
    const buffer = fs.readFileSync(result.filePaths[0]);
    if (!isPdf(buffer)) return { ok: false, error: 'not-a-pdf' };
    const recoveryKey = extractRecoveryKey(buffer);
    if (!recoveryKey) return { ok: false, error: 'no-key-in-pdf' };
    return { ok: true, recoveryKey, fileName: path.basename(result.filePaths[0]) };
  } catch (err) {
    return { ok: false, error: 'read-failed', detail: String(err && err.message) };
  }
});

ipcMain.handle('reveal-in-folder', async (_event, filePath) => {
  if (typeof filePath !== 'string' || !fs.existsSync(filePath)) return false;
  shell.showItemInFolder(filePath);
  return true;
});

// ---------------------------------------------------------------------------
// Window controls — registered once; act on whichever window is currently open.
// ---------------------------------------------------------------------------
ipcMain.on('window-minimize', () => mainWindow?.minimize());
ipcMain.on('window-maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow.maximize();
  }
});
ipcMain.on('window-close', () => mainWindow?.close());

app.whenReady().then(() => {
  // The default application menu carries accelerators (Ctrl+Shift+I, Ctrl+R,
  // view-source) that this frameless window has no use for.
  Menu.setApplicationMenu(null);

  // This app is entirely offline: every asset ships inside the bundle and no
  // feature talks to a network. So any outbound request at all is, by
  // definition, either a bug or an exfiltration attempt — and the vault is
  // decrypted in this process. The page's own CSP (index.html) is the primary
  // control; this is the backstop that holds even if that markup is replaced.
  //
  // Only remote transports are blocked, not every unknown scheme, so Chromium's
  // internal schemes (devtools:, chrome:, blob:, data:, file:) keep working.
  const REMOTE_SCHEMES = ['http:', 'https:', 'ws:', 'wss:', 'ftp:'];
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    let scheme;
    try {
      scheme = new URL(details.url).protocol;
    } catch {
      callback({ cancel: false });
      return;
    }
    if (!REMOTE_SCHEMES.includes(scheme)) {
      callback({ cancel: false });
      return;
    }
    const isDevServer = isDev && /^(http|ws)s?:\/\/localhost:5173(\/|$)/.test(details.url);
    callback({ cancel: !isDevServer });
  });

  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
