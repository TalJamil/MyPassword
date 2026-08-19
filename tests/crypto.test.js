import { describe, it, expect } from 'vitest';
import {
  createVault,
  unlockVault,
  recoverVaultWithKey,
  saveVaultData,
  rewrapVault,
  generateRecoveryKey,
  normalizeRecoveryKey,
  formatRecoveryKey,
  isValidRecoveryKey,
} from '../src/utils/crypto.js';

const PASSWORD = 'correct horse battery staple';

const SAMPLE = {
  entries: [
    { id: 'a', title: 'Gmail', username: 'me@example.com', password: 'p@ssw0rd!', category: 'email' },
    { id: 'b', title: 'Bank', password: 'ווו-סיסמה-בעברית', notes: 'שורה\nשנייה' },
  ],
  folders: [{ id: 'f1', name: 'עבודה', icon: '📁' }],
  customCategories: [{ key: 'email', label: 'אימייל' }],
};

describe('recovery key generation', () => {
  it('produces 24 characters from the unambiguous alphabet, dash-grouped', () => {
    for (let i = 0; i < 50; i++) {
      const key = generateRecoveryKey();
      expect(key).toMatch(/^([ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-){5}[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/);
      expect(normalizeRecoveryKey(key)).toHaveLength(24);
    }
  });

  it('never emits the characters that are easy to mistranscribe', () => {
    const seen = new Set();
    for (let i = 0; i < 400; i++) {
      for (const ch of normalizeRecoveryKey(generateRecoveryKey())) seen.add(ch);
    }
    for (const ambiguous of ['I', 'O', '0', '1']) {
      expect(seen.has(ambiguous)).toBe(false);
    }
    // 400 keys x 24 characters over a 32-symbol alphabet: every symbol should
    // have turned up. A stuck or truncated alphabet would fail here.
    expect(seen.size).toBe(32);
  });

  it('does not repeat across calls', () => {
    const keys = new Set(Array.from({ length: 200 }, () => generateRecoveryKey()));
    expect(keys.size).toBe(200);
  });

  it('normalizes user input tolerantly but validates strictly', () => {
    const key = generateRecoveryKey();
    const messy = ` ${key.toLowerCase().replace(/-/g, ' ')} `;
    expect(normalizeRecoveryKey(messy)).toBe(normalizeRecoveryKey(key));
    expect(formatRecoveryKey(messy)).toBe(key);

    expect(isValidRecoveryKey(key)).toBe(true);
    expect(isValidRecoveryKey(key.slice(0, 10))).toBe(false);
    expect(isValidRecoveryKey(`${key}A`)).toBe(false);
    // Contains characters outside the alphabet even though the length is right.
    expect(isValidRecoveryKey('IIII-OOOO-0000-1111-AAAA-BBBB')).toBe(false);
    expect(isValidRecoveryKey(null)).toBe(false);
    expect(isValidRecoveryKey(undefined)).toBe(false);
  });
});

describe('vault creation and unlocking', () => {
  it('round-trips data through the master password', async () => {
    const created = await createVault(PASSWORD, SAMPLE);
    const opened = await unlockVault(created.serialized, PASSWORD);
    expect(opened.data).toEqual(SAMPLE);
    expect(opened.migrated).toBe(false);
    expect(opened.dek).toEqual(created.dek);
  });

  it('writes a v3 envelope with independent master and recovery wraps', async () => {
    const { serialized } = await createVault(PASSWORD, SAMPLE);
    const vault = JSON.parse(serialized);
    expect(vault.version).toBe(3);
    for (const wrap of [vault.master, vault.recovery]) {
      expect(typeof wrap.salt).toBe('string');
      expect(typeof wrap.iv).toBe('string');
      expect(typeof wrap.data).toBe('string');
    }
    // Distinct salts and IVs — sharing either would let the two wraps be
    // compared against each other.
    expect(vault.master.salt).not.toBe(vault.recovery.salt);
    expect(vault.master.iv).not.toBe(vault.recovery.iv);
    expect(vault.master.data).not.toBe(vault.recovery.data);
  });

  it('stores no plaintext and no verifier hash on disk', async () => {
    const { serialized } = await createVault(PASSWORD, SAMPLE);
    // Nothing recognisable from the vault contents may appear in the file.
    for (const secret of ['Gmail', 'me@example.com', 'p@ssw0rd!', 'עבודה', 'אימייל', PASSWORD]) {
      expect(serialized).not.toContain(secret);
    }
    // The pre-v3 format kept a cheap SHA256(password+salt) that let an offline
    // attacker test guesses without paying for PBKDF2. It must not come back.
    expect(JSON.parse(serialized)).not.toHaveProperty('hash');
    expect(JSON.parse(serialized).master).not.toHaveProperty('hash');
  });

  it('rejects the wrong master password', async () => {
    const { serialized } = await createVault(PASSWORD, SAMPLE);
    await expect(unlockVault(serialized, 'wrong password')).rejects.toThrow('סיסמה ראשית שגויה');
    await expect(unlockVault(serialized, '')).rejects.toThrow('סיסמה ראשית שגויה');
    await expect(unlockVault(serialized, `${PASSWORD} `)).rejects.toThrow('סיסמה ראשית שגויה');
  });

  it('reports a corrupt file distinctly from a wrong password', async () => {
    await expect(unlockVault('not json at all', PASSWORD)).rejects.toThrow('קובץ הכספת פגום');
  });

  it('produces a different ciphertext each time for identical input', async () => {
    const a = await createVault(PASSWORD, SAMPLE);
    const b = await createVault(PASSWORD, SAMPLE);
    expect(a.serialized).not.toBe(b.serialized);
    expect(JSON.parse(a.serialized).data.iv).not.toBe(JSON.parse(b.serialized).data.iv);
  });
});

describe('tamper detection (AES-GCM authentication)', () => {
  it('refuses a modified data block instead of returning garbage', async () => {
    const { serialized } = await createVault(PASSWORD, SAMPLE);
    const vault = JSON.parse(serialized);
    const bytes = Buffer.from(vault.data.data, 'base64');
    bytes[10] ^= 0xff;
    vault.data.data = bytes.toString('base64');
    await expect(unlockVault(JSON.stringify(vault), PASSWORD)).rejects.toThrow();
  });

  it('refuses a modified master wrap', async () => {
    const { serialized } = await createVault(PASSWORD, SAMPLE);
    const vault = JSON.parse(serialized);
    const bytes = Buffer.from(vault.master.data, 'base64');
    bytes[0] ^= 0x01;
    vault.master.data = bytes.toString('base64');
    await expect(unlockVault(JSON.stringify(vault), PASSWORD)).rejects.toThrow('סיסמה ראשית שגויה');
  });

  it('refuses a swapped IV', async () => {
    const { serialized } = await createVault(PASSWORD, SAMPLE);
    const vault = JSON.parse(serialized);
    vault.data.iv = Buffer.alloc(12, 7).toString('base64');
    await expect(unlockVault(JSON.stringify(vault), PASSWORD)).rejects.toThrow();
  });

  it('refuses a recovery wrap grafted from a different vault', async () => {
    const mine = JSON.parse((await createVault(PASSWORD, SAMPLE)).serialized);
    const theirs = await createVault('another password', { entries: [], folders: [], customCategories: [] });
    mine.recovery = JSON.parse(theirs.serialized).recovery;
    await expect(recoverVaultWithKey(JSON.stringify(mine), theirs.recoveryKey)).rejects.toThrow('מפתח שחזור שגוי');
  });
});

describe('recovery key path', () => {
  it('opens the vault with the recovery key alone', async () => {
    const created = await createVault(PASSWORD, SAMPLE);
    const recovered = await recoverVaultWithKey(created.serialized, created.recoveryKey);
    expect(recovered.data).toEqual(SAMPLE);
    expect(recovered.dek).toEqual(created.dek);
  });

  it('accepts the key however the user spaces or cases it', async () => {
    const created = await createVault(PASSWORD, SAMPLE);
    const variants = [
      created.recoveryKey,
      created.recoveryKey.toLowerCase(),
      created.recoveryKey.replace(/-/g, ''),
      created.recoveryKey.replace(/-/g, ' '),
      `  ${created.recoveryKey}  `,
    ];
    for (const variant of variants) {
      const recovered = await recoverVaultWithKey(created.serialized, variant);
      expect(recovered.data).toEqual(SAMPLE);
    }
  });

  it('rejects a wrong key of the right shape', async () => {
    const created = await createVault(PASSWORD, SAMPLE);
    await expect(recoverVaultWithKey(created.serialized, generateRecoveryKey()))
      .rejects.toThrow('מפתח שחזור שגוי');
  });

  it('reports a malformed key as a format problem, without deriving', async () => {
    const created = await createVault(PASSWORD, SAMPLE);
    const started = Date.now();
    await expect(recoverVaultWithKey(created.serialized, 'ABCD-EFGH'))
      .rejects.toThrow('פורמט');
    // A format rejection must not pay for 600k PBKDF2 iterations.
    expect(Date.now() - started).toBeLessThan(200);
  });

  it('does not accept the master password as a recovery key, or vice versa', async () => {
    const created = await createVault(PASSWORD, SAMPLE);
    await expect(recoverVaultWithKey(created.serialized, PASSWORD)).rejects.toThrow();
    await expect(unlockVault(created.serialized, created.recoveryKey)).rejects.toThrow('סיסמה ראשית שגויה');
  });
});

describe('routine saves', () => {
  it('re-encrypts only the data block and leaves both wraps byte-identical', async () => {
    const created = await createVault(PASSWORD, SAMPLE);
    const updated = { ...SAMPLE, entries: [...SAMPLE.entries, { id: 'c', title: 'New', password: 'x' }] };

    const serialized = await saveVaultData(created.dek, created.wraps, updated);
    const before = JSON.parse(created.serialized);
    const after = JSON.parse(serialized);

    expect(after.master).toEqual(before.master);
    expect(after.recovery).toEqual(before.recovery);
    expect(after.data).not.toEqual(before.data);

    // Both secrets still open the saved vault.
    expect((await unlockVault(serialized, PASSWORD)).data).toEqual(updated);
    expect((await recoverVaultWithKey(serialized, created.recoveryKey)).data).toEqual(updated);
  });

  it('is fast, because it performs no key derivation', async () => {
    const created = await createVault(PASSWORD, SAMPLE);
    const started = performance.now();
    for (let i = 0; i < 20; i++) {
      await saveVaultData(created.dek, created.wraps, SAMPLE);
    }
    const perSave = (performance.now() - started) / 20;
    // A save that accidentally re-derived from the password would be ~600ms.
    expect(perSave).toBeLessThan(25);
  });

  it('survives a large vault without corruption', async () => {
    const big = {
      entries: Array.from({ length: 2000 }, (_, i) => ({
        id: `id-${i}`,
        title: `רשומה ${i}`,
        username: `user${i}@example.com`,
        password: `pw-${i}-${'x'.repeat(40)}`,
        notes: 'שורה ארוכה '.repeat(20),
      })),
      folders: [],
      customCategories: [],
    };
    const created = await createVault(PASSWORD, big);
    const serialized = await saveVaultData(created.dek, created.wraps, big);
    expect((await unlockVault(serialized, PASSWORD)).data.entries).toHaveLength(2000);
  });
});

describe('re-keying', () => {
  it('changes the master password without touching the data', async () => {
    const created = await createVault(PASSWORD, SAMPLE);
    const opened = await unlockVault(created.serialized, PASSWORD);
    const rewrapped = await rewrapVault(opened.dek, opened.data, 'a brand new password');

    expect((await unlockVault(rewrapped.serialized, 'a brand new password')).data).toEqual(SAMPLE);
    await expect(unlockVault(rewrapped.serialized, PASSWORD)).rejects.toThrow('סיסמה ראשית שגויה');
  });

  it('invalidates the previous recovery key', async () => {
    const created = await createVault(PASSWORD, SAMPLE);
    const rewrapped = await rewrapVault(created.dek, SAMPLE, 'new password');

    expect(rewrapped.recoveryKey).not.toBe(created.recoveryKey);
    await expect(recoverVaultWithKey(rewrapped.serialized, created.recoveryKey))
      .rejects.toThrow('מפתח שחזור שגוי');
    expect((await recoverVaultWithKey(rewrapped.serialized, rewrapped.recoveryKey)).data).toEqual(SAMPLE);
  });

  it('keeps working across a full recover-then-change-password cycle', async () => {
    let state = await createVault(PASSWORD, SAMPLE);

    // Forgot the password: recover with the key, pick a new password.
    const recovered = await recoverVaultWithKey(state.serialized, state.recoveryKey);
    state = await rewrapVault(recovered.dek, recovered.data, 'second password');
    expect((await unlockVault(state.serialized, 'second password')).data).toEqual(SAMPLE);

    // Then a deliberate password change on top of that.
    const opened = await unlockVault(state.serialized, 'second password');
    state = await rewrapVault(opened.dek, opened.data, 'third password');
    expect((await unlockVault(state.serialized, 'third password')).data).toEqual(SAMPLE);
    await expect(unlockVault(state.serialized, 'second password')).rejects.toThrow();
  });
});

describe('data fidelity', () => {
  it('preserves Hebrew, emoji, newlines and long data URLs exactly', async () => {
    const tricky = {
      entries: [{
        id: '1',
        title: 'תיקייה 📁 עם emoji 🔐',
        notes: 'שורה 1\nשורה 2\r\nטאב\tסוף',
        password: 'aA1!"\'\\/<>&{}[]`~£€₪',
        icon: `data:image/png;base64,${'A'.repeat(5000)}`,
      }],
      folders: [{ id: 'f', name: '🚀 ניסוי', icon: '🛡️' }],
      customCategories: [],
    };
    const created = await createVault(PASSWORD, tricky);
    expect((await unlockVault(created.serialized, PASSWORD)).data).toEqual(tricky);
  });

  it('handles an empty vault', async () => {
    const empty = { entries: [], folders: [], customCategories: [] };
    const created = await createVault(PASSWORD, empty);
    expect((await unlockVault(created.serialized, PASSWORD)).data).toEqual(empty);
  });

  it('accepts a very long master password', async () => {
    const long = 'א'.repeat(500);
    const created = await createVault(long, SAMPLE);
    expect((await unlockVault(created.serialized, long)).data).toEqual(SAMPLE);
  });
});

describe('key derivation cost', () => {
  it('uses enough PBKDF2 iterations to be slow on purpose', async () => {
    const started = performance.now();
    await createVault(PASSWORD, { entries: [], folders: [], customCategories: [] });
    const elapsed = performance.now() - started;
    // createVault performs two derivations (master + recovery wraps). Well under
    // ~120ms would mean the iteration count had been lowered by accident.
    expect(elapsed).toBeGreaterThan(120);
    // But it still has to feel like an app, not a hang.
    expect(elapsed).toBeLessThan(8000);
  });

  it('unlocks within an interactive budget', async () => {
    const created = await createVault(PASSWORD, SAMPLE);
    const started = performance.now();
    await unlockVault(created.serialized, PASSWORD);
    expect(performance.now() - started).toBeLessThan(4000);
  });
});
