/**
 * Tenant authorization primitives for the member-admin Appwrite Function.
 *
 * These helpers deliberately accept server-fetched membership rows only.
 * Never pass a client-supplied family_id as proof of membership.
 */
export function resolveActiveMembership(memberships, userId, familyId) {
  if (!userId || !familyId || !Array.isArray(memberships)) return null;
  const matches = memberships.filter(row =>
    row &&
    row.user_id === userId &&
    row.family_id === familyId &&
    row.active !== false
  );
  // Duplicate active membership rows are an integrity error: fail closed.
  return matches.length === 1 ? matches[0] : null;
}

export function canManageFamilyMember(actorMembership, targetMembership) {
  if (!actorMembership || !targetMembership) return false;
  if (actorMembership.active === false || targetMembership.active === false) return false;
  if (!actorMembership.family_id || actorMembership.family_id !== targetMembership.family_id) return false;
  return ['owner', 'admin'].includes(String(actorMembership.role || '').toLowerCase());
}

export function isGrandfatheredFree(family, membership) {
  return Boolean(family?.grandfathered_free === true || membership?.legacy_free === true);
}

export function assertFamilyScope(actorMembership, requestedFamilyId) {
  if (!actorMembership || actorMembership.active === false) {
    throw new Error('Active family membership required.');
  }
  if (!requestedFamilyId || actorMembership.family_id !== requestedFamilyId) {
    throw new Error('Family access denied.');
  }
  return actorMembership;
}
