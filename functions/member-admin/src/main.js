import { Client, ID, Users, Teams, TablesDB, Query } from 'node-appwrite';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const DATABASE = 'home-hisab-db';
const MEMBERS = 'family-members';
const SECRETS = 'member-login-secrets';
const TEAM = 'home-hisab-family';
const normalizePhone = value => String(value || '').replace(/\D/g, '').slice(-10);
const validPin = value => /^\d{4}$/.test(String(value || ''));
const hashPin = pin => {
  const salt = randomBytes(16);
  const hash = scryptSync(String(pin), salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
};
const verifyPin = (pin, stored) => {
  try {
    const [saltHex, hashHex] = String(stored || '').split(':');
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    if (salt.length !== 16 || expected.length !== 64) return false;
    const actual = scryptSync(String(pin), salt, 64);
    return timingSafeEqual(actual, expected);
  } catch { return false; }
};

export default async ({ req, res, error }) => {
  try {
    if (req.method !== 'POST') return res.json({ ok: false, message: 'Method not allowed' }, 405);
    const body = req.bodyJson || (req.bodyRaw ? JSON.parse(req.bodyRaw) : {});
    const action = String(body.action || '');
    const phone = normalizePhone(body.phone);
    const pin = String(body.pin || '');
    const name = String(body.name || '').trim();
    const role = String(body.role || 'viewer');
    const userId = String(body.userId || '');

    // Appwrite injects a short-lived, scope-limited key for each function execution.
    const executionKey = req.headers?.['x-appwrite-key'] || req.headers?.['X-Appwrite-Key'];
    if (!executionKey) throw new Error('Appwrite execution key missing.');
    const client = new Client()
      .setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT)
      .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
      .setKey(executionKey);
    const users = new Users(client);
    const teams = new Teams(client);
    const tables = new TablesDB(client);

    const requireAdmin = async () => {
      const callerId = String(req.headers?.['x-appwrite-user-id'] || req.headers?.['X-Appwrite-User-Id'] || '');
      if (!callerId) throw new Error('Admin session जरूरी है। पहले Admin अकाउंट से लॉगिन करें।');
      const memberships = await teams.listMemberships({ teamId: TEAM });
      const membership = (memberships.memberships || []).find(m => m.userId === callerId && m.confirm);
      if (!membership || !(membership.roles || []).some(r => ['owner', 'admin'].includes(r))) {
        throw new Error('यह काम केवल Admin कर सकता है।');
      }
      return callerId;
    };
    const findByPhone = async value => {
      const result = await tables.listRows({ databaseId: DATABASE, tableId: SECRETS, queries: [Query.equal('phone', value), Query.limit(2)] });
      return (result.rows || [])[0] || null;
    };

    if (action === 'login') {
      if (!/^\d{10}$/.test(phone) || !validPin(pin)) return res.json({ ok: false, message: '10 अंकों का मोबाइल नंबर और 4 अंकों का PIN डालें।' }, 400);
      const secretRow = await findByPhone(phone);
      if (!secretRow || !secretRow.user_id || !secretRow.pin_hash) {
        return res.json({ ok: false, message: 'यह मोबाइल नंबर सक्रिय सदस्य के साथ सेट नहीं है। Admin से PIN सेट करवाएँ।' }, 404);
      }
      const profileResult = await tables.listRows({ databaseId: DATABASE, tableId: MEMBERS, queries: [Query.equal('user_id', secretRow.user_id), Query.limit(1)] });
      const member = (profileResult.rows || [])[0];
      if (!member || member.active === false) return res.json({ ok: false, message: 'यह सदस्य अकाउंट बंद है। Admin से संपर्क करें।' }, 403);
      const now = Date.now();
      const lockedUntil = secretRow.pin_locked_until ? new Date(secretRow.pin_locked_until).getTime() : 0;
      if (lockedUntil > now) return res.json({ ok: false, message: 'कई गलत प्रयास हुए हैं। 15 मिनट बाद फिर कोशिश करें।' }, 429);
      if (!verifyPin(pin, secretRow.pin_hash)) {
        const failures = Number(secretRow.pin_failures || 0) + 1;
        const lock = failures >= 5 ? new Date(now + 15 * 60 * 1000).toISOString() : null;
        await tables.updateRow({ databaseId: DATABASE, tableId: SECRETS, rowId: secretRow.$id, data: { pin_failures: lock ? 0 : failures, pin_locked_until: lock } });
        return res.json({ ok: false, message: lock ? '5 गलत प्रयास हो चुके हैं। 15 मिनट के लिए लॉगिन लॉक है।' : `PIN गलत है। ${5 - failures} प्रयास बाकी हैं।` }, 401);
      }
      await tables.updateRow({ databaseId: DATABASE, tableId: SECRETS, rowId: secretRow.$id, data: { pin_failures: 0, pin_locked_until: null } });
      const token = await users.createToken({ userId: secretRow.user_id, length: 32 });
      return res.json({ ok: true, userId: secretRow.user_id, tokenId: token.$id || token.id || token.tokenId, secret: token.secret, name: member.name });
    }

    if (action === 'create') {
      await requireAdmin();
      if (!/^\d{10}$/.test(phone) || !validPin(pin) || !name || !['viewer', 'editor', 'admin'].includes(role)) {
        return res.json({ ok: false, message: 'नाम, 10 अंकों का मोबाइल नंबर, 4 अंकों का PIN और सही अधिकार भरें।' }, 400);
      }
      if (await findByPhone(phone)) return res.json({ ok: false, message: 'यह मोबाइल नंबर पहले से किसी सदस्य के साथ जुड़ा है।' }, 409);
      const email = `hh${phone}@login.homehisab.app`;
      const found = await users.list({ search: email });
      let user = (found.users || []).find(u => String(u.email || '').toLowerCase() === email);
      const randomPassword = randomBytes(32).toString('base64url');
      if (user) {
        await users.updatePassword({ userId: user.$id, password: randomPassword });
        await users.updateName({ userId: user.$id, name });
      } else {
        user = await users.create({ userId: ID.unique(), email, password: randomPassword, name });
      }
      const memberships = await teams.listMemberships({ teamId: TEAM });
      const current = (memberships.memberships || []).find(m => m.userId === user.$id);
      if (current && !current.confirm) {
        await teams.deleteMembership({ teamId: TEAM, membershipId: current.$id });
        await teams.createMembership({ teamId: TEAM, roles: [role], userId: user.$id });
      } else if (current) {
        await teams.updateMembership({ teamId: TEAM, membershipId: current.$id, roles: [role] });
      } else {
        await teams.createMembership({ teamId: TEAM, roles: [role], userId: user.$id });
      }
      return res.json({ ok: true, userId: user.$id, email, name, role });
    }

    if (action === 'setPin' || action === 'reset') {
      await requireAdmin();
      if (!/^\d{10}$/.test(phone) || !validPin(pin) || !userId) return res.json({ ok: false, message: 'मोबाइल नंबर, सदस्य ID और 4 अंकों का PIN जरूरी है।' }, 400);
      const existingPhone = await findByPhone(phone);
      if (existingPhone && existingPhone.user_id !== userId) return res.json({ ok: false, message: 'यह मोबाइल नंबर किसी दूसरे सदस्य के साथ जुड़ा है।' }, 409);
      const result = await tables.listRows({ databaseId: DATABASE, tableId: MEMBERS, queries: [Query.equal('user_id', userId), Query.limit(2)] });
      const member = (result.rows || [])[0];
      if (!member) return res.json({ ok: false, message: 'पहले इस सदस्य की Family Profile बनाएँ।' }, 404);
      const secretResult = await tables.listRows({ databaseId: DATABASE, tableId: SECRETS, queries: [Query.equal('user_id', userId), Query.limit(1)] });
      const secretRow = (secretResult.rows || [])[0];
      const secretData = { phone, user_id: userId, pin_hash: hashPin(pin), pin_failures: 0, pin_locked_until: null };
      if (secretRow) await tables.updateRow({ databaseId: DATABASE, tableId: SECRETS, rowId: secretRow.$id, data: secretData });
      else await tables.createRow({ databaseId: DATABASE, tableId: SECRETS, rowId: ID.unique(), data: secretData, permissions: [] });
      return res.json({ ok: true, userId, phone, message: 'मोबाइल और PIN सेट हो गया।' });
    }

    return res.json({ ok: false, message: 'Unknown action' }, 400);
  } catch (e) {
    error(e?.stack || e?.message || String(e));
    return res.json({ ok: false, message: String(e?.message || 'Request failed').slice(0, 300) }, 400);
  }
};
