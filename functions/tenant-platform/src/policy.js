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

/**
 * Pure PIN lockout transition. Persist the returned fields atomically with the
 * secret row update. Invalid lock timestamps fail closed.
 */
export function evaluatePinAttempt(secret, pinMatches, now = Date.now()) {
  const lockedUntil = secret?.pin_locked_until ? Date.parse(secret.pin_locked_until) : 0;
  if (secret?.pin_locked_until && !Number.isFinite(lockedUntil)) {
    return Object.freeze({ allowed: false, locked: true, status: 429, data: null });
  }
  if (lockedUntil > now) {
    return Object.freeze({ allowed: false, locked: true, status: 429, data: null });
  }
  if (pinMatches) {
    return Object.freeze({
      allowed: true, locked: false, status: 200,
      data: { pin_failures: 0, pin_locked_until: null },
    });
  }
  const failures = Math.max(0, Number(secret?.pin_failures) || 0) + 1;
  if (failures >= 5) {
    return Object.freeze({
      allowed: false, locked: true, status: 429,
      data: { pin_failures: 0, pin_locked_until: new Date(now + 15 * 60 * 1000).toISOString() },
    });
  }
  return Object.freeze({
    allowed: false, locked: false, status: 401,
    data: { pin_failures: failures, pin_locked_until: null },
  });
}
