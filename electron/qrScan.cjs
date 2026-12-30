// Reading a 2FA setup QR code, from the screen or from an image file.
//
// This happens in the main process on purpose. A capture of the whole screen
// can contain anything, so the pixels never reach the renderer and are never
// written to disk: only the text of a 2FA code leaves this module, and any
// other QR code that happens to be visible is reported as "not 2FA".

const { desktopCapturer, nativeImage, screen } = require('electron');
const fs = require('fs');
const { prepareZXingModule, readBarcodes } = require('zxing-wasm/reader');

const CAPTURE_DELAYS_MS = [300, 500, 1000];

// Handing over the binary that ships with the app matters: left to itself the
// library downloads it from a CDN, and this app never touches the network.
let decoderReady = false;
function prepareDecoder() {
  if (decoderReady) return;
  const wasm = fs.readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'));
  prepareZXingModule({ overrides: { wasmBinary: new Uint8Array(wasm).buffer } });
  decoderReady = true;
}

// Resolves to { text } | { error: 'no-qr' | 'not-2fa' }.
async function findTotpQr(image) {
  prepareDecoder();
  const { width, height } = image.getSize();
  // The bitmap is BGRA rather than RGBA, which makes no difference to reading
  // a black and white code.
  const data = new Uint8ClampedArray(image.toBitmap());
  const codes = await readBarcodes(
    { data, width, height },
    { formats: ['QRCode'], maxNumberOfSymbols: 20 },
  );
  const totp = codes.find((code) => /^otpauth/i.test(code.text));
  if (totp) return { text: totp.text };
  return { error: codes.length > 0 ? 'not-2fa' : 'no-qr' };
}

async function scanImageFile(filePath) {
  const image = nativeImage.createFromPath(filePath);
  if (image.isEmpty()) return { error: 'read-failed' };
  return findTotpQr(image);
}

async function captureScreens() {
  const sizes = screen.getAllDisplays().map((d) => ({
    width: Math.round(d.size.width * d.scaleFactor),
    height: Math.round(d.size.height * d.scaleFactor),
  }));
  const thumbnailSize = {
    width: Math.max(...sizes.map((s) => s.width)),
    height: Math.max(...sizes.map((s) => s.height)),
  };
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize });
  return sources.map((s) => s.thumbnail).filter((image) => !image.isEmpty());
}

// The app's own window is hidden while scanning, since it is usually sitting
// right on top of the browser that shows the code.
//
// One capture is not enough: a browser that was completely covered stops
// painting, and needs a moment after being uncovered before its page is really
// on screen. So this looks again a few times before giving up.
async function scanScreens(win) {
  let error = 'capture-failed';
  win?.hide();
  try {
    for (const delay of CAPTURE_DELAYS_MS) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      for (const image of await captureScreens()) {
        const result = await findTotpQr(image);
        if (result.text) return result;
        if (error !== 'not-2fa') error = result.error;
      }
    }
  } finally {
    if (win && !win.isDestroyed()) win.show();
  }
  return { error };
}

module.exports = { scanImageFile, scanScreens };
