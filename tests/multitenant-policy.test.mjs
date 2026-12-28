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
  resolveMembershipForPhone,
  resolveMembershipLoginSecret,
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


import { buildLegacyMigrationPlan } from '../functions/member-admin/src/legacy-migration-plan.js';

test('legacy migration dry-run preserves IDs and marks every existing member Free', () => {
  const plan = buildLegacyMigrationPlan({
    familyId: 'legacy-family',
    teamId: 'legacy-team-new',
    legacyOwnerUserId: 'u1',
    members: [
      { $id: 'member-row-1', user_id: 'u1', phone: '9876543210', role: 'owner' },
      { $id: 'member-row-2', phone: '9876543211', role: 'viewer' },
    ],
    users: [
      { $id: 'u1', phone: '9876543210' },
      { $id: 'u2', phone: '9876543211' },
    ],
    rowsByTable: {
      expenses: [{ $id: 'expense-1', amount: 120 }],
      income: [{ $id: 'income-1', amount: 500 }],
    },
    receiptFiles: [{ $id: 'receipt-1' }],
  });
  assert.equal(plan.mode, 'dry_run');
  assert.equal(plan.writes_performed, 0);
  assert.equal(plan.family.grandfathered_free, true);
  assert.equal(plan.memberships.every(m => m.legacy_free && m.family_id === 'legacy-family'), true);
  assert.equal(plan.memberships[1].matched_by, 'verified_phone');
  assert.deepEqual(plan.tables[0].updates[0], {
    row_id: 'expense-1', family_id: 'legacy-family', preserve_fields: true,
  });
  assert.equal(plan.receipts[0].team_id, 'legacy-team-new');
  assert.deepEqual(plan.totals, { members: 2, rows: 2, receipts: 1 });
});

test('legacy migration planner rejects ambiguous phone mapping', () => {
  assert.throws(() => buildLegacyMigrationPlan({
    familyId: 'f', teamId: 't', legacyOwnerUserId: 'u1',
    members: [{ $id: 'm1', phone: '9876543210' }],
    users: [{ $id: 'u1', phone: '9876543210' }, { $id: 'u2', phone: '9876543210' }],
    rowsByTable: {}, receiptFiles: [],
  }), /safely map/i);
});

test('legacy migration planner rejects duplicate row IDs and foreign family rows', () => {
  const base = { familyId: 'f', teamId: 't', legacyOwnerUserId: 'u1', members: [{ $id: 'm1', user_id: 'u1', phone: '9876543210' }], users: [{ $id: 'u1', phone: '9876543210' }], receiptFiles: [] };
  assert.throws(() => buildLegacyMigrationPlan({
    ...base, rowsByTable: { expenses: [{ $id: 'x' }, { $id: 'x' }] },
  }), /duplicate row ID/i);
  assert.throws(() => buildLegacyMigrationPlan({
    ...base, rowsByTable: { expenses: [{ $id: 'x', family_id: 'other' }] },
  }), /another family/i);
});


import {
  PLATFORM_TABLES,
  HOUSEHOLD_TABLES,
  FUNCTION_ONLY_TABLES,
  REQUIRED_TABLE_ATTRIBUTES,
  validateTenantSchemaManifest,
} from '../functions/member-admin/src/tenant-schema.js';

test('tenant schema manifest covers all 16 household-owned tables', () => {
  assert.equal(HOUSEHOLD_TABLES.length, 16);
  assert.equal(new Set(HOUSEHOLD_TABLES).size, 16);
  assert.ok(PLATFORM_TABLES.includes('families'));
  assert.ok(PLATFORM_TABLES.includes('family-memberships'));
  assert.ok(FUNCTION_ONLY_TABLES.includes('member-login-secrets'));
});

test('schema validator reports missing tables and family_id attributes', () => {
  const result = validateTenantSchemaManifest({
    existingTables: ['expenses', 'family-members', 'member-login-secrets'],
    attributesByTable: {
      expenses: ['$id', 'amount'],
      'family-members': ['$id', 'family_id'],
    },
  });
  assert.equal(result.ok, false);
  assert.ok(result.missingPlatformTables.includes('families'));
  assert.ok(result.missingHouseholdTables.includes('income'));
  assert.ok(result.missingFamilyAttributes.some(x => x.table === 'expenses' && x.attribute === 'family_id'));
});

