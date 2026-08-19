// Vaults created by MyPassword 1.1 and earlier used AES-CBC with PBKDF2-SHA1
// and hex-encoded salt/IV, with no authentication tag. Anyone upgrading from
// that build hits the read-and-migrate path on their next unlock, and if it
// regresses their vault becomes unreadable — so the legacy format is
// reconstructed here from scratch and driven through the real code.

import { describe, it, expect } from 'vitest';
import { unlockVault, recoverVaultWithKey, rewrapVault } from '../src/utils/crypto.js';

const LEGACY_ITERATIONS = 100000;

function toHex(bytes) {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function legacyEncrypt(plaintextObj, secret) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveKey'],
  );
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: LEGACY_ITERATIONS, hash: 'SHA-1' },
    keyMaterial,
    { name: 'AES-CBC', length: 256 },
    false,
    ['encrypt'],
  );
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-CBC', iv }, key, new TextEncoder().encode(JSON.stringify(plaintextObj)),
  );
  return {
    salt: toHex(salt),
    iv: toHex(iv),
    data: Buffer.from(ciphertext).toString('base64'),
  };
}

async function makeLegacyVault(data, password, recoveryKey) {
  return JSON.stringify({
    master: await legacyEncrypt(data, password),
    recovery: recoveryKey ? await legacyEncrypt(data, recoveryKey) : undefined,
    // The old format also stored a cheap SHA256(password+salt) verifier. It is
    // included here precisely because the current code must ignore it.
    hash: 'deadbeef'.repeat(8),
  });
}

const PASSWORD = 'old master password';
const OLD_RECOVERY_KEY = 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF';
const LEGACY_DATA = {
  entries: [{ id: '1', title: 'סיסמה ישנה', username: 'old@example.com', password: 'legacy-pw' }],
  folders: [{ id: 'f1', name: 'תיקייה ישנה' }],
  customCategories: [{ key: 'website', label: 'אתרים' }],
};

describe('legacy vault migration', () => {
  it('reads a 1.1-format vault and flags it for upgrade', async () => {
    const legacy = await makeLegacyVault(LEGACY_DATA, PASSWORD, OLD_RECOVERY_KEY);
    const opened = await unlockVault(legacy, PASSWORD);

    expect(opened.migrated).toBe(true);
    expect(opened.data).toEqual(LEGACY_DATA);
    // The caller is expected to immediately re-wrap, so no DEK or wraps exist yet.
    expect(opened.dek).toBeNull();
    expect(opened.wraps).toBeNull();
  });

  it('rejects the wrong password on a legacy vault', async () => {
    const legacy = await makeLegacyVault(LEGACY_DATA, PASSWORD, OLD_RECOVERY_KEY);
    await expect(unlockVault(legacy, 'not the password')).rejects.toThrow('סיסמה ראשית שגויה');
  });

  it('ignores the old cheap verifier hash and relies on decryption instead', async () => {
    const legacy = JSON.parse(await makeLegacyVault(LEGACY_DATA, PASSWORD, OLD_RECOVERY_KEY));
    legacy.hash = 'totally wrong value';
    // A correct password must still work even with a nonsense hash field, which
    // proves the field is no longer consulted.
    const opened = await unlockVault(JSON.stringify(legacy), PASSWORD);
    expect(opened.data).toEqual(LEGACY_DATA);
  });

  it('upgrades to the v3 envelope with a fresh recovery key, preserving contents', async () => {
    const legacy = await makeLegacyVault(LEGACY_DATA, PASSWORD, OLD_RECOVERY_KEY);
    const opened = await unlockVault(legacy, PASSWORD);

    const freshDek = crypto.getRandomValues(new Uint8Array(32));
    const upgraded = await rewrapVault(freshDek, opened.data, PASSWORD);

    expect(JSON.parse(upgraded.serialized).version).toBe(3);
    expect((await unlockVault(upgraded.serialized, PASSWORD)).data).toEqual(LEGACY_DATA);

    // The old recovery key cannot be carried forward — only the master password
    // was ever seen here — so the user must be given the new one.
    expect(upgraded.recoveryKey).not.toBe(OLD_RECOVERY_KEY);
    await expect(recoverVaultWithKey(upgraded.serialized, OLD_RECOVERY_KEY)).rejects.toThrow();
    expect((await recoverVaultWithKey(upgraded.serialized, upgraded.recoveryKey)).data).toEqual(LEGACY_DATA);
  });

  it('recovers a legacy vault with the legacy recovery key', async () => {
    const legacy = await makeLegacyVault(LEGACY_DATA, PASSWORD, OLD_RECOVERY_KEY);
    const recovered = await recoverVaultWithKey(legacy, OLD_RECOVERY_KEY);
    expect(recovered.data).toEqual(LEGACY_DATA);
    expect(recovered.dek).toBeNull();
  });

  it('accepts a legacy recovery key with stray whitespace and lowercase', async () => {
    const legacy = await makeLegacyVault(LEGACY_DATA, PASSWORD, OLD_RECOVERY_KEY);
    const recovered = await recoverVaultWithKey(legacy, `  ${OLD_RECOVERY_KEY.toLowerCase()}  `);
    expect(recovered.data).toEqual(LEGACY_DATA);
  });

  it('reports a legacy vault with no recovery block clearly', async () => {
    const legacy = await makeLegacyVault(LEGACY_DATA, PASSWORD, null);
    await expect(recoverVaultWithKey(legacy, OLD_RECOVERY_KEY))
      .rejects.toThrow('לא הוגדר מפתח שחזור');
  });

  it('reads a bare-array legacy payload (the oldest shape) via normalisation', async () => {
    // Very early vaults stored the entry array directly instead of an object.
    const arrayShaped = [{ id: '1', title: 'ראשון', password: 'x' }];
    const legacy = await makeLegacyVault(arrayShaped, PASSWORD, OLD_RECOVERY_KEY);
    const opened = await unlockVault(legacy, PASSWORD);
    expect(Array.isArray(opened.data)).toBe(true);
    expect(opened.data).toEqual(arrayShaped);
  });
});
