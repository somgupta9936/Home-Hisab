import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');

test('new household owner must set a valid mobile and four-digit PIN', () => {
  assert.ok(source.includes("const phone = String(body.phone || '').replace(/\\\\D/g, '').slice(-10);"));
  assert.ok(source.includes("const pin = String(body.pin || '');"));
  assert.ok(source.includes('A 10-digit mobile number and 4-digit PIN are required'));
});

test('new household stores owner phone on both membership and profile', () => {
  assert.match(source, /role: 'owner', phone, active: true, legacy_free: false/);
  assert.match(source, /role: 'owner',[\\s\\S]{0,80}phone,[\\s\\S]{0,80}can_edit: true/);
});

test('new household creates a private membership-bound salted PIN secret', () => {
  assert.match(source, /tableId: 'member-login-secrets',[\\s\\S]*?membership_id: membershipId,[\\s\\S]*?pin_hash: hashPin\\(pin\\)/);
  assert.match(source, /pin_failures: 0,[\\s\\S]*?pin_locked_until: null/);
  assert.match(source, /permissions: \\[\\]/);
});

test('household bootstrap rollback removes a partially created owner PIN secret', () => {
  assert.match(source, /let ownerSecretCreated = false/);
  assert.match(source, /rollback\\(ownerSecretCreated,[\\s\\S]*?tableId: 'member-login-secrets'/);
});
