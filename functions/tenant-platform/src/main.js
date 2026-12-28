import { Client, ID, Users, Teams, TablesDB, Query, Account } from 'node-appwrite';
import { hashPin, normalizePhone } from './policy.js';
import { commitPinAttempt } from './pin-attempt-store.js';

const DATABASE = process.env.HOME_HISAB_DATABASE_ID || 'home-hisab-db';
const FAMILIES = 'families';
const MEMBERSHIPS = 'family-memberships';
const HOUSEHOLD_TABLES = [
  'family-members', 'expenses', 'monthly-accounts', 'absences', 'payments',
  'extra-expenses', 'expense-folders', 'income', 'budgets', 'activity-log',
  'account-purchases', 'finance-transactions', 'loan-accounts',
  'finance-accounts', 'credit-cards', 'loan-payments',
];

function responseError(res, status, message) {
  return res.json({ ok: false, message }, status);
}

function requestHeader(req, name) {
  const headers = req.headers || {};
  const key = Object.keys(headers).find(item => item.toLowerCase() === name.toLowerCase());
  return key ? String(headers[key] || '') : '';
}

function makePrivilegedClient(req) {
  const key = requestHeader(req, 'x-appwrite-key');
  if (!key) throw new Error('Appwrite execution key missing.');
  return new Client()
    .setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT)
    .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
    .setKey(key);
}

async function authenticateUser(req) {
  const jwt = requestHeader(req, 'x-appwrite-user-jwt');
  if (!jwt) return null;
  const client = new Client()
    .setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT)
    .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
    .setJWT(jwt);
  // Appwrite validates signature, expiry and session revocation on this request.
  const account = new Account(client);
  const user = await account.get();
  return user && user.$id ? user.$id : null;
}

async function listMemberships(tables, userId, familyId = null) {
  const rows = [];
  let cursor = null;
  while (true) {
    const queries = [
      Query.equal('user_id', userId),
      Query.equal('active', true),
      Query.limit(100),
    ];
    if (familyId) queries.push(Query.equal('family_id', familyId));
    if (cursor) queries.push(Query.cursorAfter(cursor));
    const result = await tables.listRows({
      databaseId: DATABASE,
      tableId: MEMBERSHIPS,
      queries,
    });
    const page = result.rows || [];
    rows.push(...page);
    if (page.length < 100) break;
    const nextCursor = page[page.length - 1]?.$id;
    if (!nextCursor || nextCursor === cursor) throw new Error('Household membership pagination failed.');
    cursor = nextCursor;
  }
  return rows;
}

async function authorizeFamily(tables, userId, familyId) {
  if (!userId || !familyId) throw new Error('Login and household selection are required.');
  const memberships = await listMemberships(tables, userId, familyId);
  const matches = memberships.filter(row => row.family_id === familyId && row.active !== false);
  if (matches.length !== 1) throw new Error('Household access denied.');
  const family = await tables.getRow({ databaseId: DATABASE, tableId: FAMILIES, rowId: familyId });
  if (family.$id !== familyId || family.team_id !== matches[0].team_id) {
    throw new Error('Household membership integrity check failed.');
  }
  return { family, membership: matches[0] };
}

