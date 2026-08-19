// Launches the Electron end-to-end checks as a real main process.
//
// `electron scripts/test-electron.cjs` looks like it should be enough, but if
// ELECTRON_RUN_AS_NODE is present in the environment — VS Code and several
// editor-integrated terminals export it — Electron silently starts as plain
// Node instead. `require('electron')` then resolves to the npm shim that just
// exports a path string, and the whole suite dies on `app` being undefined.
// Spawning with that variable removed makes the command behave the same way
// wherever it is run from.

const { spawn } = require('child_process');
const path = require('path');
const electronPath = require('electron');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronPath, [path.join(__dirname, 'test-electron.cjs')], {
  stdio: 'inherit',
  env,
});

child.on('exit', (code, signal) => {
  process.exit(signal ? 1 : code ?? 1);
});

child.on('error', (err) => {
  console.error(`Failed to launch Electron: ${err.message}`);
  process.exit(1);
});
