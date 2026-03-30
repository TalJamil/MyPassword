import CryptoJS from 'crypto-js';

const ITERATIONS = 100000;
const KEY_SIZE = 256 / 32;

function deriveKey(password, salt) {
  return CryptoJS.PBKDF2(password, salt, {
    keySize: KEY_SIZE,
    iterations: ITERATIONS,
  });
}

function encryptData(data, password) {
  const salt = CryptoJS.lib.WordArray.random(128 / 8);
  const key = deriveKey(password, salt);
  const iv = CryptoJS.lib.WordArray.random(128 / 8);

  const encrypted = CryptoJS.AES.encrypt(JSON.stringify(data), key, {
    iv,
    mode: CryptoJS.mode.CBC,
    padding: CryptoJS.pad.Pkcs7,
  });

  return {
    salt: salt.toString(),
    iv: iv.toString(),
    data: encrypted.toString(),
    hash: CryptoJS.SHA256(password + salt.toString()).toString(),
  };
}

function decryptData(block, password) {
  const { salt, iv, data, hash } = block;

  const checkHash = CryptoJS.SHA256(password + salt).toString();
  if (checkHash !== hash) {
    return null;
  }

  const key = deriveKey(password, CryptoJS.enc.Hex.parse(salt));
  const decrypted = CryptoJS.AES.decrypt(data, key, {
    iv: CryptoJS.enc.Hex.parse(iv),
    mode: CryptoJS.mode.CBC,
    padding: CryptoJS.pad.Pkcs7,
  });

  return JSON.parse(decrypted.toString(CryptoJS.enc.Utf8));
}

export function generateRecoveryKey() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const array = new Uint32Array(24);
  crypto.getRandomValues(array);
  let key = '';
  for (let i = 0; i < 24; i++) {
    if (i > 0 && i % 4 === 0) key += '-';
    key += chars[array[i] % chars.length];
  }
  return key;
}

export function encryptVault(data, masterPassword, recoveryKey) {
  const vault = {
    master: encryptData(data, masterPassword),
  };
  if (recoveryKey) {
    vault.recovery = encryptData(data, recoveryKey);
  }
  return JSON.stringify(vault);
}

export function decryptVault(encryptedStr, masterPassword) {
  const vault = JSON.parse(encryptedStr);
  const block = vault.master || vault;

  const result = decryptData(block, masterPassword);
  if (!result) {
    throw new Error('סיסמה ראשית שגויה');
  }
  return result;
}

export function decryptVaultWithRecovery(encryptedStr, recoveryKey) {
  const vault = JSON.parse(encryptedStr);
  if (!vault.recovery) {
    throw new Error('לא הוגדר מפתח שחזור לכספת זו');
  }

  const result = decryptData(vault.recovery, recoveryKey);
  if (!result) {
    throw new Error('מפתח שחזור שגוי');
  }
  return result;
}
