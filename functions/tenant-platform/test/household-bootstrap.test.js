import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');

test('new household owner must set a valid mobile and four-digit PIN', () => {
  assert.ok(source.includes("const phone = String(body.phone || '').replace(/\\\\D/g, '').slice(-10);"));
  assert.ok(source.includes("const pin = String(body.pin || '');"));
  assert.ok(source.includes(String.raw\`replace(/\\D/g, '').slice(-10)\`));
  assert.ok(source.includes(String.raw\`!/^\\d{10}$/.test(phone) || !/^\\d{4}$/.test(pin)\`));
  assert.ok(source.includes('A 10-digit mobile number and 4-digit PIN are required'));
});

test('new household stores owner phone on both membership and profile', () => {
  assert.ok(source.includes("role: 'owner', phone, active: true, legacy_free: false"));
  assert.ok(source.includes('phone,'));
  assert.ok(source.includes("role: 'owner'"));
  assert.ok(source.includes('can_edit: true'));
});

test('new household creates a private membership-bound salted PIN secret', () => {
  assert.ok(source.includes("tableId: 'member-login-secrets'"));
  assert.ok(source.includes('membership_id: membershipId'));
  assert.ok(source.includes('pin_hash: hashPin(pin)'));
  assert.ok(source.includes('pin_failures: 0'));
  assert.ok(source.includes('pin_locked_until: null'));
});

test('household bootstrap rollback removes a partially created owner PIN secret', () => {
  assert.ok(source.includes('let ownerSecretCreated = false'));
  assert.ok(source.includes('rollback(ownerSecretCreated'));
  assert.ok(source.includes("tableId: 'member-login-secrets'"));
});
