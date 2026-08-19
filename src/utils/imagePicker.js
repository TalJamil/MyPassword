// Picks an image and returns it as a data URL, or an error code.
//
// Icons are stored inline in the encrypted vault, which means every byte here is
// re-encrypted on every subsequent save — so the main process caps the file size
// and refuses SVG (a script-bearing document format, not just pixels). The
// browser fallback exists only for running the UI outside Electron in
// development and applies the same limit.

const MAX_BYTES = 2 * 1024 * 1024;

export const IMAGE_PICKER_ERRORS = {
  'too-large': 'התמונה גדולה מדי (מקסימום 2MB).',
  unsupported: 'סוג הקובץ אינו נתמך. בחר PNG, JPG, GIF, WEBP או ICO.',
  'read-failed': 'קריאת התמונה נכשלה.',
};

function pickInBrowser() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/gif,image/webp,image/x-icon';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve({ canceled: true });
      if (file.size > MAX_BYTES) return resolve({ error: 'too-large' });
      const reader = new FileReader();
      reader.onload = () => resolve({ dataUrl: String(reader.result) });
      reader.onerror = () => resolve({ error: 'read-failed' });
      reader.readAsDataURL(file);
    };
    input.click();
  });
}

// Resolves to { dataUrl } | { error } | { canceled: true }
export async function pickImageDataUrl() {
  const pick = window.electronAPI?.pickImage;
  if (!pick) return pickInBrowser();
  const result = await pick();
  if (!result) return { canceled: true };
  return result;
}
