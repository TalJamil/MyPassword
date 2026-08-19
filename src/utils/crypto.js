// Vault crypto (v3): envelope encryption.
//
// A random 256-bit Data Encryption Key (DEK) encrypts the actual vault data.
// The DEK itself is independently "wrapped" (encrypted) once under a key derived
// from the master password, and once under a key derived from the recovery key.
// This means routine edits only ever re-encrypt data under the already-known DEK —
// they never need to touch (or risk destroying) the recovery wrapper, and they
// never need to re-run the expensive password-based key derivation either.
//
// All primitives are native Web Crypto (SubtleCrypto): PBKDF2-SHA256 for key
// derivation and AES-GCM (authenticated encryption) for both wrapping and data.
// A legacy read-only path supports migrating vaults created by the old
// crypto-js based (AES-CBC + PBKDF2-SHA1, unauthenticated) implementation.

const ITERATIONS = 600000;
const LEGACY_ITERATIONS = 100000;

// Excludes I, O, 0 and 1 so a key read off a printed page can't be mistranscribed.
const RECOVERY_KEY_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RECOVERY_KEY_LENGTH = 24;
const RECOVERY_KEY_RE = new RegExp(`^[${RECOVERY_KEY_CHARSET}]{${RECOVERY_KEY_LENGTH}}$`);

function bufToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBuf(str) {
  const binary = atob(str);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function hexToBuf(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  return bytes.buffer;
}

function textEncode(str) {
  return new TextEncoder().encode(str);
}

function textDecode(buf) {
  return new TextDecoder().decode(buf);
}

export function normalizeRecoveryKey(input) {
  return String(input ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function formatRecoveryKey(raw) {
  return normalizeRecoveryKey(raw).match(/.{1,4}/g)?.join('-') ?? '';
}

export function isValidRecoveryKey(input) {
  return RECOVERY_KEY_RE.test(normalizeRecoveryKey(input));
}

export function generateRecoveryKey() {
  const array = new Uint32Array(RECOVERY_KEY_LENGTH);
  crypto.getRandomValues(array);
  let raw = '';
  for (let i = 0; i < RECOVERY_KEY_LENGTH; i++) {
    // 2^32 is an exact multiple of the 32-character alphabet, so this modulo is
    // uniform. 24 characters over 32 symbols is 120 bits of entropy.
    raw += RECOVERY_KEY_CHARSET[array[i] % RECOVERY_KEY_CHARSET.length];
  }
  return formatRecoveryKey(raw);
}

async function deriveWrapKey(secret, saltBuf) {
  const keyMaterial = await crypto.subtle.importKey('raw', textEncode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBuf, iterations: ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function wrapDEK(dek, secret) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveWrapKey(secret, salt);
  const wrapped = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, dek);
  return { salt: bufToBase64(salt), iv: bufToBase64(iv), data: bufToBase64(wrapped) };
}

async function unwrapDEK(block, secret) {
  const salt = base64ToBuf(block.salt);
  const iv = base64ToBuf(block.iv);
  const key = await deriveWrapKey(secret, salt);
  const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, base64ToBuf(block.data));
  return new Uint8Array(raw);
}

async function importDEKAsKey(dekBytes, usage) {
  return crypto.subtle.importKey('raw', dekBytes, { name: 'AES-GCM' }, false, [usage]);
}

async function encryptWithDEK(dekBytes, dataObj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await importDEKAsKey(dekBytes, 'encrypt');
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, textEncode(JSON.stringify(dataObj)));
  return { iv: bufToBase64(iv), data: bufToBase64(ciphertext) };
}

async function decryptWithDEK(dekBytes, block) {
  const key = await importDEKAsKey(dekBytes, 'decrypt');
  const iv = base64ToBuf(block.iv);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, base64ToBuf(block.data));
  return JSON.parse(textDecode(plaintext));
}