test('schema validator passes only when all platform and household tables are present and scoped', () => {
  const existingTables = [...PLATFORM_TABLES, ...HOUSEHOLD_TABLES, ...FUNCTION_ONLY_TABLES];
  const attributesByTable = Object.fromEntries([...HOUSEHOLD_TABLES].map(table => [table, ['$id', 'family_id']]));
  for (const table of [...PLATFORM_TABLES, ...FUNCTION_ONLY_TABLES]) {
    attributesByTable[table] = ['$id', ...REQUIRED_TABLE_ATTRIBUTES[table]];
  }
  const result = validateTenantSchemaManifest({ existingTables, attributesByTable });
  assert.equal(result.ok, true);
  assert.deepEqual(result.missingFamilyAttributes, []);
  assert.deepEqual(result.missingPlatformAttributes, []);
});


test('legacy migration requires an explicit active owner mapping', () => {
  const common = {
    familyId: 'f', teamId: 't',
    members: [{ $id: 'm1', user_id: 'u1', phone: '9876543210', role: 'viewer', active: true }],
    users: [{ $id: 'u1', phone: '9876543210' }],
    rowsByTable: {}, receiptFiles: [],
  };
  assert.throws(() => buildLegacyMigrationPlan(common), /verified legacy owner user IDs/i);
  assert.throws(() => buildLegacyMigrationPlan({ ...common, legacyOwnerUserId: 'u2' }), /existing household member/i);
  assert.throws(() => buildLegacyMigrationPlan({
    ...common, legacyOwnerUserId: 'u1',
    members: [{ ...common.members[0], active: false }],
  }), /active household member/i);
  const plan = buildLegacyMigrationPlan({ ...common, legacyOwnerUserId: 'u1' });
  assert.equal(plan.family.owner_user_id, 'u1');
});


test('phone login membership resolution is restricted to the selected family', () => {
  const rows = [
    { user_id: 'u1', phone: '+91 98765-43210', family_id: 'fa', active: true },
    { user_id: 'u2', phone: '9876543210', family_id: 'fb', active: true },
  ];
  assert.equal(resolveMembershipForPhone(rows, '9876543210', 'fa')?.user_id, 'u1');
  assert.equal(resolveMembershipForPhone(rows, '9876543210', 'fb')?.user_id, 'u2');
  assert.equal(resolveMembershipForPhone(rows, '9876543210', 'fc'), null);
});

test('phone login rejects duplicate or inactive membership matches', () => {
  const row = { user_id: 'u1', phone: '9876543210', family_id: 'fa', active: true };
  assert.equal(resolveMembershipForPhone([row, { ...row, user_id: 'u2' }], '9876543210', 'fa'), null);
  assert.equal(resolveMembershipForPhone([{ ...row, active: false }], '9876543210', 'fa'), null);
  assert.equal(resolveMembershipForPhone([row], '123', 'fa'), null);
});


test('PIN secret lookup requires exact family and membership binding', () => {
  const membership = { $id: 'membership-a', family_id: 'family-a' };
  const rows = [
    { membership_id: 'membership-a', family_id: 'family-a', pin_hash: 'hash-a' },
    { membership_id: 'membership-b', family_id: 'family-b', pin_hash: 'hash-b' },
    { membership_id: 'membership-a', family_id: 'family-b', pin_hash: 'wrong-family' },
  ];
  assert.equal(resolveMembershipLoginSecret(rows, membership)?.pin_hash, 'hash-a');
  assert.equal(resolveMembershipLoginSecret(rows.slice(1), membership), null);
  assert.equal(resolveMembershipLoginSecret([
    rows[0], { ...rows[0], pin_hash: 'duplicate' },
  ], membership), null);
});

test('legacy phone-only PIN secrets cannot be used in tenant-aware login', () => {
  assert.equal(resolveMembershipLoginSecret([
    { phone: '9876543210', user_id: 'u1', pin_hash: 'legacy-hash' },
  ], { $id: 'm1', family_id: 'fa' }), null);
  assert.equal(resolveMembershipLoginSecret([
    { membership_id: 'm1', family_id: 'fa' },
  ], { $id: 'm1', family_id: 'fa' }), null);
});


