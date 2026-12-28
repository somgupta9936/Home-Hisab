import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export function normalizePhone(value) {
  return String(value || '').replace(/\D/g, '').slice(-10);
}

export function isValidPin(value) {
  return /^\d{4}$/.test(String(value || ''));
}

export function hashPin(pin) {
  if (!isValidPin(pin)) throw new Error('A four-digit PIN is required.');
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(String(pin), salt, 64).toString('hex')}`;
}

export function verifyPin(pin, stored) {
  try {
    if (!isValidPin(pin)) return false;
    const [saltHex, hashHex] = String(stored || '').split(':');
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    if (salt.length !== 16 || expected.length !== 64) return false;
    return timingSafeEqual(scryptSync(String(pin), salt, 64), expected);
  } catch {
    return false;
  }
}

export function resolveUniqueMembership(rows, familyId, phone) {
  if (!Array.isArray(rows) || !familyId || !/^\d{10}$/.test(phone)) return null;
  const matches = rows.filter(row =>
    row && row.family_id === familyId && row.phone === phone && row.active !== false
  );
  return matches.length === 1 ? matches[0] : null;
}
