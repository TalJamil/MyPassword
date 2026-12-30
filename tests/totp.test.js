import { describe, it, expect } from 'vitest';
import {
  parseTotp, generateTotp, totpSecondsLeft, formatTotp,
} from '../src/utils/totp.js';

// RFC 6238 appendix B: ASCII "1234567890" repeated to the hash's block length.
const SECRETS = {
  SHA1: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
  SHA256: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA',
  SHA512: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA',
};
const uri = (alg) => `otpauth://totp/Test:me?secret=${SECRETS[alg]}&digits=8&algorithm=${alg}`;

describe('generateTotp', () => {
  it.each([
    ['SHA1', 59, '94287082'],
    ['SHA256', 59, '46119246'],
    ['SHA512', 59, '90693936'],
    ['SHA1', 1111111109, '07081804'],
    ['SHA256', 1111111109, '68084774'],
    ['SHA512', 1111111109, '25091201'],
    ['SHA1', 20000000000, '65353130'],
    ['SHA256', 20000000000, '77737706'],
    ['SHA512', 20000000000, '47863826'],
  ])('matches the RFC 6238 vector %s at %i', async (alg, seconds, expected) => {
    expect(await generateTotp(parseTotp(uri(alg)), seconds * 1000)).toBe(expected);
  });

  it('gives six digits for a bare key', async () => {
    expect(await generateTotp(parseTotp(SECRETS.SHA1), 59_000)).toBe('287082');
  });
});

describe('parseTotp', () => {
  it('ignores case, spaces, dashes and padding', () => {
    expect(parseTotp(' jbsw y3dp-ehpk 3pxp== ').secret).toBe('JBSWY3DPEHPK3PXP');
  });

  it('reads the period from an otpauth link', () => {
    expect(parseTotp('otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&period=60')).toMatchObject({ period: 60, digits: 6 });
  });

  it.each(['', '123456', '234567', 'not a key!', 'otpauth://totp/a?issuer=x'])('rejects %j as a key', (value) => {
    expect(parseTotp(value).error).toBe('invalid-key');
  });

  it.each([
    'otpauth://hotp/a?secret=JBSWY3DPEHPK3PXP&counter=1',
    'otpauth-migration://offline?data=abc',
    'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&period=0',
    'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&digits=20',
    'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&algorithm=MD5',
  ])('refuses %s instead of showing wrong codes', (value) => {
    expect(parseTotp(value).error).toBe('unsupported');
  });
});

it('counts down to the next step and groups the digits', () => {
  const config = parseTotp(SECRETS.SHA1);
  expect(totpSecondsLeft(config, 0)).toBe(30);
  expect(totpSecondsLeft(config, 29_999)).toBe(1);
  expect(formatTotp('123456')).toBe('123 456');
});
