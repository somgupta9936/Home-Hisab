import {
  Client, TablesDB, Query, Account, Permission, Role,
} from 'node-appwrite';
import { randomUUID } from 'node:crypto';

const DATABASE = process.env.HOME_HISAB_DATABASE_ID || 'home-hisab-db';
const FAMILIES = 'families';
const MEMBERSHIPS = 'family-memberships';
const TENANT_TRANSACTIONS = 'tenant-transactions';
const READ_TABLES = new Set([
  'family-members', 'expenses', 'monthly-accounts', 'absences', 'payments',
  'extra-expenses', 'expense-folders', 'income', 'budgets', 'activity-log',
  'account-purchases', 'finance-transactions', 'loan-accounts',
  'finance-accounts', 'credit-cards', 'loan-payments',
]);
const WRITE_TABLES = new Set([
  'expenses', 'monthly-accounts', 'absences', 'payments', 'extra-expenses',
  'expense-folders', 'income', 'budgets', 'activity-log', 'account-purchases',
  'finance-transactions', 'loan-accounts', 'finance-accounts',
  'credit-cards', 'loan-payments',
]);

function header(req, name) {
  const headers = req.headers || {};
  const key = Object.keys(headers).find(k => k.toLowerCase() === name.toLowerCase());
  return key ? String(headers[key] || '') : '';
}

function jsonError(res, status, message) {
  return res.json({ ok: false, message }, status);
}

async function authenticate(req) {
  const jwt = header(req, 'x-appwrite-user-jwt');
  if (!jwt) return null;
  const client = new Client()
    .setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT)
    .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
    .setJWT(jwt);
  const account = new Account(client);
  const user = await account.get();
  return user?.$id || null;
}

function privilegedClient(req) {
  const key = header(req, 'x-appwrite-key');
  if (!key) throw new Error('Function execution key missing.');
  return new Client()
    .setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT)
    .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
    .setKey(key);
}

async function tenantContext(tables, userId, familyId) {
  if (!userId || !familyId) throw new Error('Household selection is required.');
  const membershipPage = await tables.listRows({
    databaseId: DATABASE,
    tableId: MEMBERSHIPS,
    queries: [
      Query.equal('family_id', familyId),
      Query.equal('user_id', userId),
      Query.equal('active', true),
      Query.limit(2),
    ],
  });
  const memberships = membershipPage.rows || [];
  if (memberships.length !== 1) throw new Error('Household access denied.');
  const membership = memberships[0];
  const family = await tables.getRow({
    databaseId: DATABASE, tableId: FAMILIES, rowId: familyId,
  });
  if (family.$id !== familyId || family.team_id !== membership.team_id) {
    throw new Error('Household membership integrity check failed.');
  }
  if (!['owner', 'admin', 'editor', 'viewer'].includes(membership.role)) {
    throw new Error('Household role is invalid.');
  }
  return Object.freeze({
    familyId, teamId: family.team_id, role: membership.role, userId,
  });
}

function requireRole(context, roles) {
  if (!roles.includes(context.role)) throw new Error('आपको इस काम की अनुमति नहीं है।');
}

function assertTable(tableId, allowlist) {
  if (!allowlist.has(tableId)) throw new Error('Table is not available through this API.');
}

async function requireTenantTransaction(tables, transactionId, context) {
  if (!transactionId) return null;
  const result = await tables.listRows({
    databaseId: DATABASE,
    tableId: TENANT_TRANSACTIONS,
    queries: [
      Query.equal('transaction_id', transactionId),
      Query.equal('family_id', context.familyId),
      Query.equal('user_id', context.userId),
      Query.limit(2),
    ],
  });
  const rows = result.rows || [];
  if (rows.length !== 1) throw new Error('Transaction is not owned by this household session.');
  return rows[0];
}

function familyPermissions(teamId) {
  return [
    Permission.read(Role.team(teamId)),
    ...['owner', 'admin', 'editor'].map(role => Permission.create(Role.team(teamId, role))),
    ...['owner', 'admin', 'editor'].map(role => Permission.update(Role.team(teamId, role))),
    ...['owner', 'admin'].map(role => Permission.delete(Role.team(teamId, role))),
  ];
}

