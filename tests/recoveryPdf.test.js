import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import {
  generateRecoveryKey,
  normalizeRecoveryKey as srcNormalize,
  formatRecoveryKey as srcFormat,
  isValidRecoveryKey as srcIsValid,
} from '../src/utils/crypto.js';

const require = createRequire(import.meta.url);
const pdf = require('../electron/recoveryPdf.cjs');

// A minimal but structurally real PDF trailer, so the append logic is exercised
// against something shaped like Chromium's output rather than an opaque blob.
function fakePdf(body = 'stream content') {
  return Buffer.from(
    `%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n${body}\n` +
    `xref\n0 2\ntrailer\n<< /Size 2 >>\nstartxref\n42\n%%EOF\n`,
    'latin1',
  );
}

describe('recovery key helpers agree with the renderer implementation', () => {
  // The main process cannot import the ESM module in src/, so it carries its own
  // copy of these three functions. They must not drift apart, or a key written
  // into a PDF would stop matching the key the vault was wrapped with.
  it('normalizes, formats and validates identically for generated keys', () => {
    for (let i = 0; i < 200; i++) {
      const key = generateRecoveryKey();
      expect(pdf.normalizeRecoveryKey(key)).toBe(srcNormalize(key));
      expect(pdf.formatRecoveryKey(key)).toBe(srcFormat(key));
      expect(pdf.isValidRecoveryKey(key)).toBe(srcIsValid(key));
    }
  });

  it('agrees on malformed input too', () => {
    const cases = ['', ' ', null, undefined, 'abc', 'AAAA-BBBB', 'IIII-OOOO-0000-1111-AAAA-BBBB',
      'aaaa bbbb cccc dddd eeee ffff', `${generateRecoveryKey()}X`];
    for (const value of cases) {
      expect(pdf.normalizeRecoveryKey(value)).toBe(srcNormalize(value));
      expect(pdf.isValidRecoveryKey(value)).toBe(srcIsValid(value));
    }
  });
});

describe('embedRecoveryKey / extractRecoveryKey', () => {
  it('round-trips a key through a PDF buffer', () => {
    const key = generateRecoveryKey();
    const out = pdf.embedRecoveryKey(fakePdf(), key);
    expect(pdf.extractRecoveryKey(out)).toBe(key);
  });

  it('leaves the original PDF bytes completely untouched', () => {
    const original = fakePdf();
    const out = pdf.embedRecoveryKey(original, generateRecoveryKey());
    // Appending, never inserting: every byte offset in the PDF cross-reference
    // table is absolute, so a single inserted byte earlier in the file would
    // invalidate the whole document.
    expect(out.subarray(0, original.length).equals(original)).toBe(true);
    expect(out.length).toBeGreaterThan(original.length);
  });

  it('keeps startxref inside the trailer window readers actually scan', () => {
    const out = pdf.embedRecoveryKey(fakePdf(), generateRecoveryKey());
    const tail = out.subarray(out.length - 1024).toString('latin1');
    expect(tail).toContain('startxref');
    expect(tail).toContain('%%EOF');
    // The marker adds only a few dozen bytes, leaving a wide margin.
    expect(out.length - out.lastIndexOf(Buffer.from('startxref'))).toBeLessThan(200);
  });

  it('still starts with a valid PDF header after embedding', () => {
    const out = pdf.embedRecoveryKey(fakePdf(), generateRecoveryKey());
    expect(pdf.isPdf(out)).toBe(true);
  });

  it('returns null for a PDF that carries no marker', () => {
    expect(pdf.extractRecoveryKey(fakePdf())).toBeNull();
  });

  it('returns null rather than throwing for junk input', () => {
    expect(pdf.extractRecoveryKey(Buffer.alloc(0))).toBeNull();
    expect(pdf.extractRecoveryKey(Buffer.from('hello world'))).toBeNull();
    expect(pdf.extractRecoveryKey(null)).toBeNull();
    expect(pdf.extractRecoveryKey('a string, not a buffer')).toBeNull();
  });

  it('finds the marker in a large PDF, not just a small one', () => {
    const key = generateRecoveryKey();
    const big = pdf.embedRecoveryKey(fakePdf('x'.repeat(2 * 1024 * 1024)), key);
    expect(big.length).toBeGreaterThan(2 * 1024 * 1024);
    expect(pdf.extractRecoveryKey(big)).toBe(key);
  });

  it('ignores a truncated or corrupted marker instead of returning a bad key', () => {
    const key = generateRecoveryKey();
    const out = pdf.embedRecoveryKey(fakePdf(), key);

    const truncated = out.subarray(0, out.length - 12);
    expect(pdf.extractRecoveryKey(truncated)).toBeNull();

    const corrupted = Buffer.from(out);
    corrupted[corrupted.length - 4] = '!'.charCodeAt(0);
    expect(pdf.extractRecoveryKey(corrupted)).toBeNull();
  });

  it('takes the last marker when a file somehow carries two', () => {
    const first = generateRecoveryKey();
    const second = generateRecoveryKey();
    const doubled = pdf.embedRecoveryKey(pdf.embedRecoveryKey(fakePdf(), first), second);
    expect(pdf.extractRecoveryKey(doubled)).toBe(second);
  });

  it('refuses to embed anything that is not a valid recovery key', () => {
    for (const bad of ['', 'AAAA', 'IIII-OOOO-0000-1111-AAAA-BBBB', null, 42]) {
      expect(() => pdf.embedRecoveryKey(fakePdf(), bad)).toThrow(/invalid recovery key/);
    }
  });

  it('refuses a non-buffer PDF', () => {
    expect(() => pdf.embedRecoveryKey('not a buffer', generateRecoveryKey())).toThrow(/expected a Buffer/);
  });

  it('accepts an unformatted key and stores it dash-grouped', () => {
    const key = generateRecoveryKey();
    const out = pdf.embedRecoveryKey(fakePdf(), key.replace(/-/g, '').toLowerCase());
    expect(pdf.extractRecoveryKey(out)).toBe(key);
  });
});

