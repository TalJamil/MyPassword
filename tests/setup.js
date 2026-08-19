// Shared test setup.
//
// The crypto tests deliberately run in the plain `node` environment so they
// exercise the same Web Crypto implementation the app uses, with no jsdom shim
// in between. Node provides `crypto.subtle`, `TextEncoder` and `TextDecoder`
// globally; `btoa`/`atob` are also global from Node 16 on. The only thing
// missing under jsdom is a Web Crypto with `subtle`, which is patched in below.

import { webcrypto } from 'node:crypto';

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

// jsdom does not implement randomUUID on its crypto shim in every version.
if (typeof globalThis.crypto.randomUUID !== 'function') {
  globalThis.crypto.randomUUID = () => webcrypto.randomUUID();
}
