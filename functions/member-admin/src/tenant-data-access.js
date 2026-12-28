/**
 * Tenant data-boundary helpers shared by server adapters and tests.
 *
 * These helpers do not authorize a caller. Always obtain the immutable
 * tenant context from createTenantAuthorizer() before using them.
 */

function requireTenantContext(context) {
  if (!context || typeof context.familyId !== 'string' || !context.familyId ||
      typeof context.teamId !== 'string' || !context.teamId) {
    throw new Error('Verified tenant context is required.');
  }
  return context;
}

/** Append an ANDed family_id filter to every Appwrite TablesDB list query. */
export function buildFamilyScopedQueries(queries, context, equalQuery) {
  const tenant = requireTenantContext(context);
  if (!Array.isArray(queries) || typeof equalQuery !== 'function') {
    throw new TypeError('Queries and an Appwrite equal-query adapter are required.');
  }
  return [...queries, equalQuery('family_id', [tenant.familyId])];
}

/** Force server-derived family_id on create; never accept a foreign tenant ID. */
export function scopeRowForCreate(data, context) {
  const tenant = requireTenantContext(context);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('A row object is required.');
  }
  if (data.family_id && data.family_id !== tenant.familyId) {
    throw new Error('Cross-family row creation denied.');
  }
  return { ...data, family_id: tenant.familyId };
}

/** Prevent updates from moving a row to another family. */
export function scopeRowForUpdate(data, context) {
  const tenant = requireTenantContext(context);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('A row update object is required.');
  }
  if (data.family_id && data.family_id !== tenant.familyId) {
    throw new Error('Cross-family row update denied.');
  }
  const { family_id: _ignored, ...safeData } = data;
  return safeData;
}

/** Assert a fetched row belongs to the authorized family before using it. */
export function assertRowFamily(row, context) {
  const tenant = requireTenantContext(context);
  if (!row || row.family_id !== tenant.familyId) {
    throw new Error('Cross-family row access denied.');
  }
  return row;
}

/**
 * Construct team-only permissions using Appwrite Permission/Role adapters.
 * No public or authenticated-user-wide permission is granted.
 */
export function buildFamilyTeamPermissions(teamId, adapters) {
  if (typeof teamId !== 'string' || !teamId ||
      !adapters || typeof adapters.read !== 'function' ||
      typeof adapters.create !== 'function' ||
      typeof adapters.update !== 'function' ||
      typeof adapters.delete !== 'function' ||
      typeof adapters.teamRole !== 'function') {
    throw new TypeError('A family Team and Appwrite permission adapters are required.');
  }
  const role = adapters.teamRole(teamId);
  return [
    adapters.read(role),
    adapters.create(role),
    adapters.update(role),
    adapters.delete(role),
  ];
}

/** Ensure a receipt folder cannot be selected from another household. */
export function buildFamilyReceiptFolder(context, objectId) {
  const tenant = requireTenantContext(context);
  if (typeof objectId !== 'string' || !/^[A-Za-z0-9._-]{1,36}$/.test(objectId)) {
    throw new Error('A valid receipt object ID is required.');
  }
  return `families/${tenant.familyId}/receipts/${objectId}`;
}