test('schema validator requires membership-bound PIN secret attributes', () => {
  const result = validateTenantSchemaManifest({
    existingTables: [...PLATFORM_TABLES, ...HOUSEHOLD_TABLES, ...FUNCTION_ONLY_TABLES],
    attributesByTable: Object.fromEntries([
      ...HOUSEHOLD_TABLES.map(table => [table, ['family_id']]),
      ...PLATFORM_TABLES.map(table => [table, REQUIRED_TABLE_ATTRIBUTES[table]]),
      ['member-login-secrets', ['user_id', 'phone', 'pin_hash']],
    ]),
  });
  assert.equal(result.ok, false);
  assert.ok(result.missingPlatformAttributes.some(
    item => item.table === 'member-login-secrets' && item.attribute === 'membership_id'
  ));
  assert.ok(result.missingPlatformAttributes.some(
    item => item.table === 'member-login-secrets' && item.attribute === 'family_id'
  ));
});


import {
  buildFamilyScopedQueries,
  scopeRowForCreate,
  scopeRowForUpdate,
  assertRowFamily,
  buildFamilyTeamPermissions,
  buildFamilyReceiptFolder,
} from '../functions/member-admin/src/tenant-data-access.js';

const tenantA = Object.freeze({ familyId: 'family-a', teamId: 'team-a' });

test('every list query receives a server-derived family filter', () => {
  const original = ['limit(20)', 'orderDesc($createdAt)'];
  const result = buildFamilyScopedQueries(original, tenantA, (key, values) => ({ key, values }));
  assert.deepEqual(result.slice(0, 2), original);
  assert.deepEqual(result[2], { key: 'family_id', values: ['family-a'] });
  assert.equal(original.length, 2, 'caller query array is not mutated');
});

test('tenant list query refuses missing context or malformed adapter', () => {
  assert.throws(() => buildFamilyScopedQueries([], null, () => 'x'), /verified tenant context/i);
  assert.throws(() => buildFamilyScopedQueries([], tenantA, null), /equal-query adapter/i);
});

test('row creation always stamps trusted family ID and rejects spoofed family', () => {
  assert.deepEqual(scopeRowForCreate({ amount: 10 }, tenantA), { amount: 10, family_id: 'family-a' });
  assert.deepEqual(scopeRowForCreate({ amount: 10, family_id: 'family-a' }, tenantA), { amount: 10, family_id: 'family-a' });
  assert.throws(() => scopeRowForCreate({ amount: 10, family_id: 'family-b' }, tenantA), /cross-family/i);
});

test('row update cannot change tenant ownership', () => {
  assert.deepEqual(scopeRowForUpdate({ amount: 20, note: 'updated', family_id: 'family-a' }, tenantA), { amount: 20, note: 'updated' });
  assert.throws(() => scopeRowForUpdate({ family_id: 'family-b' }, tenantA), /cross-family/i);
});

test('fetched rows must match the authorized family before use', () => {
  const row = { $id: 'row-a', family_id: 'family-a' };
  assert.equal(assertRowFamily(row, tenantA), row);
  assert.throws(() => assertRowFamily({ $id: 'row-b', family_id: 'family-b' }, tenantA), /cross-family/i);
  assert.throws(() => assertRowFamily(null, tenantA), /cross-family/i);
});

test('household permissions make viewers read-only and restrict deletion to admins/owners', () => {
  const calls = [];
  const adapters = {
    teamRole: (id, role) => ({ team: id, role: role || null }),
    read: role => (calls.push(['read', role]), 'read:' + (role.role || 'all')),
    create: role => (calls.push(['create', role]), 'create:' + role.role),
    update: role => (calls.push(['update', role]), 'update:' + role.role),
    delete: role => (calls.push(['delete', role]), 'delete:' + role.role),
  };
  assert.deepEqual(buildFamilyTeamPermissions('team-a', adapters), [
    'read:all',
    'create:owner', 'create:admin', 'create:editor',
    'update:owner', 'update:admin', 'update:editor',
    'delete:owner', 'delete:admin',
  ]);
  assert.equal(calls.length, 9);
  assert.ok(calls.every(([, role]) => role.team === 'team-a'));
  assert.throws(() => buildFamilyTeamPermissions('', adapters), /team/i);
});

