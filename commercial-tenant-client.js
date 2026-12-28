/* Commercial multi-tenant client. Staging project only; never import this into app.runtime.js. */
(() => {
  'use strict';

  const CONFIG = Object.freeze({
    endpoint: 'https://sgp.cloud.appwrite.io/v1',
    projectId: '6b3209c2000c4fc7c4ec',
    databaseId: 'home-hisab-db',
    platformFunctionId: 'tenant-platform',
    dataFunctionId: 'tenant-data',
  });

  const sdk = window.Appwrite;
  if (!sdk?.Client || !sdk?.Account || !sdk?.Functions || !sdk?.ID) {
    throw new Error('Home Hisab staging Appwrite SDK is unavailable.');
  }

  const client = new sdk.Client().setEndpoint(CONFIG.endpoint).setProject(CONFIG.projectId);
  const account = new sdk.Account(client);
  const functions = new sdk.Functions(client);

  async function execute(functionId, payload) {
    const execution = await functions.createExecution({
      functionId,
      body: JSON.stringify(payload),
      async: false,
      method: 'POST',
      headers: { 'content-type': 'application/json' },
    });
    let result = {};
    try { result = JSON.parse(execution.responseBody || '{}'); }
    catch { throw new Error('Server returned an unreadable response.'); }
    if (execution.status === 'failed' || Number(execution.responseStatusCode || 0) >= 400 || result.ok === false) {
      throw new Error(result.message || execution.errors || 'Request could not be completed.');
    }
    return result;
  }

  async function register(email, password, name) {
    if (!email || !password || String(password).length < 8 || !name) {
      throw new Error('Name, valid email and password (at least 8 characters) are required.');
    }
    await account.create({ userId: sdk.ID.unique(), email: String(email).trim().toLowerCase(), password: String(password), name: String(name).trim() });
    await account.createEmailPasswordSession({ email: String(email).trim().toLowerCase(), password: String(password) });
    return account.get();
  }

  async function signIn(email, password) {
    await account.createEmailPasswordSession({ email: String(email).trim().toLowerCase(), password: String(password) });
    return account.get();
  }

  async function signOut() {
    try { await account.deleteSession({ sessionId: 'current' }); } catch {}
  }

  async function loginWithPin(familyId, phone, pin) {
    const result = await execute(CONFIG.platformFunctionId, { action: 'login', familyId: String(familyId || '').trim(), phone, pin });
    if (!result.userId || !result.tokenId || !result.secret) throw new Error('PIN login did not return a valid session token.');
    await account.createSession({ userId: result.userId, secret: result.secret });
    return { ...(await account.get()), familyId: result.familyId, name: result.name };
  }

  async function listHouseholds() {
    const result = await execute(CONFIG.platformFunctionId, { action: 'myHouseholds' });
    return result.households || [];
  }

  async function createHousehold(displayName, phone, pin) {
    const result = await execute(CONFIG.platformFunctionId, { action: 'createHousehold', displayName, phone, pin });
    return result.household || result;
  }

  async function inviteMember(familyId, member) {
    return execute(CONFIG.platformFunctionId, { action: 'inviteMember', familyId, ...member });
  }

  async function data(action, familyId, tableId, extra = {}) {
    return execute(CONFIG.dataFunctionId, { action, familyId, tableId, ...extra });
  }

  async function listRows(familyId, tableId) {
    const rows = [];
    let cursor = null;
    do {
      const page = await data('list', familyId, tableId, { limit: 100, ...(cursor ? { cursor } : {}) });
      rows.push(...(page.rows || []));
      cursor = page.nextCursor || null;
    } while (cursor);
    return rows;
  }

  const api = Object.freeze({
    config: CONFIG,
    account,
    register,
    signIn,
    signOut,
    loginWithPin,
    listHouseholds,
    createHousehold,
    inviteMember,
    listRows,
    createRow: (familyId, tableId, data, rowId) => dataCall('create', familyId, tableId, { data, ...(rowId ? { rowId } : {}) }),
    updateRow: (familyId, tableId, rowId, data) => dataCall('update', familyId, tableId, { rowId, data }),
    deleteRow: (familyId, tableId, rowId) => dataCall('delete', familyId, tableId, { rowId }),
    createTransaction: (familyId, ttl) => dataCall('createTransaction', familyId, '', { ttl }),
    finishTransaction: (familyId, transactionId, commit) => dataCall('updateTransaction', familyId, '', { transactionId, commit: !!commit, rollback: !commit }),
  });

  function dataCall(action, familyId, tableId, extra) {
    return execute(CONFIG.dataFunctionId, { action, familyId, tableId, ...extra });
  }

  window.HomeHisabTenant = api;
})();
