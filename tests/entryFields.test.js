// The field model behind "an entry can have three passwords".
//
// Two things have to hold at once here: any number of fields of any kind survive
// a save, and the four single-value keys the rest of the app still reads
// (`username`, `password`, `url`, `notes`) keep pointing at the first field of
// their kind. The second half is what keeps the security dashboard, the search
// box and the import de-duplicator working unchanged.

import { describe, it, expect } from 'vitest';
import {
  toFieldList,
  fieldsToEntryShape,
  fieldLabel,
  fieldKindInfo,
  isSecretKind,
  newField,
} from '../src/utils/entryFields.js';

const values = (fields, kind) => fields.filter((f) => f.kind === kind).map((f) => f.value);

describe('toFieldList', () => {
  it('reads an entry saved before this version', () => {
    const fields = toFieldList({
      title: 'Gmail',
      username: 'me@example.com',
      password: 'hunter2',
      url: 'https://mail.example.com',
      notes: 'recovery codes in the safe',
      customFields: [{ type: 'api', label: 'Token', value: 'abc123' }],
    });

    expect(fields.map((f) => f.kind)).toEqual(['username', 'password', 'url', 'note', 'api']);
    expect(values(fields, 'password')).toEqual(['hunter2']);
    expect(fields.at(-1)).toMatchObject({ kind: 'api', label: 'Token', value: 'abc123' });
  });

  it('skips legacy keys that were never filled in', () => {
    const fields = toFieldList({ title: 'Note only', notes: 'just this' });
    expect(fields).toHaveLength(1);
    expect(fields[0]).toMatchObject({ kind: 'note', value: 'just this' });
  });

  it('prefers the stored field list over the mirrors when both are present', () => {
    const fields = toFieldList({
      username: 'first@example.com',
      password: 'first-pass',
      fields: [
        { id: 'a', kind: 'password', label: '', value: 'first-pass' },
        { id: 'b', kind: 'password', label: 'WiFi', value: 'second-pass' },
        { id: 'c', kind: 'username', label: '', value: 'first@example.com' },
      ],
    });

    // Reading both would show the mirrored password twice on every card.
    expect(values(fields, 'password')).toEqual(['first-pass', 'second-pass']);
    expect(values(fields, 'username')).toEqual(['first@example.com']);
  });

  it('renders a field of an unknown kind as plain text rather than dropping it', () => {
    const [field] = toFieldList({ fields: [{ id: 'x', kind: 'from-the-future', value: 'keep me' }] });
    expect(field.kind).toBe('text');
    expect(field.value).toBe('keep me');
  });

  it('gives every field an id, even one stored without one', () => {
    const fields = toFieldList({ fields: [{ kind: 'text', value: 'a' }, { kind: 'text', value: 'b' }] });
    expect(fields[0].id).toBeTruthy();
    expect(fields[0].id).not.toBe(fields[1].id);
  });
});

describe('fieldsToEntryShape', () => {
  it('keeps every field and mirrors the first of each kind', () => {
    const shape = fieldsToEntryShape([
      { id: '1', kind: 'username', label: 'עבודה', value: 'me@work.com' },
      { id: '2', kind: 'username', label: 'פרטי', value: 'me@home.com' },
      { id: '3', kind: 'password', label: 'admin', value: 'admin-pass' },
      { id: '4', kind: 'password', label: 'wifi', value: 'wifi-pass' },
      { id: '5', kind: 'url', label: '', value: 'https://router.local' },
      { id: '6', kind: 'note', label: '', value: 'behind the TV' },
    ]);

    expect(shape.fields).toHaveLength(6);
    expect(values(shape.fields, 'password')).toEqual(['admin-pass', 'wifi-pass']);
    expect(shape.username).toBe('me@work.com');
    expect(shape.password).toBe('admin-pass');
    expect(shape.url).toBe('https://router.local');
    expect(shape.notes).toBe('behind the TV');
  });

  it('drops rows the user added and never filled in', () => {
    const shape = fieldsToEntryShape([
      { id: '1', kind: 'password', label: '', value: 'kept' },
      { id: '2', kind: 'password', label: 'ריק', value: '   ' },
      { id: '3', kind: 'url', label: '', value: '' },
    ]);

    expect(shape.fields).toHaveLength(1);
    expect(shape.url).toBe('');
  });

  it('leaves the mirrors empty when no field of that kind exists', () => {
    const shape = fieldsToEntryShape([{ id: '1', kind: 'text', label: 'קוד', value: '4321' }]);
    expect(shape).toMatchObject({ username: '', password: '', url: '', notes: '' });
  });

  it('clears the legacy customFields array', () => {
    // An edited legacy entry keeps its old `customFields` unless this overwrites
    // it, and every one of them would then render twice — once from `fields`,
    // once from the leftover array.
    const shape = fieldsToEntryShape(toFieldList({
      customFields: [{ type: 'secret', label: 'PIN', value: '1234' }],
    }));

    expect(shape.customFields).toEqual([]);
    expect(shape.fields).toHaveLength(1);
    expect(shape.fields[0]).toMatchObject({ kind: 'secret', label: 'PIN', value: '1234' });
  });

  it('survives a round trip from a legacy entry with no losses', () => {
    const legacy = {
      username: 'me@example.com',
      password: 'hunter2',
      url: 'https://example.com',
      notes: 'note',
      customFields: [{ type: 'text', label: 'Account', value: '99887' }],
    };
    const shape = fieldsToEntryShape(toFieldList(legacy));

    expect(shape).toMatchObject({
      username: legacy.username,
      password: legacy.password,
      url: legacy.url,
      notes: legacy.notes,
    });
    expect(shape.fields.at(-1)).toMatchObject({ kind: 'text', label: 'Account', value: '99887' });
  });
});

describe('field labels and kinds', () => {
  it('falls back to the kind name when the user left the label blank', () => {
    expect(fieldLabel({ kind: 'password', label: '' })).toBe(fieldKindInfo('password').label);
    expect(fieldLabel({ kind: 'password', label: '  ' })).toBe(fieldKindInfo('password').label);
    expect(fieldLabel({ kind: 'username', label: 'אימייל עבודה' })).toBe('אימייל עבודה');
  });

  it('masks exactly the kinds that hold secrets', () => {
    expect(['password', 'secret', 'api', 'totp'].every(isSecretKind)).toBe(true);
    expect(['username', 'url', 'note', 'text'].some(isSecretKind)).toBe(false);
  });

  it('hands out a fresh id per new field', () => {
    expect(newField('password').id).not.toBe(newField('password').id);
  });
});
