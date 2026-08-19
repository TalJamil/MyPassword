// Recovery-key PDF: generation and read-back.
//
// The recovery key is delivered to the user as a printable PDF rather than as
// a string to copy off the screen, and the same PDF can be fed back in to
// unlock the vault if the master password is forgotten.
//
// Two things therefore have to be true of the file:
//   1. It has to be human-readable — the key is printed large and grouped so
//      it can be transcribed by hand from a paper copy.
//   2. It has to be machine-readable — so "recover with my PDF" needs no
//      typing at all.
//
// (2) is done with a short plain-text marker appended after the PDF's %%EOF.
// Appending (rather than inserting) is deliberate: every offset in the PDF
// cross-reference table is an absolute byte offset from the start of the file,
// so prepending or injecting bytes anywhere earlier would invalidate them all.
// Readers locate the xref by scanning backwards for `startxref` near the end of
// the file, so a marker of a few dozen trailing bytes leaves the document fully
// valid. `embedRecoveryKey` asserts that invariant rather than assuming it.
//
// A PDF that was printed and re-scanned, or re-saved by another tool, will have
// lost the marker. That is expected: `extractRecoveryKey` returns null and the
// caller falls back to asking the user to type the key printed on the page.

const RECOVERY_KEY_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RECOVERY_KEY_LENGTH = 24;
const RECOVERY_KEY_RE = new RegExp(`^[${RECOVERY_KEY_CHARSET}]{${RECOVERY_KEY_LENGTH}}$`);

const MARKER_PREFIX = '%MYPASSWORD-RECOVERY-KEY-V1:';
// PDF readers are only required to look for `startxref` within the last 1024
// bytes of the file. The marker is ~60 bytes, so this is a wide margin — but it
// is checked explicitly so a future change to the template can never silently
// produce a PDF that some readers refuse to open.
const MAX_TRAILER_SLACK = 1024;

