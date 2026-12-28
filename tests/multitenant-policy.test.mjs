import test from 'node:test';
import assert from 'node:assert/strict';

const legacyFamily = {
  id: 'legacy-family',
  grandfathered_free: true,
  plan: 'free',
};
const existingMembers = [
  { user_id: 'legacy-owner', legacy_free: true },
  { user_id: 'legacy-member-1', legacy_free: true },
  { user_id: 'legacy-member-2', legacy_free: true },
];
const newFamily = {
  id: 'new-family',
  grandfathered_free: false,
  plan: 'free',
};

function canAccessFamily(membership, familyId) {
  return Boolean(membership && membership.active !== false && membership.family_id === familyId);
}
function isFreeForever(family, member) {
  return family.grandfathered_free === true || member.legacy_free === true;
}

test('legacy household remains permanently grandfathered Free', () => {
  assert.equal(legacyFamily.plan, 'free');
  assert.equal(isFreeForever(legacyFamily, existingMembers[0]), true);
  for (const member of existingMembers) assert.equal(isFreeForever(legacyFamily, member), true);
});

test('new households start on Free but are not grandfathered', () => {
  assert.equal(newFamily.plan, 'free');
  assert.equal(newFamily.grandfathered_free, false);
  assert.equal(isFreeForever(newFamily, { legacy_free: false }), false);
});

test('a household membership cannot authorize a different household', () => {
  const membershipA = { family_id: 'family-a', active: true };
  assert.equal(canAccessFamily(membershipA, 'family-a'), true);
  assert.equal(canAccessFamily(membershipA, 'family-b'), false);
});

test('inactive members lose household access', () => {
  assert.equal(canAccessFamily({ family_id: 'family-a', active: false }, 'family-a'), false);
});

test('missing membership fails closed', () => {
  assert.equal(canAccessFamily(null, 'family-a'), false);
});


// Exercise the same fail-closed authorization primitives intended for the server function.
import {
  resolveActiveMembership,
  canManageFamilyMember,
  isGrandfatheredFree,
  assertFamilyScope,
  createTenantAuthorizer,
} from '../functions/member-admin/src/tenant-security.js';

test('server membership resolver requires an exact active user-family match', () => {
  const memberships = [
    { user_id: 'u1', family_id: 'fa', role: 'owner', active: true },
    { user_id: 'u2', family_id: 'fb', role: 'owner', active: true },
  ];
  assert.equal(resolveActiveMembership(memberships, 'u1', 'fa')?.role, 'owner');
  assert.equal(resolveActiveMembership(memberships, 'u1', 'fb'), null);
  assert.equal(resolveActiveMembership(memberships, 'u3', 'fa'), null);
});

test('duplicate or inactive membership records fail closed', () => {
  const row = { user_id: 'u1', family_id: 'fa', role: 'owner', active: true };
  assert.equal(resolveActiveMembership([row, row], 'u1', 'fa'), null);
  assert.equal(resolveActiveMembership([{ ...row, active: false }], 'u1', 'fa'), null);
});

test('member administration is limited to active owner/admin in same family', () => {
  const owner = { family_id: 'fa', role: 'owner', active: true };
  const admin = { family_id: 'fa', role: 'admin', active: true };
  const editor = { family_id: 'fa', role: 'editor', active: true };
  const other = { family_id: 'fb', role: 'admin', active: true };
  const target = { family_id: 'fa', role: 'viewer', active: true };
  assert.equal(canManageFamilyMember(owner, target), true);
  assert.equal(canManageFamilyMember(admin, target), true);
  assert.equal(canManageFamilyMember(editor, target), false);
  assert.equal(canManageFamilyMember(other, target), false);
  assert.equal(canManageFamilyMember({ ...owner, active: false }, target), false);
});

test('legacy Free access is independent of paid-plan status', () => {
  assert.equal(isGrandfatheredFree({ grandfathered_free: true, plan: 'premium' }, null), true);
  assert.equal(isGrandfatheredFree({ grandfathered_free: false }, { legacy_free: true }), true);
  assert.equal(isGrandfatheredFree({ grandfathered_free: false }, { legacy_free: false }), false);
});

test('family scope assertion rejects cross-family and missing memberships', () => {
  assert.throws(() => assertFamilyScope(null, 'fa'), /membership required/i);
  assert.throws(() => assertFamilyScope({ family_id: 'fa', active: true }, 'fb'), /access denied/i);
  assert.equal(assertFamilyScope({ family_id: 'fa', active: true }, 'fa').family_id, 'fa');
});


test('server authorizer binds membership to the family Team from trusted records', async () => {
  const authorize = createTenantAuthorizer({
    listMembershipsForUser: async userId => userId === 'u1'
      ? [{ user_id: 'u1', family_id: 'fa', team_id: 'team-a', role: 'owner', active: true, legacy_free: true }]
      : [],
    getFamilyById: async familyId => familyId === 'fa'
      ? { $id: 'fa', team_id: 'team-a', owner_user_id: 'u1', grandfathered_free: true }
      : null,
  });
  const context = await authorize('u1', 'fa');
  assert.equal(context.familyId, 'fa');
  assert.equal(context.teamId, 'team-a');
  assert.equal(context.role, 'owner');
  assert.equal(context.grandfatheredFree, true);
  await assert.rejects(() => authorize('u1', 'fb'), /access denied/i);
  await assert.rejects(() => authorize('u2', 'fa'), /access denied/i);
});

test('server authorizer rejects a membership whose Team disagrees with family record', async () => {
  const authorize = createTenantAuthorizer({
    listMembershipsForUser: async () => [
      { user_id: 'u1', family_id: 'fa', team_id: 'wrong-team', role: 'owner', active: true },
    ],
    getFamilyById: async () => ({ $id: 'fa', team_id: 'team-a', owner_user_id: 'u1' }),
  });
  await assert.rejects(() => authorize('u1', 'fa'), /integrity check failed/i);
});

test('server authorizer fails closed when trusted adapters are missing', () => {
  assert.throws(() => createTenantAuthorizer({}), /adapters are required/i);
});