test('receipt storage paths are namespaced by family and validate object IDs', () => {
  assert.equal(buildFamilyReceiptFolder(tenantA, 'receipt-1'), 'families/family-a/receipts/receipt-1');
  assert.throws(() => buildFamilyReceiptFolder(tenantA, '../other-family'), /valid receipt/i);
  assert.throws(() => buildFamilyReceiptFolder(null, 'receipt-1'), /verified tenant context/i);
});


import { createHouseholdForUser } from '../functions/member-admin/src/tenant-family-service.js';

function householdAdapters(overrides = {}) {
  const calls = [];
  let next = 0;
  const adapters = {
    uniqueId: () => `generated-${++next}`,
    createTeam: async input => calls.push(['createTeam', input]),
    deleteTeam: async input => calls.push(['deleteTeam', input]),
    createTeamMembership: async input => calls.push(['createTeamMembership', input]),
    deleteTeamMembership: async input => calls.push(['deleteTeamMembership', input]),
    createFamily: async input => calls.push(['createFamily', input]),
    deleteFamily: async input => calls.push(['deleteFamily', input]),
    createFamilyMembership: async input => calls.push(['createFamilyMembership', input]),
    deleteFamilyMembership: async input => calls.push(['deleteFamilyMembership', input]),
    ...overrides,
  };
  return { adapters, calls };
}

test('new household bootstrap creates isolated owner Team and starts on non-grandfathered Free', async () => {
  const { adapters, calls } = householdAdapters();
  const result = await createHouseholdForUser({ userId: 'auth-user-1', displayName: 'My Home' }, adapters);
  assert.equal(result.familyId, 'generated-1');
  assert.equal(result.teamId, 'generated-2');
  assert.equal(result.membershipId, 'generated-3');
  assert.equal(result.plan, 'free');
  assert.equal(result.grandfatheredFree, false);
  assert.deepEqual(calls[0], ['createTeam', { teamId: 'generated-2', name: 'My Home' }]);
  assert.deepEqual(calls[1], ['createFamily', {
    familyId: 'generated-1',
    owner_user_id: 'auth-user-1',
    team_id: 'generated-2',
    display_name: 'My Home',
    plan: 'free',
    subscription_status: 'free',
    grandfathered_free: false,
  }]);
  assert.deepEqual(calls[2], ['createTeamMembership', {
    teamId: 'generated-2', userId: 'auth-user-1', roles: ['owner'],
  }]);
  assert.deepEqual(calls[3], ['createFamilyMembership', {
    membershipId: 'generated-3',
    family_id: 'generated-1',
    team_id: 'generated-2',
    user_id: 'auth-user-1',
    role: 'owner',
    active: true,
    legacy_free: false,
  }]);
});

test('household bootstrap requires verified user and valid household name', async () => {
  const { adapters } = householdAdapters();
  await assert.rejects(() => createHouseholdForUser({ userId: '', displayName: 'Home' }, adapters), /authenticated user/i);
  await assert.rejects(() => createHouseholdForUser({ userId: 'u1', displayName: '  ' }, adapters), /household name/i);
  await assert.rejects(() => createHouseholdForUser({ userId: 'u1', displayName: 'x'.repeat(121) }, adapters), /household name/i);
});

test('household bootstrap rolls back partially provisioned resources on failure', async () => {
  const { adapters, calls } = householdAdapters({
    createFamilyMembership: async () => { throw new Error('membership write failed'); },
  });
  await assert.rejects(
    () => createHouseholdForUser({ userId: 'auth-user-1', displayName: 'Home' }, adapters),
    error => {
      assert.match(error.message, /rolled back/i);
      assert.match(error.cause.message, /membership write failed/i);
      return true;
    }
  );
  assert.deepEqual(calls.map(call => call[0]), [
    'createTeam', 'createFamily', 'createTeamMembership',
    'deleteTeamMembership', 'deleteFamily', 'deleteTeam',
  ]);
});


import { createTenantRepository } from '../functions/member-admin/src/tenant-data-access.js';

