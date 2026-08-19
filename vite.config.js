import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Production Content-Security-Policy.
//
// The app is entirely offline, so the policy can be about as tight as a policy
// gets: no network destinations at all, no eval, no plugins, no framing.
// `img-src data:` is required because folder and entry icons are stored as data
// URLs inside the encrypted vault, and `style-src 'unsafe-inline'` because the
// UI drives strength bars and the security score ring through inline CSS custom
// properties. Neither widens the exfiltration surface.
//
// It is injected at build time rather than written into index.html because the
// Vite dev server needs http/ws for its HMR client, which this policy forbids.
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "media-src 'none'",
  "worker-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function strictCsp() {
  return {
    name: 'mypassword-strict-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return {
        html,
        tags: [
          {
            tag: 'meta',
            attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
            injectTo: 'head-prepend',
          },
        ],
      };
    },
  };
}

export default defineConfig({
  plugins: [react(), strictCsp()],
  base: './',
  build: {
    outDir: 'dist',
    // Keeps decrypted-secret handling code out of any .map file shipped to
    // users, and avoids leaking original sources in the installer.
    sourcemap: false,
    target: 'chrome120',
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  test: {
    // Node is the default so crypto tests run against the same Web Crypto
    // implementation the app uses, with no jsdom shims in between. UI test
    // files opt into jsdom with a `@vitest-environment jsdom` docblock.
    environment: 'node',
    include: ['tests/**/*.test.{js,jsx}'],
    setupFiles: ['tests/setup.js'],
    restoreMocks: true,
  },
});