function normalizeRecoveryKey(input) {
  return String(input == null ? '' : input).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function isValidRecoveryKey(input) {
  return RECOVERY_KEY_RE.test(normalizeRecoveryKey(input));
}

function formatRecoveryKey(input) {
  const raw = normalizeRecoveryKey(input);
  return raw.match(/.{1,4}/g)?.join('-') ?? raw;
}

// Appends the machine-readable marker to a finished PDF.
function embedRecoveryKey(pdfBuffer, recoveryKey) {
  if (!Buffer.isBuffer(pdfBuffer)) throw new Error('embedRecoveryKey: expected a Buffer');
  if (!isValidRecoveryKey(recoveryKey)) throw new Error('embedRecoveryKey: invalid recovery key');

  const marker = Buffer.from(`\n${MARKER_PREFIX}${formatRecoveryKey(recoveryKey)}\n`, 'latin1');
  const out = Buffer.concat([pdfBuffer, marker]);

  const tail = out.subarray(Math.max(0, out.length - MAX_TRAILER_SLACK)).toString('latin1');
  if (!tail.includes('startxref')) {
    throw new Error('embedRecoveryKey: marker would push startxref out of the PDF trailer window');
  }
  return out;
}

// Reads the key back out of a PDF produced by embedRecoveryKey.
// Returns the formatted key, or null when the file carries no marker.
function extractRecoveryKey(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return null;

  // The marker lives at the very end; scan a small tail first and only fall
  // back to the whole file so a large PDF is not converted to a string twice.
  const patterns = [
    buffer.subarray(Math.max(0, buffer.length - 4096)).toString('latin1'),
    buffer.length > 4096 ? buffer.toString('latin1') : null,
  ];

  for (const text of patterns) {
    if (text === null) continue;
    const idx = text.lastIndexOf(MARKER_PREFIX);
    if (idx === -1) continue;
    const raw = text.slice(idx + MARKER_PREFIX.length).split(/[\r\n]/)[0].trim();
    if (isValidRecoveryKey(raw)) return formatRecoveryKey(raw);
  }
  return null;
}

function isPdf(buffer) {
  return Buffer.isBuffer(buffer) && buffer.subarray(0, 5).toString('latin1') === '%PDF-';
}

function formatHebrewDate(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// The printable page. Rendered by Chromium (so Hebrew shaping and RTL layout
// are the real thing) with JavaScript disabled and no external references, so
// nothing here can load or execute anything.
function buildRecoveryDocumentHtml({ recoveryKey, createdAt } = {}) {
  if (!isValidRecoveryKey(recoveryKey)) throw new Error('buildRecoveryDocumentHtml: invalid recovery key');

  const groups = normalizeRecoveryKey(recoveryKey).match(/.{4}/g);
  const created = formatHebrewDate(createdAt);

  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8">
<title>MyPassword - מפתח שחזור</title>
<style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: "Segoe UI", "Arial", sans-serif;
    color: #111827;
    background: #ffffff;
    padding: 18mm 16mm;
    font-size: 11pt;
    line-height: 1.65;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .head { display: flex; align-items: center; gap: 10px; padding-bottom: 10px; border-bottom: 2px solid #4f46e5; }
  .head svg { flex: none; }
  .brand { font-size: 17pt; font-weight: 700; letter-spacing: -0.2px; }
  .brand span { color: #4f46e5; }
  .head-meta { margin-inline-start: auto; text-align: left; font-size: 8.5pt; color: #6b7280; direction: ltr; }
  h1 { font-size: 15pt; margin-top: 16px; }
  .lede { color: #4b5563; margin-top: 4px; font-size: 10.5pt; }

  .keybox { margin-top: 16px; border: 2px solid #4f46e5; border-radius: 10px; background: #f5f3ff; padding: 14px 16px 16px; }
  .keybox-label { font-size: 9pt; font-weight: 700; color: #4338ca; letter-spacing: 0.4px; }
  .key { direction: ltr; font-family: "Consolas", "Courier New", monospace; font-size: 21pt; font-weight: 700;
         letter-spacing: 2px; color: #111827; margin-top: 8px; word-break: break-all; text-align: center; }
  .groups { direction: ltr; display: flex; justify-content: center; gap: 6px; margin-top: 12px; }
  .group { flex: 1; border: 1px solid #c7d2fe; border-radius: 6px; background: #ffffff; padding: 5px 0; text-align: center; }
  .group b { display: block; font-family: "Consolas", "Courier New", monospace; font-size: 13pt; letter-spacing: 1px; }
  .group i { display: block; font-style: normal; font-size: 7pt; color: #6b7280; margin-top: 1px; }

  .warn { margin-top: 16px; border-inline-start: 4px solid #dc2626; background: #fef2f2; border-radius: 6px; padding: 10px 12px; }
  .warn-title { font-weight: 700; color: #b91c1c; font-size: 10.5pt; }
  .warn ul { margin: 5px 18px 0 0; padding: 0; }
  .warn li { margin-top: 2px; font-size: 10pt; color: #7f1d1d; }

  h2 { font-size: 11.5pt; margin-top: 16px; }
  ol { margin: 6px 18px 0 0; padding: 0; }
  ol li { margin-top: 3px; font-size: 10pt; }
  .note { margin-top: 14px; padding: 9px 12px; background: #f9fafb; border: 1px solid #e5e7eb;
          border-radius: 6px; font-size: 9pt; color: #4b5563; }
  footer { margin-top: 16px; padding-top: 8px; border-top: 1px solid #e5e7eb; font-size: 8pt; color: #9ca3af;
           display: flex; justify-content: space-between; }
  footer span { direction: ltr; }
</style>
</head>
<body>
  <div class="head">
    <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#4f46e5" stroke-width="2"
         stroke-linecap="round" stroke-linejoin="round">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
      <path d="M9 12l2 2 4-4"/>
    </svg>
    <div class="brand">My<span>Password</span></div>
    <div class="head-meta">RECOVERY&nbsp;KEY<br>${created}</div>
  </div>

  <h1>מפתח השחזור של הכספת שלך</h1>
  <p class="lede">
    זהו המפתח היחיד שמאפשר לפתוח את הכספת אם תשכח את הסיסמה הראשית.
    אף אחד — כולל יוצרי MyPassword — לא יכול לשחזר את הכספת בלעדיו.
  </p>

  <div class="keybox">
    <div class="keybox-label">מפתח השחזור</div>
    <div class="key">${groups.join('-')}</div>
    <div class="groups">
      ${groups.map((g, i) => `<div class="group"><b>${g}</b><i>${i + 1}</i></div>`).join('\n      ')}
    </div>
  </div>

  <div class="warn">
    <div class="warn-title">חשוב מאוד</div>
    <ul>
      <li>שמור את הקובץ במקום שאתה שולט בו: כונן חיצוני, או הדפסה בנייר בכספת/מגירה נעולה.</li>
      <li>אל תשמור אותו בתיקייה מסונכרנת לענן, בדואר האלקטרוני או בצ'אט — המפתח כתוב בו בגלוי.</li>
      <li>כל מי שמחזיק בקובץ הזה יכול לפתוח את הכספת גם בלי הסיסמה הראשית.</li>
      <li>אין דרך להנפיק את המפתח הזה שוב. אם הוא יאבד, והסיסמה הראשית תישכח — התוכן אבוד.</li>
    </ul>
  </div>

  <h2>איך משתמשים בו</h2>
  <ol>
    <li>פתח את MyPassword ולחץ על &rlm;"שכחתי סיסמה" במסך הכניסה.</li>
    <li>בחר &rlm;"שחזור מקובץ PDF" וסמן את הקובץ הזה — המפתח ייקרא מתוכו אוטומטית.</li>
    <li>לחלופין, הקלד את המפתח המודפס למעלה ידנית (למשל מתוך עותק מודפס).</li>
    <li>בחר סיסמה ראשית חדשה. בסיום השחזור ייווצר מפתח שחזור חדש, והקובץ הזה יתיישן ולא יעבוד יותר.</li>
  </ol>

  <div class="note">
    בקובץ זה מוטבע גם עותק קריא-למכונה של המפתח, כדי שהשחזור יעבוד בלחיצה אחת ובלי הקלדה.
    אם תדפיס את הדף ותסרוק אותו מחדש, או תשמור אותו דרך תוכנה אחרת, הסימון הזה עלול להיעלם —
    אבל המפתח המודפס למעלה תמיד יעבוד בהקלדה ידנית.
  </div>

  <footer>
    <div>MyPassword — מנהל סיסמאות מקומי. הכספת מוצפנת במחשב שלך בלבד.</div>
    <span>${created}</span>
  </footer>
</body>
</html>`;
}

module.exports = {
  RECOVERY_KEY_CHARSET,
  RECOVERY_KEY_LENGTH,
  MARKER_PREFIX,
  normalizeRecoveryKey,
  isValidRecoveryKey,
  formatRecoveryKey,
  embedRecoveryKey,
  extractRecoveryKey,
  isPdf,
  buildRecoveryDocumentHtml,
};