describe('buildRecoveryDocumentHtml', () => {
  const key = generateRecoveryKey();
  const html = pdf.buildRecoveryDocumentHtml({ recoveryKey: key, createdAt: new Date('2026-03-04T09:07:00') });

  it('prints the key so it can be transcribed from paper', () => {
    expect(html).toContain(key);
    // And each four-character group separately, for hand transcription.
    for (const group of srcNormalize(key).match(/.{4}/g)) {
      expect(html).toContain(`<b>${group}</b>`);
    }
  });

  it('is a self-contained offline document', () => {
    // Nothing may be fetched when the PDF is rendered: no scripts, no remote
    // stylesheets, fonts or images. The renderer also runs with JavaScript off.
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toMatch(/<link\b/i);
    expect(html).not.toMatch(/@import/i);
    expect(html).not.toMatch(/url\(/i);
  });

  it('is laid out right-to-left for Hebrew', () => {
    expect(html).toContain('lang="he"');
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('size: A4');
  });

  it('tells the user how to use the file and what the risks are', () => {
    expect(html).toContain('שכחתי סיסמה');
    expect(html).toContain('ענן');
    expect(html).toContain(pdf.isValidRecoveryKey(key) ? 'מפתח השחזור' : '');
  });

  it('stamps a readable creation date', () => {
    expect(html).toContain('04/03/2026 09:07');
  });

  it('refuses to render an invalid key rather than producing a useless PDF', () => {
    expect(() => pdf.buildRecoveryDocumentHtml({ recoveryKey: 'nope' })).toThrow(/invalid recovery key/);
    expect(() => pdf.buildRecoveryDocumentHtml({})).toThrow(/invalid recovery key/);
  });

  it('cannot be used to inject markup, because the key charset is validated first', () => {
    expect(() => pdf.buildRecoveryDocumentHtml({ recoveryKey: '<script>alert(1)</script>' }))
      .toThrow(/invalid recovery key/);
  });
});

describe('isPdf', () => {
  it('recognises a PDF header and nothing else', () => {
    expect(pdf.isPdf(fakePdf())).toBe(true);
    expect(pdf.isPdf(Buffer.from('%PDF-1.4 trailing'))).toBe(true);
    expect(pdf.isPdf(Buffer.from('PK zip file'))).toBe(false);
    expect(pdf.isPdf(Buffer.from(''))).toBe(false);
    expect(pdf.isPdf('%PDF-1.7')).toBe(false);
  });
});