export default async ({ req, res, error }) => {
  try {
    if (req.method !== 'POST') return jsonError(res, 405, 'Method not allowed.');
    let userId;
    try { userId = await authenticate(req); }
    catch { return jsonError(res, 401, 'Valid Appwrite session required.'); }
    if (!userId) return jsonError(res, 401, 'Valid Appwrite session required.');

    const body = req.bodyJson || {};
    const action = String(body.action || '');
    const familyId = String(body.familyId || '');
    const tableId = String(body.tableId || '');
    const client = privilegedClient(req);
    const tables = new TablesDB(client);
    const context = await tenantContext(tables, userId, familyId);

    if (action === 'createTransaction') {
      const ttl = Math.min(300, Math.max(30, Number(body.ttl) || 60));
      const transaction = await tables.createTransaction({ ttl });
      try {
        await tables.createRow({
          databaseId: DATABASE,
          tableId: TENANT_TRANSACTIONS,
          rowId: transaction.$id,
          data: {
            family_id: familyId, user_id: userId,
            transaction_id: transaction.$id, created_at: new Date().toISOString(),
          },
        });
      } catch (registryError) {
        try { await tables.updateTransaction({ transactionId: transaction.$id, rollback: true }); } catch {}
        throw registryError;
      }
      return res.json({ ok: true, transaction });
    }

    if (action === 'updateTransaction') {
      const transactionId = String(body.transactionId || '');
      const registry = await requireTenantTransaction(tables, transactionId, context);
      if (!registry || (body.commit !== true && body.rollback !== true) ||
          (body.commit === true && body.rollback === true)) {
        return jsonError(res, 400, 'A valid household transaction and exactly one finalization action are required.');
      }
      const result = await tables.updateTransaction({
        transactionId, commit: body.commit === true, rollback: body.rollback === true,
      });
      await tables.deleteRow({
        databaseId: DATABASE, tableId: TENANT_TRANSACTIONS, rowId: registry.$id,
      });
      return res.json({ ok: true, transaction: result });
    }

    if (action === 'list') {
      assertTable(tableId, READ_TABLES);
      const limit = Math.min(100, Math.max(1, Number(body.limit) || 100));
      const queries = [
        Query.equal('family_id', familyId),
        Query.limit(limit),
        Query.orderDesc('$createdAt'),
      ];
      if (body.cursor) queries.push(Query.cursorAfter(String(body.cursor)));
      const transactionId = body.transactionId ? String(body.transactionId) : undefined;
      if (transactionId) await requireTenantTransaction(tables, transactionId, context);
      const result = await tables.listRows({ databaseId: DATABASE, tableId, queries, ...(transactionId ? { transactionId } : {}) });
      const rows = result.rows || [];
      if (rows.some(row => row.family_id !== familyId)) {
        throw new Error('Cross-household data returned; request stopped.');
      }
      return res.json({
        ok: true, rows,
        nextCursor: rows.length === limit ? rows[rows.length - 1].$id : null,
      });
    }

    if (action === 'create') {
      assertTable(tableId, WRITE_TABLES);
      requireRole(context, ['owner', 'admin', 'editor']);
      const data = body.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return jsonError(res, 400, 'A row object is required.');
      }
      if (data.family_id && data.family_id !== familyId) {
        return jsonError(res, 403, 'Cross-household row creation denied.');
      }
      const row = { ...data, family_id: familyId };
      const transactionId = body.transactionId ? String(body.transactionId) : undefined;
      if (transactionId) await requireTenantTransaction(tables, transactionId, context);
      const created = await tables.createRow({
        databaseId: DATABASE, tableId,
        rowId: String(body.rowId || randomUUID()),
        data: row, permissions: familyPermissions(context.teamId),
        ...(transactionId ? { transactionId } : {}),
      });
      if (created.family_id !== familyId) throw new Error('Created row tenant verification failed.');
      return res.json({ ok: true, row: created });
    }

    if (action === 'update') {
      assertTable(tableId, WRITE_TABLES);
      requireRole(context, ['owner', 'admin', 'editor']);
      const rowId = String(body.rowId || '');
      const data = body.data;
      if (!rowId || !data || typeof data !== 'object' || Array.isArray(data)) {
        return jsonError(res, 400, 'Row ID and update object are required.');
      }
      if (data.family_id && data.family_id !== familyId) {
        return jsonError(res, 403, 'Cross-household row update denied.');
      }
      const transactionId = body.transactionId ? String(body.transactionId) : undefined;
      if (transactionId) await requireTenantTransaction(tables, transactionId, context);
      const existing = await tables.getRow({ databaseId: DATABASE, tableId, rowId, ...(transactionId ? { transactionId } : {}) });
      if (existing.family_id !== familyId) return jsonError(res, 404, 'Record not found.');
      const { family_id: _ignored, ...safeData } = data;
      const updated = await tables.updateRow({
        databaseId: DATABASE, tableId, rowId, data: safeData,
        ...(transactionId ? { transactionId } : {}),
      });
      if (updated.family_id !== familyId) throw new Error('Updated row tenant verification failed.');
      return res.json({ ok: true, row: updated });
    }

    if (action === 'delete') {
      assertTable(tableId, WRITE_TABLES);
      requireRole(context, ['owner', 'admin']);
      const rowId = String(body.rowId || '');
      if (!rowId) return jsonError(res, 400, 'Row ID is required.');
      const transactionId = body.transactionId ? String(body.transactionId) : undefined;
      if (transactionId) await requireTenantTransaction(tables, transactionId, context);
      const existing = await tables.getRow({ databaseId: DATABASE, tableId, rowId, ...(transactionId ? { transactionId } : {}) });
      if (existing.family_id !== familyId) return jsonError(res, 404, 'Record not found.');
      await tables.deleteRow({ databaseId: DATABASE, tableId, rowId, ...(transactionId ? { transactionId } : {}) });
      return res.json({ ok: true, deleted: true });
    }

    return jsonError(res, 400, 'Unsupported action.');
  } catch (err) {
    if (typeof error === 'function') error(err);
    const message = String(err?.message || 'Request failed.');
    const status = /access denied|permission|not allowed|Cross-household|integrity check|role is invalid/i.test(message) ? 403 : 400;
    return jsonError(res, status, message);
  }
};
