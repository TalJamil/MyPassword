import { describe, it, expect } from 'vitest';
import { safeExternalUrl } from '../src/utils/url.js';

describe('safeExternalUrl', () => {
  it('accepts ordinary web URLs unchanged', () => {
    expect(safeExternalUrl('https://example.com')).toBe('https://example.com/');
    expect(safeExternalUrl('http://example.com/path?q=1#h')).toBe('http://example.com/path?q=1#h');
    expect(safeExternalUrl('https://sub.domain.co.il/a/b')).toBe('https://sub.domain.co.il/a/b');
  });

  it('adds https:// to a bare hostname', () => {
    expect(safeExternalUrl('example.com')).toBe('https://example.com/');
    expect(safeExternalUrl('  www.example.com/login  ')).toBe('https://www.example.com/login');
  });

  it('refuses schemes that must never become a clickable link', () => {
    // The previous check was `url.startsWith('http')`, which let anything through
    // whose first four letters happened to be "http", and turned everything else
    // into a broken or dangerous href.
    for (const value of [
      'javascript:alert(document.body.innerHTML)',
      'JavaScript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///C:/Windows/System32/config/SAM',
      'vbscript:msgbox(1)',
      'about:blank',
      'chrome://settings',
      'blob:null/abc',
      'ftp://example.com/secret.txt',
      'httpx://example.com',
      'mailto:someone@example.com',
    ]) {
      expect(safeExternalUrl(value)).toBeNull();
    }
  });

  it('refuses empty and non-string input', () => {
    for (const value of ['', '   ', null, undefined, 0, false, {}, []]) {
      expect(safeExternalUrl(value)).toBeNull();
    }
  });

  it('refuses values that cannot be parsed as a URL at all', () => {
    expect(safeExternalUrl('http://')).toBeNull();
    expect(safeExternalUrl('https://')).toBeNull();
    expect(safeExternalUrl('::::')).toBeNull();
  });

  it('refuses stray text that only accidentally parses as a hostname', () => {
    // `new URL('https://' + value)` accepts almost any single word: `0` resolves
    // to 0.0.0.0 and `notes` to a bare host. Neither is a link worth offering.
    for (const value of ['0', 'notes', 'my password', 'ראה בפתק', '.', '..', '-']) {
      expect(safeExternalUrl(value)).toBeNull();
    }
  });

  it('still accepts hosts that legitimately have no dot', () => {
    expect(safeExternalUrl('localhost:3000/admin')).toBe('https://localhost:3000/admin');
    expect(safeExternalUrl('http://localhost:8080')).toBe('http://localhost:8080/');
  });

  it('does not treat a scheme-looking prefix as a host to prepend https to', () => {
    // `mailto:x@y.com` must not silently become `https://mailto:x@y.com`.
    expect(safeExternalUrl('mailto:x@y.com')).toBeNull();
    expect(safeExternalUrl('tel:+972500000000')).toBeNull();
  });
});
