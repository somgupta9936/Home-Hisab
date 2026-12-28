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
  // Viewers are read-only. Editors/admins/owners can create and update;
  // deletion is reserved for admins and owners.
  const teamRole = role => adapters.teamRole(teamId, role);
  return [
    adapters.read(adapters.teamRole(teamId)),
    ...['owner', 'admin', 'editor'].map(role => adapters.create(teamRole(role))),
    ...['owner', 'admin', 'editor'].map(role => adapters.update(teamRole(role))),
    ...['owner', 'admin'].map(role => adapters.delete(teamRole(role))),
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


/**
 * Create a thin tenant repository around Appwrite TablesDB adapters.
 * The supplied context must be produced by the trusted server authorizer.
 */
export function createTenantRepository({ databaseId, tablesDb, query, permissionAdapters }) {
  if (!databaseId || !tablesDb ||
      typeof tablesDb.listRows !== 'function' ||
      typeof tablesDb.createRow !== 'function' ||
      typeof tablesDb.getRow !== 'function' ||
      typeof tablesDb.updateRow !== 'function' ||
      typeof tablesDb.deleteRow !== 'function' ||
      typeof query?.equal !== 'function') {
    throw new TypeError('Database, TablesDB and Query adapters are required.');
  }

  return Object.freeze({
    async list(tableId, queries, context) {
      const tenant = requireTenantContext(context);
      const scopedQueries = buildFamilyScopedQueries(queries, tenant, query.equal);
      const result = await tablesDb.listRows({
        databaseId, tableId, queries: scopedQueries,
      });
      const rows = result?.rows || [];
      // Treat any cross-tenant row returned by the backend as a hard integrity failure.
      rows.forEach(row => assertRowFamily(row, tenant));
      return rows;
    },

    async create(tableId, rowId, data, context) {
      const tenant = requireTenantContext(context);
      const row = scopeRowForCreate(data, tenant);
      const permissions = buildFamilyTeamPermissions(tenant.teamId, permissionAdapters);
      return tablesDb.createRow({
        databaseId, tableId, rowId, data: row, permissions,
      });
    },

    async update(tableId, rowId, data, context) {
      const tenant = requireTenantContext(context);
      const existing = await tablesDb.getRow({ databaseId, tableId, rowId });
      assertRowFamily(existing, tenant);
      const safeData = scopeRowForUpdate(data, tenant);
      return tablesDb.updateRow({ databaseId, tableId, rowId, data: safeData });
    },

    async remove(tableId, rowId, context) {
      const tenant = requireTenantContext(context);
      const existing = await tablesDb.getRow({ databaseId, tableId, rowId });
      assertRowFamily(existing, tenant);
      return tablesDb.deleteRow({ databaseId, tableId, rowId });
    },
  });
}
