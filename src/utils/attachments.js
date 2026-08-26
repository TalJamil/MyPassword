// Documents stored inside an entry.
//
// Attachments live in the vault itself, as base64 next to the entry, for the
// same reason icons do: the vault file is a single self-contained encrypted
// envelope, and "export a backup" is a plain copy of that file. A document kept
// in a side-file would be left behind by every backup and every move to another
// machine — and would have to be encrypted separately anyway.
//
// The cost of that choice is that every byte here is re-encrypted and rewritten
// on each subsequent vault save, so the sizes below are deliberately modest.
// They are the reason a 60 MB scan is refused rather than silently making every
// later edit slow.

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ENTRY_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export const ATTACHMENT_ERRORS = {
  'too-large': `הקובץ גדול מדי (מקסימום ${Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024)}MB לקובץ).`,
  'entry-full': `סך הקבצים בכרטיסייה חורג מהמותר (מקסימום ${Math.round(MAX_ENTRY_ATTACHMENT_BYTES / 1024 / 1024)}MB).`,
  unsupported: 'סוג הקובץ אינו נתמך.',
  'read-failed': 'קריאת הקובץ נכשלה.',
  'write-failed': 'שמירת הקובץ נכשלה.',
  unavailable: 'שמירת קבצים זמינה רק באפליקציית שולחן העבודה.',
};

// Extensions are the gate, not the MIME the OS reports — a file picker on
// Windows will happily hand back an empty MIME for .docx. SVG is excluded for
// the same reason it is excluded from icons: it is a script-bearing document
// format, and this one gets rendered in a preview.
export const DOCUMENT_MIME = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text',
  rtf: 'application/rtf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  log: 'text/plain',
  json: 'application/json',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
};

export const DOCUMENT_EXTENSIONS = Object.keys(DOCUMENT_MIME);

const TEXT_EXTENSIONS = new Set(['txt', 'md', 'csv', 'log', 'json']);
const DOC_EXTENSIONS = new Set(['doc', 'docx', 'odt', 'rtf', 'xls', 'xlsx']);

export function fileExtension(name) {
  const match = /\.([a-z0-9]+)$/i.exec(String(name ?? ''));
  return match ? match[1].toLowerCase() : '';
}

// 'image' | 'pdf' | 'doc' | 'text' | 'other' — drives which icon the row gets
// and whether a preview is offered at all.
export function attachmentKind(attachment) {
  const ext = fileExtension(attachment?.name);
  const mime = String(attachment?.mime ?? '');
  if (mime.startsWith('image/')) return 'image';
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (DOC_EXTENSIONS.has(ext)) return 'doc';
  if (TEXT_EXTENSIONS.has(ext) || mime.startsWith('text/')) return 'text';
  return 'other';
}

export function attachmentDataUrl(attachment) {
  const mime = attachment?.mime || 'application/octet-stream';
  return `data:${mime};base64,${attachment?.data ?? ''}`;
}

export function totalAttachmentBytes(attachments) {
  return (attachments ?? []).reduce((sum, a) => sum + (Number(a?.size) || 0), 0);
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function base64ToBytes(base64) {
  const binary = atob(String(base64 ?? ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// Only ever called for kinds `attachmentKind` classified as text.
export function attachmentText(attachment) {
  try {
    return new TextDecoder().decode(base64ToBytes(attachment?.data));
  } catch {
    return '';
  }
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

// Used when the UI is running outside Electron (dev in a browser, and the jsdom
// tests). Applies the same extension and size rules as the main process.
function pickInBrowser() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = DOCUMENT_EXTENSIONS.map((e) => `.${e}`).join(',');
    input.onchange = async () => {
      const files = [...(input.files ?? [])];
      if (files.length === 0) return resolve({ canceled: true });
      const picked = [];
      for (const file of files) {
        const ext = fileExtension(file.name);
        if (!DOCUMENT_MIME[ext]) return resolve({ error: 'unsupported' });
        if (file.size > MAX_ATTACHMENT_BYTES) return resolve({ error: 'too-large' });
        try {
          const buffer = await file.arrayBuffer();
          picked.push({
            name: file.name,
            mime: DOCUMENT_MIME[ext],
            size: file.size,
            data: bytesToBase64(new Uint8Array(buffer)),
          });
        } catch {
          return resolve({ error: 'read-failed' });
        }
      }
      resolve({ files: picked });
    };
    input.click();
  });
}

// Resolves to { files: [...] } | { error } | { canceled: true }
export async function pickDocuments() {
  const pick = window.electronAPI?.pickDocuments;
  if (!pick) return pickInBrowser();
  const result = await pick();
  if (!result) return { canceled: true };
  return result;
}

// Writes one stored attachment back out to a location the user picks. The vault
// never hands a decrypted document to the filesystem on its own — this only runs
// when the user asks for that specific file.
export async function saveAttachmentToDisk(attachment) {
  const save = window.electronAPI?.saveAttachment;
  if (!save) return { ok: false, error: 'unavailable' };
  return save({ name: attachment.name, data: attachment.data });
}

// Adds picked files to an entry's list, refusing the batch if it would push the
// entry over its total budget.
export function withAddedAttachments(current, picked) {
  const existing = current ?? [];
  const additions = picked.map((file) => ({
    id: crypto.randomUUID(),
    name: file.name,
    mime: file.mime,
    size: file.size,
    data: file.data,
    addedAt: Date.now(),
  }));
  const total = totalAttachmentBytes(existing) + totalAttachmentBytes(additions);
  if (total > MAX_ENTRY_ATTACHMENT_BYTES) return { error: 'entry-full' };
  return { attachments: [...existing, ...additions] };
}
