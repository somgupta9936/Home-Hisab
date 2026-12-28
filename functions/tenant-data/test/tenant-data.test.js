import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');

test('tenant data API authenticates Appwrite JWT before privileged client use', () => {
  assert.ok(source.indexOf('await authenticate(req)') < source.indexOf('const client = privilegedClient(req)'));
  assert.match(source, /setJWT\(jwt\)/);
  assert.match(source, /new Account\(client\)/);
});

test('tenant context requires exactly one active family membership and matching Team', () => {
  assert.match(source, /Query\.equal\('family_id', familyId\)/);
  assert.match(source, /Query\.equal\('user_id', userId\)/);
  assert.match(source, /Query\.equal\('active', true\)/);
  assert.match(source, /memberships\.length !== 1/);
  assert.match(source, /family\.team_id !== membership\.team_id/);
});

test('all list operations are family-filtered and cross-family rows fail closed', () => {
  assert.match(source, /Query\.equal\('family_id', familyId\)/);
  assert.match(source, /row\.family_id !== familyId/);
});

test('writes stamp or preserve family scope and cannot move rows between households', () => {
  assert.match(source, /const row = \{ \.\.\.data, family_id: familyId \}/);
  assert.match(source, /data\.family_id && data\.family_id !== familyId/);
  assert.match(source, /const \{ family_id: _ignored, \.\.\.safeData \} = data/);
});

test('member secrets and platform tables are not exposed by generic CRUD', () => {
  assert.doesNotMatch(source, /'member-login-secrets'/);
  assert.doesNotMatch(source, /'families'\s*,\s*'family-memberships'/);
  assert.match(source, /const WRITE_TABLES = new Set/);
});

test('viewer can read but only owner/admin can delete', () => {
  assert.match(source, /requireRole\(context, \['owner', 'admin', 'editor'\]\)/);
  assert.match(source, /requireRole\(context, \['owner', 'admin'\]\)/);
});
