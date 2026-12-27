import { describe, it, expect } from 'vitest';
import { isPasswordOld, passwordAgeDays } from '../src/utils/passwordAge.js';

const DAY = 1000 * 60 * 60 * 24;
const NOW = Date.UTC(2026, 0, 1);
const daysAgo = (days) => NOW - days * DAY;

describe('password age', () => {
  it('is not reset by an edit that leaves the password alone', () => {
    const entry = { password: 'x', createdAt: daysAgo(200), updatedAt: daysAgo(0), passwordHistory: [] };
    expect(passwordAgeDays(entry, NOW)).toBe(200);
    expect(isPasswordOld(entry, NOW)).toBe(true);
  });

  it('counts from the most recent password change', () => {
    const entry = {
      password: 'x',
      createdAt: daysAgo(400),
      updatedAt: daysAgo(1),
      passwordHistory: [
        { password: 'b', changedAt: daysAgo(10) },
        { password: 'a', changedAt: daysAgo(300) },
      ],
    };
    expect(passwordAgeDays(entry, NOW)).toBe(10);
    expect(isPasswordOld(entry, NOW)).toBe(false);
  });

  it('warns from day 90, not before', () => {
    expect(isPasswordOld({ password: 'x', createdAt: daysAgo(89) }, NOW)).toBe(false);
    expect(isPasswordOld({ password: 'x', createdAt: daysAgo(90) }, NOW)).toBe(true);
  });

  it('copes with entries missing dates or a password', () => {
    expect(isPasswordOld({ password: 'x', updatedAt: daysAgo(100) }, NOW)).toBe(true);
    expect(isPasswordOld({ password: 'x' }, NOW)).toBe(false);
    expect(isPasswordOld({ password: '', createdAt: daysAgo(500) }, NOW)).toBe(false);
  });
});
