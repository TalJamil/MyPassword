// How long ago an entry's password was last changed.
//
// `updatedAt` moves on every edit, so measuring from it made fixing a typo in a
// note look like a password change and silenced the "old password" warning. The
// password's own date is already in the vault: `updateEntry` stamps the history
// when a password is replaced, newest first. A password that was never replaced
// dates from the entry's creation.

export const PASSWORD_AGE_WARNING_DAYS = 90;

const DAY_MS = 1000 * 60 * 60 * 24;

export function passwordChangedAt(entry) {
  // `updatedAt` is only a last resort, for an entry that carries no creation date.
  return entry?.passwordHistory?.[0]?.changedAt || entry?.createdAt || entry?.updatedAt || null;
}

export function passwordAgeDays(entry, now = Date.now()) {
  const changedAt = passwordChangedAt(entry);
  return changedAt ? Math.floor((now - changedAt) / DAY_MS) : 0;
}

export function isPasswordOld(entry, now = Date.now()) {
  return Boolean(entry?.password) && passwordAgeDays(entry, now) >= PASSWORD_AGE_WARNING_DAYS;
}
