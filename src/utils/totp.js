// Time-based one-time codes (RFC 6238) — what an authenticator app shows.
//
// Everything is computed locally with Web Crypto from the key stored in the
// encrypted vault. There is no network involved and no dependency: the whole
// algorithm is one HMAC over the current 30-second step number.

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ALGORITHMS = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' };

// The most likely wrong paste is the six-digit code itself, and one made only
// of the digits 2-7 is technically valid base32. No service issues a key this
// short, so a minimum length is what tells the two apart.
const MIN_KEY_CHARS = 10;

export const TOTP_ERRORS = {
  'invalid-key': 'המפתח אינו תקין. הדבק את מפתח ההגדרה שהאתר מציג (אותיות A-Z וספרות 2-7), לא את הקוד בן 6 הספרות.',
  unsupported: 'סוג הקוד הזה אינו נתמך. נדרש מפתח 2FA מבוסס זמן (TOTP).',
};

function decodeBase32(text) {
  const bytes = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text) {
    buffer = (buffer << 5) | BASE32.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
      buffer &= (1 << bits) - 1;
    }
  }
  return new Uint8Array(bytes);
}

// Accepts either the bare setup key a site shows ("JBSW Y3DP ...", any case and
// grouping) or a full otpauth:// link, which can also carry a non-default code
// length, period or hash. Returns { key, secret, digits, period, algorithm } or
// { error }.
export function parseTotp(value) {
  const input = String(value ?? '').trim();
  let rawKey = input;
  let digits = 6;
  let period = 30;
  let algorithm = 'SHA1';

  if (/^otpauth/i.test(input)) {
    const match = /^otpauth:\/\/totp\/[^?]*\?([^#]*)/i.exec(input);
    if (!match) return { error: 'unsupported' };
    const params = new URLSearchParams(match[1]);
    rawKey = params.get('secret') ?? '';
    digits = Number(params.get('digits') ?? 6);
    period = Number(params.get('period') ?? 30);
    algorithm = (params.get('algorithm') ?? 'SHA1').toUpperCase().replace('-', '');
    if (
      !Number.isInteger(digits) || digits < 6 || digits > 8
      || !Number.isInteger(period) || period < 1 || period > 3600
      || !Object.hasOwn(ALGORITHMS, algorithm)
    ) {
      return { error: 'unsupported' };
    }
  }

  const secret = rawKey.toUpperCase().replace(/[\s-]/g, '').replace(/=+$/, '');
  if (secret.length < MIN_KEY_CHARS || !/^[A-Z2-7]+$/.test(secret)) {
    return { error: 'invalid-key' };
  }
  return { key: decodeBase32(secret), secret, digits, period, algorithm };
}

export function totpStep(config, now = Date.now()) {
  return Math.floor(now / 1000 / config.period);
}

export function totpSecondsLeft(config, now = Date.now()) {
  return config.period - (Math.floor(now / 1000) % config.period);
}

export async function generateTotp(config, now = Date.now()) {
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(totpStep(config, now)));

  const hmacKey = await crypto.subtle.importKey(
    'raw',
    config.key,
    { name: 'HMAC', hash: ALGORITHMS[config.algorithm] },
    false,
    ['sign'],
  );
  const mac = new DataView(await crypto.subtle.sign('HMAC', hmacKey, new Uint8Array(counter.buffer)));
  const offset = mac.getUint8(mac.byteLength - 1) & 0x0f;
  const number = mac.getUint32(offset) & 0x7fffffff;
  return String(number % 10 ** config.digits).padStart(config.digits, '0');
}

// "123456" -> "123 456", the way authenticator apps show it.
export function formatTotp(code) {
  const half = Math.ceil(code.length / 2);
  return `${code.slice(0, half)} ${code.slice(half)}`;
}