test('tenant repository scopes list and stamps tenant ownership on create', async () => {
  const calls = [];
  const fakeDb = {
    listRows: async args => (calls.push(['listRows', args]), { rows: [{ $id: 'a1', family_id: 'family-a' }] }),
    createRow: async args => (calls.push(['createRow', args]), { $id: args.rowId, ...args.data }),
    getRow: async () => ({ $id: 'a1', family_id: 'family-a' }),
    updateRow: async args => args,
    deleteRow: async args => args,
  };
  const repo = createTenantRepository({
    databaseId: 'db',
    tablesDb: fakeDb,
    query: { equal: (key, value) => ({ type: 'equal', key, value }) },
    permissionAdapters: {
      teamRole: (teamId, role) => role ? `${teamId}:${role}` : `${teamId}:all`,
      read: role => `read:${role}`,
      create: role => `create:${role}`,
      update: role => `update:${role}`,
      delete: role => `delete:${role}`,
    },
  });
  const listed = await repo.list('expenses', [], tenantA);
  assert.equal(listed[0].family_id, 'family-a');
  assert.deepEqual(calls[0][1].queries, [
    { type: 'equal', key: 'family_id', value: ['family-a'] },
  ]);
  const created = await repo.create('expenses', 'a2', { amount: 50 }, tenantA);
  assert.equal(created.family_id, 'family-a');
  assert.deepEqual(calls[1][1].permissions, [
    'read:team-a:all',
    'create:team-a:owner', 'create:team-a:admin', 'create:team-a:editor',
    'update:team-a:owner', 'update:team-a:admin', 'update:team-a:editor',
    'delete:team-a:owner', 'delete:team-a:admin',
  ]);
});

test('tenant repository refuses cross-family list results, update and delete', async () => {
  const fakeDb = {
    listRows: async () => ({ rows: [{ $id: 'b1', family_id: 'family-b' }] }),
    createRow: async args => args,
    getRow: async () => ({ $id: 'b1', family_id: 'family-b' }),
    updateRow: async args => args,
    deleteRow: async args => args,
  };
  const repo = createTenantRepository({
    databaseId: 'db',
    tablesDb: fakeDb,
    query: { equal: () => 'family-filter' },
    permissionAdapters: {
      teamRole: teamId => teamId,
      read: () => 'read',
      create: () => 'create',
      update: () => 'update',
      delete: () => 'delete',
    },
  });
  await assert.rejects(() => repo.list('expenses', [], tenantA), /cross-family/i);
  await assert.rejects(() => repo.update('expenses', 'b1', { amount: 1 }, tenantA), /cross-family/i);
  await assert.rejects(() => repo.remove('expenses', 'b1', tenantA), /cross-family/i);
});


import { readFile } from 'node:fs/promises';

test('tenant platform relies on Appwrite team creator ownership exactly once', async () => {
  const source = await readFile(new URL('../functions/tenant-platform/src/main.js', import.meta.url), 'utf8');
  const start = source.indexOf("if (action === 'createHousehold')");
  const end = source.indexOf("if (action === 'householdSummary')", start);
  assert.ok(start >= 0 && end > start, 'household bootstrap handler exists');
  const handler = source.slice(start, end);
  assert.match(handler, /teams\.create\(\{ teamId, name: displayName/);
  assert.doesNotMatch(handler, /teams\.createMembership\(/,
    'Appwrite assigns the team creator as owner; a second owner membership is invalid');
});


test('re-inviting an existing Team member synchronizes role and restores it on failure', async () => {
  const source = await readFile(new URL('../functions/tenant-platform/src/main.js', import.meta.url), 'utf8');
  const start = source.indexOf("if (action === 'inviteMember')");
  const end = source.indexOf("return responseError(res, 400, 'Unknown action.')", start);
  assert.ok(start >= 0 && end > start, 'member invitation handler exists');
  const handler = source.slice(start, end);
  assert.match(handler, /matchingTeamMemberships\.length > 1/,
    'ambiguous Team memberships fail closed');
  assert.match(handler, /teams\.updateMembership\(\{[\s\S]*?roles: \[role\]/,
    'existing Team member role is synchronized');
  assert.match(handler, /rollback\(teamMembershipUpdated, \(\) => teams\.updateMembership\([\s\S]*?roles: previousTeamRoles/,
    'a later failure restores the prior Team roles');
});
