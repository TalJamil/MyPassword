// Password generation and strength estimation.
//
// Generation is uniform over the selected alphabet (rejection sampling, not
// `% chars.length`, which quietly favours the first `2^32 % n` characters), and
// guarantees at least one character from every class the user asked for —
// otherwise "include symbols" is a suggestion rather than a requirement, and a
// generated password can silently fail a site's complexity rules.
//
// Strength is estimated from entropy rather than by counting satisfied rules,
// so `Password1!` is not reported as strong just because it contains four
// character classes.

const LOWERCASE = 'abcdefghijklmnopqrstuvwxyz';
const UPPERCASE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const NUMBERS = '0123456789';
const SYMBOLS = '!@#$%^&*()_+-=[]{}|;:,.<>?';

export const MIN_LENGTH = 8;
export const MAX_LENGTH = 64;

// Uniform integer in [0, max). Values in the final incomplete block of the
// 32-bit range are discarded instead of folded back in with a modulo.
function randomInt(max) {
  if (max <= 0) throw new Error('randomInt: max must be positive');
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  let value;
  do {
    crypto.getRandomValues(buf);
    value = buf[0];
  } while (value >= limit);
  return value % max;
}

function randomChar(chars) {
  return chars[randomInt(chars.length)];
}

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export function generatePassword(options = {}) {
  const {
    uppercase = true,
    lowercase = true,
    numbers = true,
    symbols = true,
  } = options;

  const requested = Number(options.length);
  const length = Number.isFinite(requested)
    ? Math.min(MAX_LENGTH, Math.max(MIN_LENGTH, Math.floor(requested)))
    : 16;

  const pools = [];
  if (lowercase) pools.push(LOWERCASE);
  if (uppercase) pools.push(UPPERCASE);
  if (numbers) pools.push(NUMBERS);
  if (symbols) pools.push(SYMBOLS);
  // Every class turned off would mean an empty alphabet; lowercase is the least
  // surprising thing to fall back to.
  if (pools.length === 0) pools.push(LOWERCASE);

  const alphabet = pools.join('');

  // One guaranteed character per requested class, the remainder drawn from the
  // full alphabet, then shuffled so the guaranteed ones aren't always in front.
  const chars = pools.slice(0, length).map(randomChar);
  while (chars.length < length) chars.push(randomChar(alphabet));

  return shuffle(chars).join('');
}

// ---------------------------------------------------------------------------
// Strength estimation
// ---------------------------------------------------------------------------

// Passwords that appear at the top of every breach corpus. Anything matching
// one of these is guessed immediately regardless of how long it is, so its
// effective entropy is close to zero no matter what the character classes say.
const COMMON_PASSWORDS = new Set([
  'password', 'passwort', 'password1', 'passw0rd', '123456', '1234567', '12345678',
  '123456789', '1234567890', '12345', '111111', '000000', 'qwerty', 'qwertyuiop',
  'qwerty123', 'abc123', 'letmein', 'welcome', 'monkey', 'dragon', 'iloveyou',
  'admin', 'administrator', 'root', 'login', 'master', 'sunshine', 'princess',
  'football', 'baseball', 'shadow', 'michael', 'jennifer', 'superman', 'batman',
  'trustno1', 'starwars', 'whatever', 'zaq12wsx', 'asdfgh', 'asdfghjkl', 'zxcvbnm',
  '1q2w3e4r', 'qazwsx', 'aa123456', 'pokemon', 'hello', 'freedom', 'ninja',
  'ahava', 'israel', 'sisma', 'sisma123',
]);

const LEET_MAP = { 0: 'o', 1: 'l', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', $: 's', '@': 'a', '!': 'i' };

function deLeet(value) {
  return value.replace(/[0134578$@!]/g, (c) => LEET_MAP[c] ?? c);
}

// Strips a trailing run of digits and punctuation, so `password2024!` is
// recognised as the common word it is built on.
function stripDecoration(value) {
  return value.replace(/[\d\W_]+$/u, '').replace(/^[\d\W_]+/u, '');
}

function isCommon(password) {
  const lower = password.toLowerCase();
  for (const candidate of new Set([lower, deLeet(lower), stripDecoration(lower), stripDecoration(deLeet(lower))])) {
    if (candidate.length >= 3 && COMMON_PASSWORDS.has(candidate)) return true;
  }
  return false;
}

function poolSize(password) {
  let size = 0;
  if (/[a-z]/.test(password)) size += 26;
  if (/[A-Z]/.test(password)) size += 26;
  if (/\d/.test(password)) size += 10;
  if (/[^a-zA-Z0-9]/.test(password)) size += 33;
  return size || 1;
}

// Length of the shortest string that, repeated, produces the whole password —
// `abcabcabc` carries the entropy of `abc`, not of nine characters.
function repeatingUnitLength(password) {
  for (let unit = 1; unit <= password.length / 2; unit++) {
    if (password.length % unit !== 0) continue;
    const candidate = password.slice(0, unit);
    if (candidate.repeat(password.length / unit) === password) return unit;
  }
  return password.length;
}

// Counts characters that continue an ascending or descending run of adjacent
// code points (`abcd`, `4321`). Each such character is worth far less than a
// freely chosen one.
function sequentialRunChars(password) {
  let count = 0;
  let direction = 0;
  for (let i = 1; i < password.length; i++) {
    const delta = password.charCodeAt(i) - password.charCodeAt(i - 1);
    if (delta === direction && (delta === 1 || delta === -1)) {
      count++;
    } else if (delta === 1 || delta === -1) {
      direction = delta;
    } else {
      direction = 0;
    }
  }
  return count;
}

export function estimateEntropyBits(password) {
  if (!password) return 0;
  if (isCommon(password)) return Math.min(8, password.length);

  const effectiveLength = repeatingUnitLength(password);
  const bitsPerChar = Math.log2(poolSize(password));

  // Discount characters that are merely continuing a run, and characters that
  // repeat one already seen — both are cheap for a guesser to enumerate.
  const distinct = new Set(password).size;
  const repetitionFactor = Math.min(1, (distinct + 1) / Math.min(password.length, distinct * 2 || 1));
  const sequential = sequentialRunChars(password.slice(0, effectiveLength));
  const chargeable = Math.max(1, effectiveLength - sequential * 0.75);

  return chargeable * bitsPerChar * repetitionFactor;
}

// Score stays on the historical 0-6 scale (0-2 weak, 3-4 medium, 5-6 strong) so
// the security dashboard's `score <= 2` weak check keeps its meaning.
const BAND_THRESHOLDS = [28, 36, 45, 60, 75, 100];

export function getPasswordStrength(password) {
  if (!password) return { score: 0, bits: 0, label: '', color: '' };

  const bits = estimateEntropyBits(password);
  let score = 0;
  while (score < BAND_THRESHOLDS.length && bits >= BAND_THRESHOLDS[score]) score++;

  // A password below the minimum accepted length can never read above "weak",
  // however varied its characters are.
  if (password.length < MIN_LENGTH) score = Math.min(score, 2);

  const rounded = Math.round(bits);
  if (score <= 2) return { score, bits: rounded, label: 'חלשה', color: '#ef4444' };
  if (score <= 4) return { score, bits: rounded, label: 'בינונית', color: '#f59e0b' };
  return { score, bits: rounded, label: 'חזקה', color: '#22c55e' };
}
