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


/**
 * Build a server-side authorizer around trusted Appwrite data adapters.
 * The adapters must use the Function execution key and must never return
 * client-filtered results as proof of membership.
 */
export function createTenantAuthorizer({ listMembershipsForUser, getFamilyById }) {
  if (typeof listMembershipsForUser !== 'function' || typeof getFamilyById !== 'function') {
    throw new TypeError('Trusted membership and family lookup adapters are required.');
  }

  return async function authorize(userId, requestedFamilyId) {
    if (!userId || !requestedFamilyId) throw new Error('User and family are required.');

    const [memberships, family] = await Promise.all([
      listMembershipsForUser(userId),
      getFamilyById(requestedFamilyId),
    ]);

    const membership = resolveActiveMembership(memberships, userId, requestedFamilyId);
    if (!membership || !family) throw new Error('Family access denied.');
    if (!family.$id || family.$id !== requestedFamilyId) throw new Error('Family access denied.');
    if (!family.team_id || membership.team_id !== family.team_id) {
      throw new Error('Family membership integrity check failed.');
    }

    return Object.freeze({
      familyId: family.$id,
      teamId: family.team_id,
      ownerUserId: family.owner_user_id,
      role: membership.role,
      active: true,
      grandfatheredFree: isGrandfatheredFree(family, membership),
    });
  };
}


/**
 * Resolve a phone-based login only inside the explicitly selected family.
 * Ambiguous matches and inactive memberships are rejected; callers must
 * still verify the PIN against the secret bound to this membership.
 */
export function resolveMembershipForPhone(memberships, phone, familyId) {
  const normalized = String(phone || '').replace(/\D/g, '').slice(-10);
  if (!/^\d{10}$/.test(normalized) || !familyId || !Array.isArray(memberships)) return null;
  const matches = memberships.filter(row =>
    row &&
    String(row.phone || '').replace(/\D/g, '').slice(-10) === normalized &&
    row.family_id === familyId &&
    row.active !== false
  );
  return matches.length === 1 ? matches[0] : null;
}


/**
 * Select the PIN secret only when it is explicitly bound to the resolved
 * family membership. Legacy phone-only secret rows are intentionally not
 * accepted by this tenant-aware path.
 */
export function resolveMembershipLoginSecret(secretRows, membership) {
  if (!membership?.$id || !membership?.family_id || !Array.isArray(secretRows)) return null;
  const matches = secretRows.filter(row =>
    row &&
    row.membership_id === membership.$id &&
    row.family_id === membership.family_id
  );
  return matches.length === 1 && matches[0].pin_hash ? matches[0] : null;
}
