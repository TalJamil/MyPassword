// One entry, many fields.
//
// An entry used to carry exactly one username, one password, one URL and one
// notes block, plus a `customFields` array for everything else. The field picker
// removed each field from its own menu the moment it was used, so "two passwords
// on the same account" — or a work address next to a private one — was simply
// not expressible.
//
// The stored entry now carries an ordered `fields` array instead: any number of
// fields, of any kind, each with its own label. The four legacy keys are still
// written on every save as *mirrors* of the first field of their kind, because
// the rest of the app reads them — the security dashboard scores `entry.password`,
// the list searches `entry.username`, the import de-duplicator fingerprints both,
// and `updateEntry` keeps password history off `entry.password`. Mirroring keeps
// all of that working untouched while the extra fields ride along in `fields`.

export const FIELD_KINDS = [
  { kind: 'username', label: 'שם משתמש / אימייל', placeholder: 'user@example.com', secret: false },
  { kind: 'password', label: 'סיסמה', placeholder: 'הזן או חולל סיסמה', secret: true },
  { kind: 'totp', label: 'קוד אימות (2FA)', placeholder: 'או הדבק ידנית את מפתח ההגדרה', secret: true },
  { kind: 'url', label: 'כתובת אתר (URL)', placeholder: 'https://example.com', secret: false },
  { kind: 'note', label: 'הערות', placeholder: 'הערות נוספות...', secret: false, multiline: true },
  { kind: 'text', label: 'טקסט חופשי', placeholder: 'ערך', secret: false },
  { kind: 'secret', label: 'סודי (PIN / קוד)', placeholder: 'ערך סודי', secret: true },
  { kind: 'api', label: 'API Key', placeholder: 'API Key / Value', secret: true },
];

const BY_KIND = Object.fromEntries(FIELD_KINDS.map((k) => [k.kind, k]));

// Anything stored under an unknown kind still has to render, so unknown kinds
// fall back to a plain text field rather than disappearing from the form.
export function fieldKindInfo(kind) {
  return BY_KIND[kind] ?? BY_KIND.text;
}

export function isSecretKind(kind) {
  return fieldKindInfo(kind).secret;
}

// The label the user typed, or the kind's own name when they left it blank.
export function fieldLabel(field) {
  const custom = String(field?.label ?? '').trim();
  return custom || fieldKindInfo(field?.kind).label;
}

export function newField(kind) {
  return { id: crypto.randomUUID(), kind, label: '', value: '' };
}

// `customFields` used the old {type} vocabulary, which overlaps with the new
// kinds except that its "text" was the catch-all.
const LEGACY_CUSTOM_TYPES = new Set(['text', 'secret', 'api']);

// Reads any entry — new-format or legacy — as one ordered field list.
// Ids have to be stable across calls, not just unique within one.
//
// They key per-field UI state — which password is revealed, which row just
// flashed "copied" — and this function runs on every render. Minting a UUID here
// meant that for an entry with no stored `fields` array (anything saved before
// that array existed), the very re-render caused by revealing a password gave
// every field a new id, so the state was instantly orphaned: the eye button did
// nothing at all, and the copy confirmation never appeared. Deriving the id from
// the position instead makes it survive re-renders, which is the whole job.
function derivedId(kind, index) {
  return `${kind}:${index}`;
}

export function toFieldList(entry) {
  if (Array.isArray(entry?.fields)) {
    return entry.fields.map((f, index) => ({
      id: f?.id ?? derivedId(f?.kind ?? 'text', index),
      kind: BY_KIND[f?.kind] ? f.kind : 'text',
      label: String(f?.label ?? ''),
      value: String(f?.value ?? ''),
    }));
  }

  const fields = [];
  const push = (kind, value, label = '') => {
    if (value == null || String(value) === '') return;
    fields.push({ id: derivedId(kind, fields.length), kind, label, value: String(value) });
  };

  push('username', entry?.username);
  push('password', entry?.password);
  push('url', entry?.url);
  push('note', entry?.notes);

  for (const cf of entry?.customFields ?? []) {
    const kind = LEGACY_CUSTOM_TYPES.has(cf?.type) ? cf.type : 'text';
    push(kind, cf?.value, cf?.label ?? '');
  }

  return fields;
}

// Turns the form's field list back into a storable entry fragment: the list
// itself, plus the legacy mirrors the rest of the app reads.
//
// Fields with no value are dropped — a row the user added and never filled in is
// not data, and keeping it would show an empty line on the card forever.
export function fieldsToEntryShape(fields) {
  const kept = (fields ?? []).filter((f) => String(f?.value ?? '').trim() !== '');
  const firstValue = (kind) => kept.find((f) => f.kind === kind)?.value ?? '';

  return {
    fields: kept.map((f, index) => ({
      id: f.id ?? derivedId(f.kind, index),
      kind: f.kind,
      label: String(f.label ?? '').trim(),
      value: f.value,
    })),
    username: firstValue('username'),
    password: firstValue('password'),
    url: firstValue('url'),
    notes: firstValue('note'),
    // Cleared on purpose: everything that used to live here is now in `fields`,
    // and leaving the old array behind on an edited legacy entry would render
    // every custom field twice.
    customFields: [],
  };
}