export default async ({ req, res, log, error }) => {
  try {
    if (req.method !== 'POST') return responseError(res, 405, 'Method not allowed.');
    const body = req.bodyJson || {};
    const action = String(body.action || '');
    // Never trust a caller-supplied user-id header. Resolve identity from a
    // session JWT validated by Appwrite; keep the function key for privileged
    // server operations only after the caller identity is established.
    let userId = null;
    if (action !== 'login') {
      try { userId = await authenticateUser(req); }
      catch { return responseError(res, 401, 'Valid Appwrite session required.'); }
      if (!userId) return responseError(res, 401, 'Valid Appwrite session required.');
    }
    const client = makePrivilegedClient(req);
    const users = new Users(client);
    const teams = new Teams(client);
    const tables = new TablesDB(client);

    if (action === 'login') {
      const familyId = String(body.familyId || '');
      const phone = normalizePhone(body.phone);
      const pin = String(body.pin || '');
      if (!familyId || !/^\d{10}$/.test(phone) || !/^\d{4}$/.test(pin)) {
        return responseError(res, 400, 'Household, 10-digit mobile and 4-digit PIN are required.');
      }
      const family = await tables.getRow({ databaseId: DATABASE, tableId: FAMILIES, rowId: familyId });
      const matches = await tables.listRows({
        databaseId: DATABASE, tableId: MEMBERSHIPS,
        queries: [Query.equal('family_id', familyId), Query.equal('phone', phone), Query.equal('active', true), Query.limit(2)],
      });
      const membership = (matches.rows || []).length === 1 ? matches.rows[0] : null;
      if (!membership || membership.team_id !== family.team_id) return responseError(res, 401, 'Mobile/PIN does not match this household.');
      const secrets = await tables.listRows({
        databaseId: DATABASE, tableId: 'member-login-secrets',
        queries: [Query.equal('membership_id', membership.$id), Query.equal('family_id', familyId), Query.limit(2)],
      });
      const secret = (secrets.rows || []).length === 1 ? secrets.rows[0] : null;
      if (!secret || secret.user_id !== membership.user_id) return responseError(res, 401, 'Mobile/PIN does not match this household.');
      const attempt = await commitPinAttempt({
        tables, databaseId: DATABASE, secretId: secret.$id, pin,
      });
      if (!attempt.allowed) {
        return responseError(res, attempt.status, attempt.locked
          ? 'Too many incorrect PIN attempts. Try again after 15 minutes.'
          : 'Mobile/PIN does not match this household.');
      }
      const profiles = await tables.listRows({
        databaseId: DATABASE, tableId: 'family-members',
        queries: [
          Query.equal('family_id', familyId),
          Query.equal('user_id', membership.user_id),
          Query.equal('active', true),
          Query.limit(2),
        ],
      });
      const profile = (profiles.rows || []).length === 1 ? profiles.rows[0] : null;
      if (!profile) return responseError(res, 401, 'Member profile is not active in this household.');
      const token = await users.createToken({ userId: membership.user_id, length: 32 });
      return res.json({ ok: true, userId: membership.user_id, tokenId: token.$id || token.id, secret: token.secret, familyId, name: profile.name || '' });
    }

    if (!userId) return responseError(res, 401, 'Valid Appwrite login required.');

    if (action === 'myHouseholds') {
      const memberships = await listMemberships(tables, userId);
      const households = [];
      for (const membership of memberships) {
        const family = await tables.getRow({
          databaseId: DATABASE, tableId: FAMILIES, rowId: membership.family_id,
        });
        if (family.team_id !== membership.team_id) throw new Error('Household membership integrity check failed.');
        households.push({
          familyId: family.$id,
          displayName: family.display_name,
          role: membership.role,
          plan: family.plan,
          subscriptionStatus: family.subscription_status,
          grandfatheredFree: family.grandfathered_free === true || membership.legacy_free === true,
        });
      }
      return res.json({ ok: true, households });
    }

    if (action === 'createHousehold') {
      const displayName = String(body.displayName || '').trim();
      const phone = String(body.phone || '').replace(/\\D/g, '').slice(-10);
      const pin = String(body.pin || '');
      if (!displayName || displayName.length > 120) {
        return responseError(res, 400, 'Household name must be between 1 and 120 characters.');
      }
      if (!/^\\d{10}$/.test(phone) || !/^\\d{4}$/.test(pin)) {
        return responseError(res, 400, 'A 10-digit mobile number and 4-digit PIN are required to activate household login.');
      }
      const familyId = ID.unique();
      const teamId = ID.unique();
      const membershipId = ID.unique();
      let teamCreated = false;
      let familyCreated = false;
      let familyMemberCreated = false;
      let ownerProfileCreated = false;
      let ownerSecretCreated = false;
      try {
        await teams.create({ teamId, name: displayName, roles: ['admin', 'editor', 'viewer'] });
        teamCreated = true;
        await tables.createRow({
          databaseId: DATABASE, tableId: FAMILIES, rowId: familyId,
          data: {
            owner_user_id: userId, team_id: teamId, display_name: displayName,
            plan: 'free', subscription_status: 'free', grandfathered_free: false,
          },
          permissions: [],
        });
        familyCreated = true;
        // Appwrite automatically makes the team creator its owner.
        // Do not create a second owner membership for the same user.
        await tables.createRow({
          databaseId: DATABASE, tableId: MEMBERSHIPS, rowId: membershipId,
          data: {
            family_id: familyId, team_id: teamId, user_id: userId,
            role: 'owner', phone, active: true, legacy_free: false,
          },
          permissions: [],
        });
        familyMemberCreated = true;
        const owner = await users.get({ userId });
        await tables.createRow({
          databaseId: DATABASE, tableId: 'family-members', rowId: ID.unique(),
          data: {
            family_id: familyId,
            name: String(owner.name || 'Owner').slice(0, 120),
            role: 'owner',
            phone,
            can_edit: true,
            active: true,
            email: owner.email || '',
            user_id: userId,
          },
          permissions: [],
        });
        ownerProfileCreated = true;
        await tables.createRow({
          databaseId: DATABASE, tableId: 'member-login-secrets', rowId: ID.unique(),
          data: {
            family_id: familyId,
            membership_id: membershipId,
            user_id: userId,
            phone,
            pin_hash: hashPin(pin),
            pin_failures: 0,
            pin_locked_until: null,
          },
          permissions: [],
        });
        ownerSecretCreated = true;
        return res.json({
          ok: true, household: {
            familyId, displayName, role: 'owner', plan: 'free',
            subscriptionStatus: 'free', grandfatheredFree: false,
          },
        }, 201);
      } catch (cause) {
        const rollbackErrors = [];
        const rollback = async (condition, fn) => {
          if (!condition) return;
          try { await fn(); } catch (e) { rollbackErrors.push(String(e?.message || e)); }
        };
        await rollback(ownerProfileCreated, async () => {
          const profiles = await tables.listRows({
            databaseId: DATABASE, tableId: 'family-members',
            queries: [Query.equal('family_id', familyId), Query.equal('user_id', userId), Query.limit(2)],
          });
          for (const profile of profiles.rows || []) {
            await tables.deleteRow({ databaseId: DATABASE, tableId: 'family-members', rowId: profile.$id });
          }
        });
        await rollback(ownerSecretCreated, async () => {
          const secrets = await tables.listRows({
            databaseId: DATABASE, tableId: 'member-login-secrets',
            queries: [Query.equal('family_id', familyId), Query.equal('membership_id', membershipId), Query.limit(2)],
          });
          for (const secret of secrets.rows || []) {
            await tables.deleteRow({ databaseId: DATABASE, tableId: 'member-login-secrets', rowId: secret.$id });
          }
        });
        await rollback(familyMemberCreated, () => tables.deleteRow({ databaseId: DATABASE, tableId: MEMBERSHIPS, rowId: membershipId }));
        await rollback(familyCreated, () => tables.deleteRow({ databaseId: DATABASE, tableId: FAMILIES, rowId: familyId }));
        await rollback(teamCreated, () => teams.delete({ teamId }));
        log('Household bootstrap rollback: ' + JSON.stringify(rollbackErrors));
        throw cause;
      }
    }

    if (action === 'householdSummary') {
      const familyId = String(body.familyId || '');
      const { family, membership } = await authorizeFamily(tables, userId, familyId);
      return res.json({
        ok: true,
        household: {
          familyId: family.$id, displayName: family.display_name,
          role: membership.role, plan: family.plan,
          subscriptionStatus: family.subscription_status,
          grandfatheredFree: family.grandfathered_free === true || membership.legacy_free === true,
        },
        dataTables: HOUSEHOLD_TABLES,
      });
    }

    if (action === 'inviteMember') {
      const familyId = String(body.familyId || '');
      const phone = String(body.phone || '').replace(/\D/g, '').slice(-10);
      const name = String(body.name || '').trim();
      const role = String(body.role || 'viewer');
      const pin = String(body.pin || '');
      if (!/^\d{10}$/.test(phone) || !name || name.length > 120 || !/^\d{4}$/.test(pin) ||
          !['viewer', 'editor', 'admin'].includes(role)) {
        return responseError(res, 400, 'Valid name, 10-digit mobile, 4-digit PIN and role are required.');
      }
      const { family, membership: actor } = await authorizeFamily(tables, userId, familyId);
      if (!['owner', 'admin'].includes(String(actor.role).toLowerCase())) {
        return responseError(res, 403, 'Only household owner/admin can add members.');
      }
      const duplicate = await tables.listRows({
        databaseId: DATABASE, tableId: MEMBERSHIPS,
        queries: [Query.equal('family_id', familyId), Query.equal('phone', phone), Query.equal('active', true), Query.limit(2)],
      });
      if ((duplicate.rows || []).length) return responseError(res, 409, 'This mobile number is already in this household.');
      const email = `hh${phone}@login.homehisab.app`;
      const found = await users.list({ search: email });
      let user = (found.users || []).find(u => String(u.email || '').toLowerCase() === email);
      const createdUser = !user;
      if (!user) {
        user = await users.create({ userId: ID.unique(), email, password: ID.unique() + ID.unique(), name });
      }
      const newMembershipId = ID.unique();
      const profileId = ID.unique();
      const secretId = ID.unique();
      let teamMembershipCreated = false;
      let teamMembershipUpdated = false;
      let previousTeamRoles = null;
      let existingTeamMembershipId = null;
      let familyMembershipCreated = false;
      let profileCreated = false;
      let secretCreated = false;
      try {
        const existingTeamMembers = await teams.listMemberships({ teamId: family.team_id });
        const matchingTeamMemberships = (existingTeamMembers.memberships || [])
          .filter(m => m.userId === user.$id);
        if (matchingTeamMemberships.length > 1) {
          throw new Error('Duplicate Appwrite Team memberships require manual review.');
        }
        const existingTeamMembership = matchingTeamMemberships[0] || null;
        if (!existingTeamMembership) {
          await teams.createMembership({ teamId: family.team_id, roles: [role], userId: user.$id });
          teamMembershipCreated = true;
        } else {
          existingTeamMembershipId = existingTeamMembership.$id;
          previousTeamRoles = Array.isArray(existingTeamMembership.roles)
            ? [...existingTeamMembership.roles] : [];
          if (previousTeamRoles.length !== 1 || previousTeamRoles[0] !== role) {
            await teams.updateMembership({
              teamId: family.team_id,
              membershipId: existingTeamMembershipId,
              roles: [role],
            });
            teamMembershipUpdated = true;
          }
        }
        await tables.createRow({
          databaseId: DATABASE, tableId: MEMBERSHIPS, rowId: newMembershipId,
          data: {
            family_id: familyId, team_id: family.team_id, user_id: user.$id,
            phone, role, active: true, legacy_free: false,
          },
          permissions: [],
        });
        familyMembershipCreated = true;
        await tables.createRow({
          databaseId: DATABASE, tableId: 'family-members', rowId: profileId,
          data: {
            family_id: familyId, name, role,
            can_edit: ['owner', 'admin', 'editor'].includes(role),
            active: true, email, user_id: user.$id, phone,
          },
          permissions: [],
        });
        profileCreated = true;
        // PIN secrets are private and only the server Function can access this table.
        await tables.createRow({
          databaseId: DATABASE, tableId: 'member-login-secrets', rowId: secretId,
          data: {
            family_id: familyId, membership_id: newMembershipId, user_id: user.$id,
            phone, pin_hash: hashPin(pin), pin_failures: 0, pin_locked_until: null,
          },
          permissions: [],
        });
        secretCreated = true;
      } catch (cause) {
        const rollbackErrors = [];
        const rollback = async (condition, fn) => {
          if (!condition) return;
          try { await fn(); } catch (e) { rollbackErrors.push(String(e?.message || e)); }
        };
        await rollback(secretCreated, () => tables.deleteRow({ databaseId: DATABASE, tableId: 'member-login-secrets', rowId: secretId }));
        await rollback(profileCreated, () => tables.deleteRow({ databaseId: DATABASE, tableId: 'family-members', rowId: profileId }));
        await rollback(familyMembershipCreated, () => tables.deleteRow({ databaseId: DATABASE, tableId: MEMBERSHIPS, rowId: newMembershipId }));
        await rollback(teamMembershipCreated, async () => {
          const teamRows = await teams.listMemberships({ teamId: family.team_id });
          const tm = (teamRows.memberships || []).find(m => m.userId === user.$id);
          if (tm) await teams.deleteMembership({ teamId: family.team_id, membershipId: tm.$id });
        });
        await rollback(teamMembershipUpdated, () => teams.updateMembership({
          teamId: family.team_id,
          membershipId: existingTeamMembershipId,
          roles: previousTeamRoles,
        }));
        await rollback(createdUser, () => users.delete({ userId: user.$id }));
        log('Member invitation rollback: ' + JSON.stringify(rollbackErrors));
        throw cause;
      }
      return res.json({
        ok: true, member: { membershipId: newMembershipId, profileId, userId: user.$id, name, phone, role },
      }, 201);
    }

    return responseError(res, 400, 'Unknown action.');
  } catch (e) {
    error(e?.stack || e?.message || String(e));
    const message = String(e?.message || 'Request failed').slice(0, 240);
    return responseError(res, /access denied|membership|login required/i.test(message) ? 403 : 400, message);
  }
};
