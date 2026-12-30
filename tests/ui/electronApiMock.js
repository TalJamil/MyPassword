// A stand-in for the preload bridge, backed by an in-memory "disk".
//
// It mirrors the real IPC contract exactly — including the atomic-write and
// backup-purge semantics the main process implements — so the tests exercise the
// same code paths the packaged app takes, and the PDF round-trip goes through
// the actual marker embed/extract functions from electron/recoveryPdf.cjs.

import { createRequire } from 'node:module';
import { vi } from 'vitest';

const require = createRequire(import.meta.url);
export const recoveryPdf = require('../../electron/recoveryPdf.cjs');

export function installElectronApiMock({ failWrites = false } = {}) {
  const disk = new Map();
  const savedAttachments = new Map();
  const state = {
    disk,
    savedAttachments,
    savePdfResult: null,   // set to override what the save dialog "returns"
    loadPdfResult: null,
    pickImageResult: null,
    pickDocumentsResult: null,
    clipboard: null,      // what the main process was last asked to copy
    copyFails: false,     // make the main-process copy refuse, as a denied clipboard does
    saveAttachmentResult: null,
    exportBackupResult: null,
    importBackupResult: null,
    failWrites,
    writes: 0,
  };

  const api = {
    readVault: vi.fn(async () => disk.get('vault.json') ?? null),

    writeVault: vi.fn(async (data, options = {}) => {
      if (state.failWrites) throw new Error('EACCES: simulated disk failure');
      if (typeof data !== 'string' || data.length === 0) throw new Error('vault-write: expected a non-empty string');
      state.writes++;
      const existing = disk.get('vault.json');
      if (existing !== undefined && !options.purgeBackup) {
        disk.set('vault.json.bak', existing);
      }
      disk.set('vault.json', data);
      if (options.purgeBackup) disk.delete('vault.json.bak');
      return true;
    }),

    vaultExists: vi.fn(async () => disk.has('vault.json')),

    pickImage: vi.fn(async () => state.pickImageResult),

    scanQr: vi.fn(async () => state.scanQrResult ?? { canceled: true }),

    // The renderer copies through the main process, not navigator.clipboard —
    // the packaged app denies clipboard-sanitized-write, so the web API is not
    // available to it. Going through this mock is what makes the UI tests
    // exercise the same path the real app takes; asserting against
    // user-event's clipboard stub instead would pass no matter how broken
    // copying actually is.
    copySecret: vi.fn(async (text) => {
      if (state.copyFails) return { ok: false, error: 'write-failed' };
      state.clipboard = text;
      return { ok: true };
    }),

    // Attachments. `pickDocuments` has no default file to offer, so tests stage
    // one through `pickDocumentsResult`. Saved attachments land in their own map
    // rather than in `disk`, so a saved .pdf attachment cannot be mistaken for
    // the recovery-key PDF the tests look up by extension.
    pickDocuments: vi.fn(async () => state.pickDocumentsResult ?? { canceled: true }),

    saveAttachment: vi.fn(async ({ name, data }) => {
      if (state.saveAttachmentResult) return state.saveAttachmentResult;
      savedAttachments.set(name, Buffer.from(data, 'base64'));
      return { ok: true, filePath: `Documents/${name}` };
    }),

    // Writes a real PDF (a minimal one) carrying a real embedded marker, so the
    // save/load pair is verified end to end rather than mocked away.
    saveRecoveryPdf: vi.fn(async (recoveryKey) => {
      if (state.savePdfResult) return state.savePdfResult;
      if (!recoveryPdf.isValidRecoveryKey(recoveryKey)) return { ok: false, error: 'invalid-key' };
      const base = Buffer.from('%PDF-1.7\n1 0 obj\n<< >>\nendobj\nstartxref\n9\n%%EOF\n', 'latin1');
      const filePath = `C:\\Users\\Test\\Documents\\MyPassword-Recovery-Key.pdf`;
      disk.set(filePath, recoveryPdf.embedRecoveryKey(base, recoveryKey));
      return { ok: true, filePath };
    }),

    loadRecoveryPdf: vi.fn(async () => {
      if (state.loadPdfResult) return state.loadPdfResult;
      const entry = [...disk.entries()].find(([name]) => name.endsWith('.pdf'));
      if (!entry) return { ok: false, canceled: true };
      const key = recoveryPdf.extractRecoveryKey(entry[1]);
      if (!key) return { ok: false, error: 'no-key-in-pdf' };
      return { ok: true, recoveryKey: key, fileName: entry[0].split(/[\\/]/).pop() };
    }),

    // Export just copies whatever is currently on "disk" to a path the save
    // dialog "returns", mirroring the plain fs.copyFileSync in main.cjs.
    exportBackup: vi.fn(async () => {
      if (state.exportBackupResult) return state.exportBackupResult;
      const vault = disk.get('vault.json');
      if (!vault) return { ok: false, error: 'no-vault' };
      const filePath = 'C:\\Users\\Test\\Documents\\MyPassword-Backup.mpbackup';
      disk.set(filePath, vault);
      return { ok: true, filePath };
    }),

    // Import has no default file to pick — tests stage the picked file's
    // content via importBackupResult, the same way loadPdfResult works above.
    importBackup: vi.fn(async () => {
      if (state.importBackupResult) return state.importBackupResult;
      return { ok: false, canceled: true };
    }),

    revealInFolder: vi.fn(async () => true),
    minimize: vi.fn(),
    maximize: vi.fn(),
    close: vi.fn(),
  };

  window.electronAPI = api;
  return { api, state };
}

export function uninstallElectronApiMock() {
  delete window.electronAPI;
}
