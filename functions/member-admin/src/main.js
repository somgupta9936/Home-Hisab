import { Client, ID, Users, Teams } from 'node-appwrite';

export default async ({ req, res, error }) => {
  try {
    if (req.method !== 'POST') return res.json({ ok: false, message: 'Method not allowed' }, 405);
    const body = req.bodyJson || (req.bodyRaw ? JSON.parse(req.bodyRaw) : {});
    const action = String(body.action || '');
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const name = String(body.name || '').trim();
    const role = String(body.role || 'viewer');
    const userId = String(body.userId || '');
    if (!['viewer', 'editor', 'admin'].includes(role)) return res.json({ ok: false, message: 'Invalid role' }, 400);
    const client = new Client()
      .setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT)
      .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
      .setKey(process.env.APPWRITE_FUNCTION_API_KEY);
    const users = new Users(client);
    const teams = new Teams(client);
    if (action === 'create') {
      if (!email || !name || password.length < 8) return res.json({ ok: false, message: 'नाम, सही ईमेल और कम से कम 8 अक्षर का पासवर्ड जरूरी है।' }, 400);
      const found = await users.list({ search: email });
      let user = (found.users || []).find(u => String(u.email || '').toLowerCase() === email);
      if (user) {
        await users.updatePassword({ userId: user.$id, password });
        try { await users.updateName({ userId: user.$id, name }); } catch {}
      } else {
        user = await users.create({ userId: ID.unique(), email, password, name });
      }
      const memberships = await teams.listMemberships({ teamId: 'home-hisab-family' });
      const current = (memberships.memberships || []).find(m => m.userId === user.$id);
      if (current && !current.confirm) {
        await teams.deleteMembership({ teamId: 'home-hisab-family', membershipId: current.$id });
        await teams.createMembership({ teamId: 'home-hisab-family', roles: [role], userId: user.$id });
      } else if (current) {
        await teams.updateMembership({ teamId: 'home-hisab-family', membershipId: current.$id, roles: [role] });
      } else {
        await teams.createMembership({ teamId: 'home-hisab-family', roles: [role], userId: user.$id });
      }
      return res.json({ ok: true, userId: user.$id, email: user.email, name, role, reused: !!found.users?.length });
    }
    if (action === 'reset') {
      if ((!userId && !email) || password.length < 8) return res.json({ ok: false, message: 'सदस्य का ईमेल/ID और कम से कम 8 अक्षर का नया पासवर्ड जरूरी है।' }, 400);
      let targetId = userId;
      if (!targetId) {
        const found = await users.list({ search: email });
        const target = (found.users || []).find(u => String(u.email || '').toLowerCase() === email);
        if (!target) return res.json({ ok: false, message: 'इस ईमेल का Appwrite login account नहीं मिला।' }, 404);
        targetId = target.$id;
      }
      await users.updatePassword({ userId: targetId, password });
      return res.json({ ok: true, userId: targetId, message: 'पासवर्ड बदल दिया गया।' });
    }
    return res.json({ ok: false, message: 'Unknown action' }, 400);
  } catch (e) {
    error(e?.stack || e?.message || String(e));
    return res.json({ ok: false, message: String(e?.message || 'Request failed').slice(0, 300) }, 400);
  }
};