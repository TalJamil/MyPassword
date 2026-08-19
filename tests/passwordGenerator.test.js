import { describe, it, expect } from 'vitest';
import {
  generatePassword,
  getPasswordStrength,
  estimateEntropyBits,
  MIN_LENGTH,
  MAX_LENGTH,
} from '../src/utils/passwordGenerator.js';

const HAS = {
  lower: /[a-z]/,
  upper: /[A-Z]/,
  digit: /\d/,
  symbol: /[^a-zA-Z0-9]/,
};

describe('generatePassword', () => {
  it('honours the requested length', () => {
    for (const length of [8, 12, 16, 24, 32, 64]) {
      expect(generatePassword({ length })).toHaveLength(length);
    }
  });

  it('clamps out-of-range, missing and nonsense lengths instead of failing', () => {
    expect(generatePassword({ length: 1 })).toHaveLength(MIN_LENGTH);
    expect(generatePassword({ length: 9999 })).toHaveLength(MAX_LENGTH);
    expect(generatePassword({ length: 20.7 })).toHaveLength(20);
    expect(generatePassword({ length: NaN })).toHaveLength(16);
    expect(generatePassword({})).toHaveLength(16);
    expect(generatePassword()).toHaveLength(16);
  });

  it('always includes at least one character from every requested class', () => {
    // The old implementation drew every character from the merged alphabet, so
    // a short password could legitimately contain no symbol at all even though
    // symbols were switched on — and then be rejected by the target site.
    for (let i = 0; i < 300; i++) {
      const pw = generatePassword({ length: MIN_LENGTH, uppercase: true, lowercase: true, numbers: true, symbols: true });
      expect(pw).toMatch(HAS.lower);
      expect(pw).toMatch(HAS.upper);
      expect(pw).toMatch(HAS.digit);
      expect(pw).toMatch(HAS.symbol);
    }
  });

  it('excludes every class that was turned off', () => {
    for (let i = 0; i < 100; i++) {
      const digitsOnly = generatePassword({ length: 20, uppercase: false, lowercase: false, numbers: true, symbols: false });
      expect(digitsOnly).toMatch(/^\d{20}$/);

      const noSymbols = generatePassword({ length: 20, symbols: false });
      expect(noSymbols).not.toMatch(HAS.symbol);

      const lowerOnly = generatePassword({ length: 20, uppercase: false, numbers: false, symbols: false });
      expect(lowerOnly).toMatch(/^[a-z]{20}$/);
    }
  });

  it('falls back to lowercase when every class is disabled rather than throwing', () => {
    const pw = generatePassword({ length: 12, uppercase: false, lowercase: false, numbers: false, symbols: false });
    expect(pw).toMatch(/^[a-z]{12}$/);
  });

  it('does not place the guaranteed characters in a fixed order', () => {
    // If the guaranteed one-per-class characters were never shuffled, position 0
    // would always be lowercase, position 1 always uppercase, and so on.
    const firstChars = new Set();
    for (let i = 0; i < 200; i++) {
      firstChars.add(generatePassword({ length: 16 })[0]);
    }
    const classesSeen = [HAS.lower, HAS.upper, HAS.digit, HAS.symbol]
      .filter((re) => [...firstChars].some((c) => re.test(c)));
    expect(classesSeen.length).toBeGreaterThan(1);
  });

  it('does not repeat itself across calls', () => {
    const generated = new Set(Array.from({ length: 500 }, () => generatePassword({ length: 16 })));
    expect(generated.size).toBe(500);
  });

  it('draws characters close to uniformly (no modulo bias)', () => {
    // 26 does not divide 2^32, so `random % 26` over-represents early letters.
    // With ~4000 samples per bucket the skew from a biased draw is small, so this
    // checks the shape of the distribution rather than trying to detect the old
    // bug directly: nothing should be wildly over- or under-represented.
    const counts = new Map();
    const total = 26 * 4000;
    const sample = generatePassword({ length: MAX_LENGTH, uppercase: false, numbers: false, symbols: false });
    let drawn = sample;
    while (drawn.length < total) {
      drawn += generatePassword({ length: MAX_LENGTH, uppercase: false, numbers: false, symbols: false });
    }
    for (const ch of drawn.slice(0, total)) counts.set(ch, (counts.get(ch) ?? 0) + 1);

    expect(counts.size).toBe(26);
    const expected = total / 26;
    for (const count of counts.values()) {
      expect(count).toBeGreaterThan(expected * 0.85);
      expect(count).toBeLessThan(expected * 1.15);
    }
  });

  it('generates a long password quickly', () => {
    const started = performance.now();
    for (let i = 0; i < 500; i++) generatePassword({ length: MAX_LENGTH });
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('getPasswordStrength', () => {
  const scoreOf = (pw) => getPasswordStrength(pw).score;

  it('returns a neutral result for empty input', () => {
    expect(getPasswordStrength('')).toEqual({ score: 0, bits: 0, label: '', color: '' });
    expect(getPasswordStrength(undefined)).toEqual({ score: 0, bits: 0, label: '', color: '' });
  });

  it('rates breach-list passwords as weak no matter their shape', () => {
    // These all pass a naive "length + four character classes" rule.
    for (const pw of ['Password1!', 'P@ssw0rd', 'Qwerty123!', 'Letmein2024', 'iloveyou']) {
      expect(scoreOf(pw)).toBeLessThanOrEqual(2);
      expect(getPasswordStrength(pw).label).toBe('חלשה');
    }
  });

  it('rates repetition and sequences as weak however long they are', () => {
    for (const pw of ['aaaaaaaaaaaaaaaa', 'abcdefghijklmnop', '1234567890123456', 'abcabcabcabcabca', '0987654321']) {
      expect(scoreOf(pw)).toBeLessThanOrEqual(2);
    }
  });

  it('rates generated passwords as strong', () => {
    for (let i = 0; i < 100; i++) {
      expect(scoreOf(generatePassword({ length: 16 }))).toBeGreaterThanOrEqual(5);
    }
  });

  it('never rates anything below the minimum length above weak', () => {
    expect(scoreOf('aB3$xY')).toBeLessThanOrEqual(2);
    expect(scoreOf(generatePassword({ length: MIN_LENGTH }).slice(0, 7))).toBeLessThanOrEqual(2);
  });

  it('increases monotonically with length for random passwords', () => {
    const bitsFor = (length) => {
      const samples = Array.from({ length: 25 }, () => estimateEntropyBits(generatePassword({ length })));
      return samples.reduce((a, b) => a + b, 0) / samples.length;
    };
    const short = bitsFor(8);
    const medium = bitsFor(16);
    const long = bitsFor(32);
    expect(medium).toBeGreaterThan(short);
    expect(long).toBeGreaterThan(medium);
  });

  it('scores a wider alphabet above a narrower one at equal length', () => {
    const lowerOnly = estimateEntropyBits(generatePassword({ length: 16, uppercase: false, numbers: false, symbols: false }));
    const allClasses = estimateEntropyBits(generatePassword({ length: 16 }));
    expect(allClasses).toBeGreaterThan(lowerOnly);
  });

  it('keeps the score inside the 0-6 range the strength bar assumes', () => {
    const samples = ['', 'a', 'aaaa', 'Password1!', generatePassword({ length: 8 }), generatePassword({ length: 64 })];
    for (const pw of samples) {
      const { score } = getPasswordStrength(pw);
      expect(score).toBeGreaterThanOrEqual(0);
      expect(score).toBeLessThanOrEqual(6);
    }
  });

  it('labels and colours stay consistent with the score bands', () => {
    const pairs = [
      [2, 'חלשה', '#ef4444'],
      [4, 'בינונית', '#f59e0b'],
      [6, 'חזקה', '#22c55e'],
    ];
    for (const pw of ['aaaaaaaa', 'trumpet-mango-71', generatePassword({ length: 40 })]) {
      const { score, label, color } = getPasswordStrength(pw);
      const band = pairs.find(([max]) => score <= max);
      expect(label).toBe(band[1]);
      expect(color).toBe(band[2]);
    }
  });

  it('reports entropy in bits alongside the label', () => {
    const strong = getPasswordStrength(generatePassword({ length: 32 }));
    expect(strong.bits).toBeGreaterThan(150);
    expect(Number.isInteger(strong.bits)).toBe(true);
  });
});
