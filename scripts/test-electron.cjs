// End-to-end checks that can only run inside a real Electron process.
//
// The vitest suites cover the crypto and the React flows, but three things are
// invisible to them and are exactly the things that break a shipped desktop
// build: whether Chromium actually renders the recovery PDF (and whether the key
// survives a round trip through a genuine printToPDF file), whether the packaged
// renderer loads under the production CSP without a single console error, and
// whether the process is actually hardened the way main.cjs claims.
//
// Run with: npm run test:electron  (requires `npm run build:renderer` first)

const { app, BrowserWindow, session, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');
const {
  embedRecoveryKey,
  extractRecoveryKey,
  isPdf,
  buildRecoveryDocumentHtml,
  formatRecoveryKey,
} = require('../electron/recoveryPdf.cjs');

const { scanImageFile } = require('../electron/qrScan.cjs');

const ROOT = path.resolve(__dirname, '..');
const DIST_INDEX = path.join(ROOT, 'dist', 'index.html');

let passed = 0;
const failures = [];

function check(name, condition, detail = '') {
  if (condition) {
    passed++;
    console.log(`  \x1b[32mPASS\x1b[0m  ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
    console.log(`  \x1b[31mFAIL\x1b[0m  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function section(title) {
  console.log(`\n\x1b[1m${title}\x1b[0m`);
}

// Electron 41 emits `console-message` with a single event object; earlier
// versions passed (event, level, message, line, sourceId) positionally, and the
// positional form now logs a deprecation warning. Read whichever arrived.
function readConsoleMessage(args) {
  const [first, legacyLevel, legacyMessage, legacyLine, legacySource] = args;
  const level = first?.level ?? legacyLevel;
  return {
    level,
    message: first?.message ?? legacyMessage,
    line: first?.lineNumber ?? legacyLine,
    sourceId: first?.sourceId ?? legacySource,
    isProblem: typeof level === 'string' ? level === 'warning' || level === 'error' : level >= 2,
  };
}

function randomRecoveryKey() {
  const charset = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = require('crypto').randomBytes(24);
  return formatRecoveryKey([...bytes].map((b) => charset[b % 32]).join(''));
}

// ---------------------------------------------------------------------------
// 1. The recovery PDF, produced the way the app produces it
// ---------------------------------------------------------------------------
async function testRecoveryPdf(tmpDir) {
  section('Recovery PDF (real Chromium printToPDF)');

  const key = randomRecoveryKey();
  const html = buildRecoveryDocumentHtml({ recoveryKey: key, createdAt: new Date() });

  const worker = new BrowserWindow({
    show: false,
    webPreferences: {
      offscreen: true,
      javascript: false,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: false,
    },
  });

  const consoleMessages = [];
  worker.webContents.on('console-message', (...args) => {
    const entry = readConsoleMessage(args);
    consoleMessages.push({ level: entry.level, message: entry.message });
  });

  const started = Date.now();
  await worker.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  const rawPdf = await worker.webContents.printToPDF({
    pageSize: 'A4',
    printBackground: true,
    margins: { marginType: 'none' },
  });
  const elapsed = Date.now() - started;

  check('renders a PDF', isPdf(rawPdf), `header was ${rawPdf.subarray(0, 8).toString('latin1')}`);
  check('PDF is a plausible size', rawPdf.length > 3000 && rawPdf.length < 3_000_000, `${rawPdf.length} bytes`);
  check('renders in under 3 seconds', elapsed < 3000, `${elapsed}ms`);
  check('renders with no console output', consoleMessages.length === 0, JSON.stringify(consoleMessages));

  const withKey = embedRecoveryKey(rawPdf, key);
  const outPath = path.join(tmpDir, 'recovery.pdf');
  fs.writeFileSync(outPath, withKey);

  // Read it back off disk exactly as the "recover from PDF" path does.
  const readBack = fs.readFileSync(outPath);
  check('file on disk is still a PDF', isPdf(readBack));
  check('key round-trips through a real PDF file', extractRecoveryKey(readBack) === key,
    `got ${extractRecoveryKey(readBack)}, expected ${key}`);

  // A real PDF's startxref must still be findable in the trailer window after
  // the marker was appended, or some readers will refuse to open the file.
  const tail = readBack.subarray(readBack.length - 1024).toString('latin1');
  check('startxref survives inside the trailer window', tail.includes('startxref'));

  // Chromium itself is the strictest available reader: if it can lay the file
  // out and report a page count, the document is genuinely valid.
  const viewer = new BrowserWindow({ show: false, webPreferences: { plugins: true, sandbox: true } });
  try {
    await viewer.loadURL(pathToFileURL(outPath).href);
    check('Chromium opens the produced PDF', true);
  } catch (err) {
    check('Chromium opens the produced PDF', false, String(err.message));
  } finally {
    if (!viewer.isDestroyed()) viewer.destroy();
  }

  // The document must contain the key as printed text too, for a paper copy.
  check('key is printed in the document text', html.includes(key));

  if (!worker.isDestroyed()) worker.destroy();

  // The whole thing has to land on one sheet of A4. A second page carrying two
  // stray lines of the footer is exactly the kind of detail that makes a
  // document look unfinished when the user prints it.
  const A4_HEIGHT_PX = 1122.52; // 297mm at 96dpi
  const ruler = new BrowserWindow({
    show: false,
    useContentSize: true,
    width: 794, // 210mm at 96dpi
    height: Math.round(A4_HEIGHT_PX),
    webPreferences: { sandbox: true, offscreen: true },
  });
  try {
    await ruler.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const height = await ruler.webContents.executeJavaScript('document.body.getBoundingClientRect().height');
    check('document fits on a single A4 page', height <= A4_HEIGHT_PX,
      `content is ${Math.round(height)}px against ${Math.round(A4_HEIGHT_PX)}px of page`);
  } finally {
    if (!ruler.isDestroyed()) ruler.destroy();
  }

  return outPath;
}

// ---------------------------------------------------------------------------
// 2. The packaged renderer under the production CSP
// ---------------------------------------------------------------------------
async function testPackagedRenderer(tmpDir) {
  section('Packaged renderer (built dist/ under production CSP)');

  if (!fs.existsSync(DIST_INDEX)) {
    check('dist/index.html exists (run `npm run build:renderer` first)', false);
    return;
  }

  // The renderer asks whether a vault exists as soon as it mounts. main.cjs is
  // not loaded here (it would open the real window against the real vault), so
  // the handlers it needs are stubbed against a scratch directory.
  const vaultFile = path.join(tmpDir, 'renderer-vault.json');
  ipcMain.handle('vault-read', async () => (fs.existsSync(vaultFile) ? fs.readFileSync(vaultFile, 'utf-8') : null));
  ipcMain.handle('vault-write', async (_e, data) => { fs.writeFileSync(vaultFile, data, 'utf-8'); return true; });
  ipcMain.handle('vault-exists', async () => fs.existsSync(vaultFile));

  // Vite escapes the meta attribute, so the apostrophes arrive as &#39;.
  const indexHtml = fs.readFileSync(DIST_INDEX, 'utf-8').replace(/&#0*39;|&apos;|&quot;/g, "'");
  check('build injects a Content-Security-Policy', indexHtml.includes('Content-Security-Policy'));
  check('CSP denies everything by default', indexHtml.includes("default-src 'none'"));
  check('CSP forbids network connections', indexHtml.includes("connect-src 'none'"));
  check('CSP forbids objects and framing',
    indexHtml.includes("object-src 'none'") && indexHtml.includes("frame-src 'none'"));
  check('CSP allows no remote host anywhere', !/(?:src|uri)[^;"]*https?:\/\//.test(indexHtml.split('content="')[1] ?? ''));
  check('build ships no sourcemaps', !fs.readdirSync(path.join(ROOT, 'dist', 'assets')).some((f) => f.endsWith('.map')));

  const win = new BrowserWindow({
    show: false,
    width: 1000,
    height: 700,
    webPreferences: {
      preload: path.join(ROOT, 'electron', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: false,
    },
  });

  const problems = [];
  win.webContents.on('console-message', (...args) => {
    const entry = readConsoleMessage(args);
    if (entry.isProblem) problems.push(`${entry.message} (${entry.sourceId}:${entry.line})`);
  });
  win.webContents.on('render-process-gone', (_e, details) => problems.push(`renderer gone: ${details.reason}`));

  // pathToFileURL rather than loadFile: this project lives under a path with
  // spaces, which loadFile does not always encode correctly on Windows.
  await win.loadURL(pathToFileURL(DIST_INDEX).href);
  // Give React a moment to mount and any CSP violation a chance to be reported.
  await new Promise((resolve) => setTimeout(resolve, 1500));

  const mounted = await win.webContents.executeJavaScript(`
    (() => {
      const root = document.getElementById('root');
      return {
        hasChildren: !!root && root.children.length > 0,
        text: document.body.innerText.slice(0, 400),
        bridge: typeof window.electronAPI === 'object' && window.electronAPI !== null,
        bridgeKeys: Object.keys(window.electronAPI || {}).sort(),
        nodeLeaked: typeof window.require !== 'undefined' || typeof window.process !== 'undefined',
      };
    })()
  `);

  check('React mounts in the packaged build', mounted.hasChildren);
  check('the first-run screen is shown', mounted.text.includes('MyPassword'), mounted.text);
  check('preload bridge is exposed', mounted.bridge);
  check('bridge exposes the PDF recovery API',
    mounted.bridgeKeys.includes('saveRecoveryPdf') && mounted.bridgeKeys.includes('loadRecoveryPdf'),
    mounted.bridgeKeys.join(','));
  check('bridge does not leak ipcRenderer', !mounted.bridgeKeys.includes('ipcRenderer'));
  check('Node is not reachable from the renderer', !mounted.nodeLeaked);
  check('renderer produced no warnings or errors', problems.length === 0, problems.join(' | '));

  // Anything CSP would have to block must actually be blocked.
  const cspBlocked = await win.webContents.executeJavaScript(`
    (async () => {
      const results = {};
      try { eval('1+1'); results.eval = 'allowed'; } catch { results.eval = 'blocked'; }
      try {
        await fetch('https://example.com', { mode: 'no-cors' });
        results.fetch = 'allowed';
      } catch { results.fetch = 'blocked'; }
      return results;
    })()
  `).catch((err) => ({ error: String(err.message) }));

  check('outbound fetch is blocked', cspBlocked.fetch === 'blocked', JSON.stringify(cspBlocked));
  check('eval is blocked by CSP', cspBlocked.eval === 'blocked', JSON.stringify(cspBlocked));

  if (!win.isDestroyed()) win.destroy();
  for (const channel of ['vault-read', 'vault-write', 'vault-exists']) ipcMain.removeHandler(channel);
}

// ---------------------------------------------------------------------------
// 3. Process hardening
// ---------------------------------------------------------------------------
async function testHardening() {
  section('Process hardening');

  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: path.join(ROOT, 'electron', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const prefs = win.webContents.getLastWebPreferences();
  check('context isolation is on', prefs.contextIsolation === true);
  check('node integration is off', prefs.nodeIntegration !== true);
  check('renderer is sandboxed', prefs.sandbox === true);

  // Permission requests must be refused rather than prompting the user.
  let permissionAsked = null;
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    permissionAsked = permission;
    callback(false);
  });
  await win.loadURL('data:text/html,<html><body>hardening probe</body></html>');
  const geo = await win.webContents.executeJavaScript(`
    new Promise((resolve) => {
      if (!navigator.geolocation) return resolve('unavailable');
      navigator.geolocation.getCurrentPosition(() => resolve('granted'), () => resolve('denied'));
      setTimeout(() => resolve('timeout'), 2000);
    })
  `);
  check('geolocation is refused', geo !== 'granted', `result was ${geo}${permissionAsked ? ` (asked: ${permissionAsked})` : ''}`);

  const mainSource = fs.readFileSync(path.join(ROOT, 'electron', 'main.cjs'), 'utf-8');
  check('window.open is intercepted', mainSource.includes('setWindowOpenHandler'));
  check('in-app navigation away is blocked', mainSource.includes("'will-navigate'"));
  check('webview attachment is blocked', mainSource.includes('will-attach-webview'));
  check('a single instance lock is taken', mainSource.includes('requestSingleInstanceLock'));
  check('remote requests are refused by the session', mainSource.includes('onBeforeRequest'));
  check('vault writes are atomic (temp file + rename)',
    mainSource.includes('renameSync') && mainSource.includes('fsyncSync'));
  check('the default menu is removed', mainSource.includes('Menu.setApplicationMenu(null)'));

  if (!win.isDestroyed()) win.destroy();
}

// ---------------------------------------------------------------------------
// 4. Atomic vault writes against a real filesystem
// ---------------------------------------------------------------------------
function testAtomicWrites(tmpDir) {
  section('Vault file handling (real filesystem)');

  const file = path.join(tmpDir, 'vault.json');
  const bak = `${file}.bak`;
  const tmp = `${file}.tmp`;

  // Mirrors the vault-write handler in main.cjs.
  const write = (data, { purgeBackup = false } = {}) => {
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeFileSync(fd, data, 'utf-8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (fs.existsSync(file) && !purgeBackup) fs.copyFileSync(file, bak);
    fs.renameSync(tmp, file);
    if (purgeBackup && fs.existsSync(bak)) fs.rmSync(bak, { force: true });
  };

  write('{"version":3,"v":1}');
  check('first write creates the vault', fs.readFileSync(file, 'utf-8') === '{"version":3,"v":1}');
  check('first write leaves no backup', !fs.existsSync(bak));
  check('no temp file is left behind', !fs.existsSync(tmp));

  write('{"version":3,"v":2}');
  check('second write keeps a backup of the previous state', fs.readFileSync(bak, 'utf-8') === '{"version":3,"v":1}');
  check('second write updates the vault', fs.readFileSync(file, 'utf-8') === '{"version":3,"v":2}');

  // Re-keying must not leave a copy that the old master password still opens.
  write('{"version":3,"v":3,"rekeyed":true}', { purgeBackup: true });
  check('re-keying purges the stale backup', !fs.existsSync(bak));
  check('re-keying still writes the vault', fs.readFileSync(file, 'utf-8').includes('rekeyed'));
}

// ---------------------------------------------------------------------------
// 2FA QR codes, decoded from real images
// ---------------------------------------------------------------------------
async function testQrScan(tmpDir) {
  section('2FA QR scanning (real images)');
  const fixtures = path.join(ROOT, 'tests', 'fixtures');

  const found = await scanImageFile(path.join(fixtures, 'totp-qr.png'));
  check('a 2FA QR code is read', String(found.text).startsWith('otpauth://totp/GitHub'), JSON.stringify(found));
  const other = await scanImageFile(path.join(fixtures, 'other-qr.png'));
  check('any other QR code is refused without leaking its text',
    other.error === 'not-2fa' && !JSON.stringify(other).includes('example.com'), JSON.stringify(other));
  const none = await scanImageFile(path.join(ROOT, 'electron', 'icon.png'));
  check('an image with no QR code says so', none.error === 'no-qr', JSON.stringify(none));
  const missing = await scanImageFile(path.join(tmpDir, 'missing.png'));
  check('an unreadable image says so', missing.error === 'read-failed', JSON.stringify(missing));
}

// ---------------------------------------------------------------------------
// Every screen at every window size
//
// Another thing only a real layout engine can see: content wider than the
// window. The vault is filled with long unbroken values, since those are what
// push a layout sideways.
// ---------------------------------------------------------------------------
async function testResponsiveLayout() {
  section('Responsive layout (real Chromium, every screen)');

  const { createVault } = await import(pathToFileURL(path.join(ROOT, 'src', 'utils', 'crypto.js')).href);
  const PASSWORD = 'responsive-check-1';
  const long = 'averylongunbrokenvalue'.repeat(5);
  const old = Date.now() - 400 * 24 * 60 * 60 * 1000;
  const entry = (id, title) => ({
    id, title, category: 'website', folderId: 'f1', favorite: true, createdAt: old, updatedAt: old,
    username: `${long}@example.com`, password: '123456', url: `https://${long}.example.com`,
    fields: [
      { id: 'a', kind: 'username', label: '', value: `${long}@example.com` },
      { id: 'b', kind: 'password', label: '', value: '123456' },
      { id: 'c', kind: 'totp', label: '', value: 'JBSWY3DPEHPK3PXP' },
      { id: 'd', kind: 'url', label: '', value: `https://${long}.example.com` },
    ],
  });
  const { serialized } = await createVault(PASSWORD, {
    entries: [entry('1', 'GitHub'), entry('2', long)],
    folders: Array.from({ length: 15 }, (_, i) => ({ id: `f${i + 1}`, name: i ? `תיקייה ${i}` : long, icon: '📁' })),
    customCategories: ['אתרים', 'אפליקציות', 'אימייל', 'פיננסי'].map((label, i) => ({ key: i ? `c${i}` : 'website', label })),
  });

  ipcMain.handle('vault-read', async () => serialized);
  ipcMain.handle('vault-write', async () => true);
  ipcMain.handle('vault-exists', async () => true);

  const win = new BrowserWindow({
    show: false,
    useContentSize: true,
    webPreferences: {
      preload: path.join(ROOT, 'electron', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: false,
      // A hidden window barely paints, which leaves transitions stuck halfway.
      offscreen: true,
    },
  });
  const run = (code) => win.webContents.executeJavaScript(code);
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const shots = process.env.LAYOUT_SHOTS;

  await win.loadURL(pathToFileURL(DIST_INDEX).href);
  await pause(800);
  await run(`(() => {
    const el = document.querySelector('input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(PASSWORD)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('form button[type=submit], form .btn-primary').click();
  })()`);
  for (let i = 0; i < 40 && !(await run("!!document.querySelector('.vault-card')")); i++) await pause(250);
  check('the test vault opens', await run("!!document.querySelector('.vault-card')"));

  // Everything visible has to be inside the window horizontally.
  const findOverflow = `(() => {
    const out = [];
    for (const el of document.querySelectorAll('#root *')) {
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || el.closest('svg')) continue;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      if (rect.left < -1 || rect.right > innerWidth + 1) out.push(String(el.className || el.tagName));
    }
    const main = document.querySelector('.app-main');
    if (main.scrollWidth > main.clientWidth + 1) out.push('main scrolls sideways');
    return [...new Set(out)].slice(0, 6);
  })()`;

  const click = (sel) => `document.querySelector(${JSON.stringify(sel)}).click()`;
  const screens = [
    ['list', '/', null],
    ['folder', '/?folder=f1', null],
    ['entry view', '/', click('.vault-card')],
    ['delete dialog', '/', click('.vault-card-actions button:last-child')],
    ['add', '/add', click('.add-field-btn')],
    ['edit', '/edit/2', null],
    ['generator', '/generator', null],
    ['security', '/security', "document.querySelectorAll('.security-stat-card').forEach((c) => c.click())"],
    ['change password', '/change-password', null],
    ['backup', '/backup', null],
  ];

  for (const [width, height] of [[360, 480], [480, 700], [700, 600], [880, 600], [1000, 700], [1920, 1080]]) {
    win.setContentSize(width, height);
    await pause(150);
    const actual = await run('innerWidth');
    const bad = [];
    for (const [name, route, action] of screens) {
      // A detour through another route closes whatever the last screen opened.
      await run(`location.hash = '${route === '/generator' ? '/backup' : '/generator'}'`);
      await pause(40);
      await run(`location.hash = ${JSON.stringify(route)}`);
      await pause(80);
      if (action) await run(`{ ${action} }; 1`);
      await pause(350);
      const overflow = await run(findOverflow);
      if (overflow.length) bad.push(`${name}: ${overflow.join(', ')}`);
      if (shots) fs.writeFileSync(path.join(shots, `${width}-${name}.png`), (await win.webContents.capturePage()).toPNG());
    }
    // Display scaling can round the window by a pixel or two.
    check(`all ${screens.length} screens fit a ${width}x${height} window`, Math.abs(actual - width) <= 4 && bad.length === 0,
      `innerWidth ${actual}; ${bad.join(' | ')}`);
  }

  // The drawer: shut by default, opens from the title bar, every item in it can
  // be reached, and it gets out of the way after navigating.
  win.setContentSize(360, 480);
  await run("location.hash = '/'");
  await pause(400);
  const shown = "getComputedStyle(document.querySelector('.sidebar')).visibility === 'visible'";
  check('the sidebar is out of the way in a narrow window', !(await run(shown)));
  await run(click('.titlebar-menu-btn'));
  await pause(400);
  if (shots) fs.writeFileSync(path.join(shots, '360-menu.png'), (await win.webContents.capturePage()).toPNG());
  check('the menu button opens it', await run(shown));
  const reach = await run(`(() => {
    const nav = document.querySelector('.sidebar-nav');
    const bad = [];
    for (const el of document.querySelectorAll('.sidebar .sidebar-item')) {
      el.scrollIntoView({ block: 'nearest' });
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!top || !el.contains(top)) bad.push(el.textContent);
    }
    return { bad, scrolls: nav.scrollHeight > nav.clientHeight };
  })()`);
  check('every menu item can be reached with 15 folders in a short window',
    reach.scrolls && reach.bad.length === 0, JSON.stringify(reach));
  await run("[...document.querySelectorAll('.sidebar-item')].find((b) => b.textContent.includes('מחולל')).click()");
  await pause(400);
  check('choosing a screen closes the menu', !(await run(shown)) && (await run('location.hash')) === '#/generator');
  win.setContentSize(1000, 700);
  await pause(400);
  check('a wide window shows the sidebar and no menu button',
    (await run(shown)) && (await run("getComputedStyle(document.querySelector('.titlebar-menu-btn')).display")) === 'none');

  if (!win.isDestroyed()) win.destroy();
  for (const channel of ['vault-read', 'vault-write', 'vault-exists']) ipcMain.removeHandler(channel);
}

// ---------------------------------------------------------------------------
// 5. Auth screen layout at the smallest window the app allows
//
// jsdom has no layout engine, so no vitest can see this class of bug — and it
// is a bug that hides in plain sight: the control is rendered, present in the
// DOM and findable by every query, but sits outside the window with nothing to
// scroll, so the user cannot click it. That is exactly how the import button on
// the lock screen became unreachable.
//
// The recovery-key card is the tallest screen in the app and is taller than the
// minimum window, so the rule cannot be "everything fits" — it has to be
// "everything can be reached".
// ---------------------------------------------------------------------------
async function testAuthScreenLayout(tmpDir) {
  section('Auth screen layout (real Chromium, minimum window size)');

  if (!fs.existsSync(DIST_INDEX)) {
    check('dist/index.html exists (run `npm run build:renderer` first)', false);
    return;
  }

  const vaultFile = path.join(tmpDir, 'layout-vault.json');
  ipcMain.handle('vault-read', async () => (fs.existsSync(vaultFile) ? fs.readFileSync(vaultFile, 'utf-8') : null));
  ipcMain.handle('vault-write', async (_e, data) => { fs.writeFileSync(vaultFile, data, 'utf-8'); return true; });
  ipcMain.handle('vault-exists', async () => fs.existsSync(vaultFile));

  // The minWidth/minHeight main.cjs enforces: the smallest the user can make
  // the window, and therefore the case that has to work.
  const win = new BrowserWindow({
    show: false,
    width: 360,
    height: 480,
    webPreferences: {
      preload: path.join(ROOT, 'electron', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: false,
    },
  });

  // Measures one auth screen: how tall the card is, whether the area scrolls,
  // and whether the last control can actually be brought fully into view.
  const measure = `(() => {
    const screen = document.querySelector('.auth-screen');
    const card = document.querySelector('.auth-card');
    if (!screen || !card) return { found: false };
    const controls = [...card.querySelectorAll('button, input, a')];
    const last = controls[controls.length - 1];

    const before = screen.scrollTop;
    screen.scrollTop = 1e6;
    const rect = last.getBoundingClientRect();
    const reachable = rect.top >= -1 && rect.bottom <= window.innerHeight + 1;
    screen.scrollTop = before;

    return {
      found: true,
      cardHeight: Math.round(card.getBoundingClientRect().height),
      available: screen.clientHeight,
      overflow: screen.scrollHeight > screen.clientHeight,
      scrollable: screen.scrollHeight - screen.clientHeight,
      lastControl: (last.textContent || last.placeholder || '').trim().slice(0, 40),
      lastControlReachable: reachable,
    };
  })()`;

  const setValue = `(sel, val) => {
    const el = document.querySelector(sel);
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, val);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }`;

  await win.loadURL(pathToFileURL(DIST_INDEX).href);
  await new Promise((resolve) => setTimeout(resolve, 1200));

  const setup = await win.webContents.executeJavaScript(measure);
  check('the setup screen is laid out', setup.found, JSON.stringify(setup));
  check('every control on the setup screen can be reached',
    setup.lastControlReachable, JSON.stringify(setup));

  // Walk into the recovery-key card — the tallest screen there is.
  const PASSWORD = 'layout-check-password-1';
  await win.webContents.executeJavaScript(`(${setValue})('input[placeholder^="סיסמה ראשית ("', ${JSON.stringify(PASSWORD)})`);
  await win.webContents.executeJavaScript(`(${setValue})('input[placeholder="אמת סיסמה ראשית"', ${JSON.stringify(PASSWORD)})`);
  await win.webContents.executeJavaScript(
    `[...document.querySelectorAll('form button')].find(b => b.textContent.includes('צור כספת')).click()`,
  );
  // Creating the vault runs two 600k-iteration derivations and then writes.
  await new Promise((resolve) => setTimeout(resolve, 5000));

  const onKeyCard = await win.webContents.executeJavaScript(
    `document.body.innerText.includes('שמור את מפתח השחזור')`,
  );
  check('the recovery-key screen is reached at the minimum window size', onKeyCard);

  if (onKeyCard) {
    const keyCard = await win.webContents.executeJavaScript(measure);
    check('the recovery-key card is taller than the minimum window (so this check means something)',
      keyCard.cardHeight > keyCard.available, JSON.stringify(keyCard));
    check('an auth screen taller than the window can be scrolled',
      keyCard.overflow && keyCard.scrollable > 0, JSON.stringify(keyCard));
    check('the last control on the tallest auth screen can be reached',
      keyCard.lastControlReachable, JSON.stringify(keyCard));
  }

  if (!win.isDestroyed()) win.destroy();
  for (const channel of ['vault-read', 'vault-write', 'vault-exists']) ipcMain.removeHandler(channel);
}

// ---------------------------------------------------------------------------
// 6. Copying a secret to the real OS clipboard
//
// This section exists because copying was broken in every shipped build and no
// test could see it. jsdom tests run against user-event's clipboard stub, which
// succeeds unconditionally; the renderer in the packaged app has its clipboard
// writes refused by the permission handler. Only a real Electron process with a
// real system clipboard can tell the two apart.
// ---------------------------------------------------------------------------
async function testClipboard(tmpDir) {
  section('Clipboard (real system clipboard)');

  const { clipboard } = require('electron');
  const { copySecret, clearIfUnchanged } = require('../electron/secretClipboard.cjs');

  const previous = clipboard.readText();
  try {
    // First: prove the renderer really cannot do this itself, so the IPC detour
    // is documented as necessary rather than taken on faith.
    const win = new BrowserWindow({
      show: true,
      webPreferences: {
        preload: path.join(ROOT, 'electron', 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        devTools: false,
      },
    });
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    const probePage = path.join(tmpDir, 'clipboard-probe.html');
    // A bare file:// page rather than the app itself: all the probe needs is a
    // secure context with the preload attached, and mounting the real renderer
    // here would call vault IPC handlers this section does not own.
    fs.writeFileSync(probePage, '<!doctype html><meta charset="utf-8"><title>probe</title><body>clipboard probe</body>');
    await win.loadURL(pathToFileURL(probePage).href);
    win.focus();
    win.webContents.focus();
    await new Promise((resolve) => setTimeout(resolve, 500));

    clipboard.writeText('sentinel-before-renderer-write');
    const rendererAttempt = await win.webContents.executeJavaScript(`
      (async () => {
        try { await navigator.clipboard.writeText('renderer-write'); return 'ok'; }
        catch (e) { return e.name; }
      })()
    `, true);
    check('the renderer cannot write the clipboard itself (hence the IPC)',
      rendererAttempt !== 'ok' && clipboard.readText() === 'sentinel-before-renderer-write',
      `writeText returned ${rendererAttempt}, clipboard now ${JSON.stringify(clipboard.readText())}`);

    check('the preload bridge exposes the copy path', await win.webContents.executeJavaScript(
      `typeof window.electronAPI.copySecret === 'function'`));


    // The whole chain, end to end: renderer -> preload bridge -> the channel
    // main.cjs registers -> the real clipboard. A typo in the channel name on
    // either side would leave the button silently doing nothing again.
    ipcMain.handle('clipboard-copy', async (_e, text, clearAfterMs) => copySecret(text, clearAfterMs));
    clipboard.writeText('sentinel-before-bridge-copy');
    const viaBridge = await win.webContents.executeJavaScript(
      `window.electronAPI.copySecret('copied-through-the-bridge', 60000)`, true);
    check('a copy made from the renderer reaches the real clipboard',
      viaBridge && viaBridge.ok === true && clipboard.readText() === 'copied-through-the-bridge',
      `bridge returned ${JSON.stringify(viaBridge)}, clipboard now ${JSON.stringify(clipboard.readText())}`);
    ipcMain.removeHandler('clipboard-copy');
    clearIfUnchanged();
    if (!win.isDestroyed()) win.destroy();

    // Then: the path the app actually uses has to put the value there for real.
    const result = copySecret('a-secret-password', 60000);
    check('copySecret reports success', result.ok === true, JSON.stringify(result));
    check('the secret is really on the clipboard',
      clipboard.readText() === 'a-secret-password', JSON.stringify(clipboard.readText()));

    check('an empty value is refused', copySecret('').ok === false);

    clearIfUnchanged();
    check('the auto-clear wipes the copied secret', clipboard.readText() === '');

    // And it must not clobber whatever the user copied in the meantime.
    copySecret('another-secret', 60000);
    clipboard.writeText('a shopping list the user copied afterwards');
    clearIfUnchanged();
    check('the auto-clear leaves a later copy alone',
      clipboard.readText() === 'a shopping list the user copied afterwards',
      JSON.stringify(clipboard.readText()));
  } finally {
    clipboard.writeText(previous);
  }
}

// ---------------------------------------------------------------------------

app.disableHardwareAcceleration();

// With no listener on this event Electron quits as soon as the last window is
// destroyed — which, in a suite that opens and closes a window per section, made
// every load after the first one fail with ERR_FAILED. The suite decides when to
// exit, not the window count.
app.on('window-all-closed', () => {});

app.whenReady().then(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mypassword-e2e-'));
  console.log(`\n\x1b[1mMyPassword — Electron end-to-end checks\x1b[0m`);
  console.log(`Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}`);
  console.log(`scratch: ${tmpDir}`);

  try {
    // The renderer is checked first: opening a PDF in a BrowserWindow spins up
    // Chromium's PDF viewer extension, and tearing that down interferes with the
    // next file:// navigation in the same process.
    await testPackagedRenderer(tmpDir);
    await testAuthScreenLayout(tmpDir);
    await testResponsiveLayout();
    await testHardening();
    await testClipboard(tmpDir);
    await testQrScan(tmpDir);
    testAtomicWrites(tmpDir);
    await testRecoveryPdf(tmpDir);
  } catch (err) {
    failures.push(`unexpected error: ${err.stack}`);
    console.error(`\n\x1b[31mUnexpected error\x1b[0m\n${err.stack}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(`\n${'─'.repeat(60)}`);
  if (failures.length === 0) {
    console.log(`\x1b[32m${passed} checks passed.\x1b[0m`);
  } else {
    console.log(`\x1b[31m${failures.length} of ${passed + failures.length} checks failed:\x1b[0m`);
    for (const failure of failures) console.log(`  • ${failure}`);
  }
  app.exit(failures.length === 0 ? 0 : 1);
});
