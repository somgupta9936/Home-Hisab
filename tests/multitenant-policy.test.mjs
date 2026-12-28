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
