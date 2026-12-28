import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhone, isValidPin, hashPin, verifyPin, resolveUniqueMembership } from '../src/policy.js';

test('phone normalization accepts common Indian phone formatting', () => {
  assert.equal(normalizePhone('+91 98765-43210'), '9876543210');
  assert.equal(normalizePhone('9876543210'), '9876543210');
  assert.equal(normalizePhone('123'), '123');
});

test('PIN validation and salted hash verification', () => {
  assert.equal(isValidPin('1234'), true);
  assert.equal(isValidPin('12a4'), false);
  const stored = hashPin('1234');
  assert.notEqual(stored, hashPin('1234'));
  assert.equal(verifyPin('1234', stored), true);
  assert.equal(verifyPin('4321', stored), false);
  assert.equal(verifyPin('123', stored), false);
  assert.equal(verifyPin('1234', 'invalid'), false);
});

test('login membership must be a unique active exact family and phone match', () => {
  const rows = [
    { $id: 'm-a', family_id: 'fa', phone: '9876543210', active: true },
    { $id: 'm-b', family_id: 'fb', phone: '9876543210', active: true },
  ];
  assert.equal(resolveUniqueMembership(rows, 'fa', '9876543210').$id, 'm-a');
  assert.equal(resolveUniqueMembership(rows, 'fb', '9876543210').$id, 'm-b');
  assert.equal(resolveUniqueMembership(rows, 'fc', '9876543210'), null);
  assert.equal(resolveUniqueMembership([{ ...rows[0], active: false }], 'fa', '9876543210'), null);
  assert.equal(resolveUniqueMembership([rows[0], { ...rows[0], $id: 'm-duplicate' }], 'fa', '9876543210'), null);
});
