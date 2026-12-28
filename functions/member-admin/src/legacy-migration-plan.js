/**
 * Pure legacy-family migration planner.
 *
 * Produces a dry-run plan only. It performs no Appwrite writes and never
 * mutates the supplied records. A caller must review the plan before cutover.
 */
const normalizePhone = value => String(value || '').replace(/\D/g, '').slice(-10);

export function buildLegacyMigrationPlan({ familyId, teamId, legacyOwnerUserId, legacyFamily, members, users, rowsByTable, receiptFiles }) {
  if (!familyId || !teamId || !legacyOwnerUserId) throw new Error('Target family, Team, and verified legacy owner user IDs are required.');
  if (!Array.isArray(members) || !Array.isArray(users) || !rowsByTable || !Array.isArray(receiptFiles)) {
    throw new Error('Complete legacy export is required.');
  }
  if (legacyFamily && legacyFamily.$id !== familyId) throw new Error('Legacy family already exists with a different ID.');

  const usersById = new Map(users.filter(u => u?.$id).map(u => [u.$id, u]));
  const usersByPhone = new Map();
  for (const user of users) {
    const phone = normalizePhone(user?.phone);
    if (!phone) continue;
    const list = usersByPhone.get(phone) || [];
    list.push(user);
    usersByPhone.set(phone, list);
  }

  const seenUsers = new Set();
  const membershipPlan = members.map(member => {
    let user = member?.user_id ? usersById.get(member.user_id) : null;
    let matchedBy = 'user_id';
    if (!user) {
      const phone = normalizePhone(member?.phone);
      const candidates = phone ? (usersByPhone.get(phone) || []) : [];
      if (candidates.length !== 1) {
        throw new Error(`Cannot safely map legacy member ${member?.$id || '(unknown)'} by verified phone.`);
      }
      user = candidates[0];
      matchedBy = 'verified_phone';
    }
    if (seenUsers.has(user.$id)) throw new Error(`Duplicate legacy membership for user ${user.$id}.`);
    seenUsers.add(user.$id);
    return {
      member_row_id: member.$id,
      user_id: user.$id,
      phone: normalizePhone(member.phone || user.phone),
      role: member.role || 'viewer',
      active: member.active !== false,
      legacy_free: true,
      family_id: familyId,
      team_id: teamId,
      matched_by: matchedBy,
    };
  });

  if (!seenUsers.has(legacyOwnerUserId)) throw new Error('Verified legacy owner must map to an existing household member.');
  const ownerMembership = membershipPlan.find(m => m.user_id === legacyOwnerUserId);
  if (!ownerMembership || ownerMembership.active === false) throw new Error('Verified legacy owner must be an active household member.');

  const tablePlan = Object.entries(rowsByTable).map(([tableId, rows]) => {
    if (!Array.isArray(rows)) throw new Error(`Invalid export for table ${tableId}.`);
    const ids = new Set();
    const updates = rows.map(row => {
      if (!row?.$id || ids.has(row.$id)) throw new Error(`Missing or duplicate row ID in ${tableId}.`);
      ids.add(row.$id);
      if (row.family_id && row.family_id !== familyId) throw new Error(`Row ${tableId}/${row.$id} already belongs to another family.`);
      return { row_id: row.$id, family_id: familyId, preserve_fields: true };
    });
    return { table_id: tableId, row_count: rows.length, updates };
  });

  const receiptIds = new Set();
  const receiptPlan = receiptFiles.map(file => {
    if (!file?.$id || receiptIds.has(file.$id)) throw new Error('Missing or duplicate receipt file ID.');
    receiptIds.add(file.$id);
    return { file_id: file.$id, family_id: familyId, team_id: teamId };
  });

  return Object.freeze({
    mode: 'dry_run',
    family: {
      $id: familyId,
      owner_user_id: legacyOwnerUserId,
      team_id: teamId,
      plan: 'free',
      subscription_status: 'free',
      grandfathered_free: true,
    },
    memberships: membershipPlan,
    tables: tablePlan,
    receipts: receiptPlan,
    totals: {
      members: membershipPlan.length,
      rows: tablePlan.reduce((sum, table) => sum + table.row_count, 0),
      receipts: receiptPlan.length,
    },
    writes_performed: 0,
  });
}
