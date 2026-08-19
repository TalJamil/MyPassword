// Normalizes a user-typed URL from a vault entry into something safe to render
// as a link, or null if it cannot be.
//
// Vault entries hold whatever the user typed, and that string ends up in an
// `href`. The old check — `url.startsWith('http') ? url : 'https://' + url` —
// let anything beginning with the letters "http" through unexamined ("httpx:…",
// "http:@evil.com") and produced nonsense links for anything else. Parsing the
// value and allowing only http/https means a stored `javascript:` or `file:`
// URL is never turned into a clickable link at all.
//
// The main process independently refuses to open anything but http/https/mailto,
// so this is the display-side half of the same rule, not the only line.
// A scheme-less value is only treated as a host if it actually looks like one.
// Without this, `new URL('https://' + value)` happily accepts almost any single
// word — `0` becomes https://0.0.0.0/ and `notes` becomes https://notes/ — so
// stray text in the URL field would render as a confident but broken link.
const LOOKS_LIKE_HOST = /^(?:localhost|[a-zA-Z0-9¡-￿-]+(?:\.[a-zA-Z0-9¡-￿-]+)+)(?::\d+)?(?:[/?#]|$)/;
const SCHEME = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;

export function safeExternalUrl(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value) return null;

  // `localhost:3000/admin` and `mailto:someone@example.com` are both "word,
  // colon, more text". Only the second is a scheme; the first is a host and a
  // port, which is how a browser address bar reads it too. Anything followed by
  // a bare number is treated as host:port.
  const scheme = value.match(SCHEME);
  const hasScheme = Boolean(scheme) && !/^\d+(?:[/?#]|$)/.test(value.slice(scheme[0].length));
  if (!hasScheme && !LOOKS_LIKE_HOST.test(value)) return null;

  try {
    const parsed = new URL(hasScheme ? value : `https://${value}`);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch {
    // Not a parseable URL — report it as unusable.
  }
  return null;
}