// Legacy (pre-3.0) format: AES-CBC + PBKDF2-SHA1, hex salt/iv, base64 ciphertext.
// The old format also stored a fast SHA256(password+salt) "hash" field that was
// checked before decrypting — that let a stolen vault file be brute-forced with
// a single cheap hash instead of paying for PBKDF2. We ignore that field entirely
// and rely solely on AES-CBC/PKCS7 padding validation + JSON parsing to detect a
// wrong password, which is what actually gets checked here.
async function decryptLegacyBlock(block, secret) {
  const salt = hexToBuf(block.salt);
  const iv = hexToBuf(block.iv);
  const keyMaterial = await crypto.subtle.importKey('raw', textEncode(secret), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: LEGACY_ITERATIONS, hash: 'SHA-1' },
    keyMaterial,
    { name: 'AES-CBC', length: 256 },
    false,
    ['decrypt']
  );
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, key, base64ToBuf(block.data));
  return JSON.parse(textDecode(plaintext));
}

// Wraps an existing (or brand new) DEK under a master password and a freshly
// generated recovery key, and encrypts `data` under that DEK. Used for initial
// vault creation, password changes, post-recovery re-keying, and legacy migration.
export async function rewrapVault(dek, data, masterPassword) {
  const recoveryKey = generateRecoveryKey();
  const master = await wrapDEK(dek, masterPassword);
  const recovery = await wrapDEK(dek, normalizeRecoveryKey(recoveryKey));
  const dataBlock = await encryptWithDEK(dek, data);
  const wraps = { master, recovery };
  const serialized = JSON.stringify({ version: 3, master, recovery, data: dataBlock });
  return { serialized, recoveryKey, wraps };
}

export async function createVault(masterPassword, data) {
  const dek = crypto.getRandomValues(new Uint8Array(32));
  const { serialized, recoveryKey, wraps } = await rewrapVault(dek, data, masterPassword);
  return { serialized, recoveryKey, wraps, dek };
}

// Re-encrypts only the data block under the already-known DEK, reusing the
// existing master/recovery wraps untouched. This is the routine "save an edit"
// path — no password-based key derivation happens here at all.
export async function saveVaultData(dek, wraps, data) {
  const dataBlock = await encryptWithDEK(dek, data);
  return JSON.stringify({ version: 3, master: wraps.master, recovery: wraps.recovery, data: dataBlock });
}

export async function unlockVault(serialized, masterPassword) {
  let vault;
  try {
    vault = JSON.parse(serialized);
  } catch {
    throw new Error('קובץ הכספת פגום');
  }

  if (vault.version === 3) {
    try {
      const dek = await unwrapDEK(vault.master, masterPassword);
      const data = await decryptWithDEK(dek, vault.data);
      return { data, dek, migrated: false, wraps: { master: vault.master, recovery: vault.recovery } };
    } catch {
      throw new Error('סיסמה ראשית שגויה');
    }
  }

  // Legacy vault: caller is expected to immediately re-encrypt with rewrapVault().
  const legacyBlock = vault.master || vault;
  try {
    const data = await decryptLegacyBlock(legacyBlock, masterPassword);
    return { data, dek: null, migrated: true, wraps: null };
  } catch {
    throw new Error('סיסמה ראשית שגויה');
  }
}

export async function recoverVaultWithKey(serialized, recoveryKeyInput) {
  let vault;
  try {
    vault = JSON.parse(serialized);
  } catch {
    throw new Error('קובץ הכספת פגום');
  }

  if (!vault.recovery) {
    throw new Error('לא הוגדר מפתח שחזור לכספת זו');
  }

  if (vault.version === 3) {
    // Rejected before deriving, so a mistyped key reports the real problem
    // immediately instead of spending ~700ms on PBKDF2 to say "wrong key".
    if (!isValidRecoveryKey(recoveryKeyInput)) {
      throw new Error('מפתח השחזור אינו בפורמט הנכון (24 תווים)');
    }
    try {
      const normalized = normalizeRecoveryKey(recoveryKeyInput);
      const dek = await unwrapDEK(vault.recovery, normalized);
      const data = await decryptWithDEK(dek, vault.data);
      return { data, dek };
    } catch {
      throw new Error('מפתח שחזור שגוי');
    }
  }

  // Legacy recovery block: the original (dashed) string was itself the KDF secret.
  try {
    const data = await decryptLegacyBlock(vault.recovery, recoveryKeyInput.trim().toUpperCase());
    return { data, dek: null };
  } catch {
    throw new Error('מפתח שחזור שגוי');
  }
}
