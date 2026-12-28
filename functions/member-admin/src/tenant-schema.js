/**
 * Canonical tenant schema manifest shared by migration tooling and tests.
 * Keep in sync with Appwrite TablesDB. This file does not create attributes.
 */
export const PLATFORM_TABLES = Object.freeze([
  'families',
  'family-memberships',
  'platform-admins',
]);

export const HOUSEHOLD_TABLES = Object.freeze([
  'family-members',
  'expenses',
  'monthly-accounts',
  'absences',
  'payments',
  'extra-expenses',
  'expense-folders',
  'income',
  'budgets',
  'activity-log',
  'account-purchases',
  'finance-transactions',
  'loan-accounts',
  'finance-accounts',
  'credit-cards',
  'loan-payments',
]);

export const FUNCTION_ONLY_TABLES = Object.freeze([
  'member-login-secrets',
  'tenant-transactions',
]);

export const REQUIRED_FAMILY_ATTRIBUTES = Object.freeze([
  'family_id',
]);

export const REQUIRED_TABLE_ATTRIBUTES = Object.freeze({
  families: ['owner_user_id', 'team_id', 'display_name', 'plan', 'subscription_status', 'grandfathered_free'],
  'family-memberships': ['family_id', 'team_id', 'user_id', 'phone', 'role', 'active', 'legacy_free'],
  'platform-admins': ['user_id'],
  'member-login-secrets': ['family_id', 'membership_id', 'user_id', 'pin_hash'],
  'tenant-transactions': ['family_id', 'user_id', 'transaction_id', 'created_at'],
});

export function validateTenantSchemaManifest({ existingTables, attributesByTable }) {
  if (!Array.isArray(existingTables) || !attributesByTable || typeof attributesByTable !== 'object') {
    throw new Error('A complete Appwrite schema inventory is required.');
  }
  const tableSet = new Set(existingTables);
  const missingHouseholdTables = HOUSEHOLD_TABLES.filter(table => !tableSet.has(table));
  const missingPlatformTables = PLATFORM_TABLES.filter(table => !tableSet.has(table));
  const missingFamilyAttributes = HOUSEHOLD_TABLES.flatMap(table => {
    if (!tableSet.has(table)) return [];
    const attributes = new Set(attributesByTable[table] || []);
    return REQUIRED_FAMILY_ATTRIBUTES
      .filter(attribute => !attributes.has(attribute))
      .map(attribute => ({ table, attribute }));
  });
  const secretTableMissing = FUNCTION_ONLY_TABLES.filter(table => !tableSet.has(table));
  const missingPlatformAttributes = [...PLATFORM_TABLES, ...FUNCTION_ONLY_TABLES].flatMap(table => {
    if (!tableSet.has(table)) return [];
    const attributes = new Set(attributesByTable[table] || []);
    return (REQUIRED_TABLE_ATTRIBUTES[table] || [])
      .filter(attribute => !attributes.has(attribute))
      .map(attribute => ({ table, attribute }));
  });
  return Object.freeze({
    ok: !missingHouseholdTables.length && !missingPlatformTables.length &&
      !missingFamilyAttributes.length && !secretTableMissing.length && !missingPlatformAttributes.length,
    missingHouseholdTables,
    missingPlatformTables,
    missingFamilyAttributes,
    missingPlatformAttributes,
    secretTableMissing,
    householdTableCount: HOUSEHOLD_TABLES.length,
  });
}
