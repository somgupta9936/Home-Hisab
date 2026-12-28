import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPin } from '../src/policy.js';
import { commitPinAttempt } from '../src/pin-attempt-store.js';

test('PIN attempt retries a transaction conflict using freshly-read counters', async () => {
  let current = { $id: 'secret-1', pin_hash: hashPin('1234'), pin_failures: 2, pin_locked_until: null };
  let reads = 0;
  let commits = 0;
  const tables = {
    async getRow() { reads += 1; return { ...current }; },
    async createTransaction() { return { $id: 'tx-' + (commits + 1) }; },
    async updateRow({ data }) {
      // First staged write conflicts at commit; it must not mutate current.
      this.staged = data;
    },
    async updateTransaction({ commit }) {
      if (!commit) return {};
      commits += 1;
      if (commits === 1) {
        // Simulate another request winning the commit with a newer counter.
        current = { ...current, pin_failures: 3 };
        const conflict = new Error('Transaction conflict: row changed');
        conflict.code = 409;
        throw conflict;
      }
      current = { ...current, ...this.staged };
      return {};
    },
  };

  const result = await commitPinAttempt({
    tables, databaseId: 'db', secretId: 'secret-1', pin: '0000',
    now: () => Date.parse('2026-12-28T12:00:00.000Z'),
  });
  assert.equal(result.status, 401);
  assert.equal(current.pin_failures, 4);
  assert.equal(reads, 2);
  assert.equal(commits, 2);
});

test('PIN attempt returns lockout after the fifth sequential failure', async () => {
  let current = { $id: 'secret-1', pin_hash: hashPin('1234'), pin_failures: 4, pin_locked_until: null };
  const tables = {
    async getRow() { return { ...current }; },
    async createTransaction() { return { $id: 'tx-1' }; },
    async updateRow({ data }) { this.staged = data; },
    async updateTransaction({ commit }) {
      if (commit) current = { ...current, ...this.staged };
      return {};
    },
  };
  const result = await commitPinAttempt({
    tables, databaseId: 'db', secretId: 'secret-1', pin: '0000',
    now: () => Date.parse('2026-12-28T12:00:00.000Z'),
  });
  assert.equal(result.status, 429);
  assert.equal(result.locked, true);
  assert.equal(Date.parse(current.pin_locked_until), Date.parse('2026-12-28T12:00:00.000Z') + 900000);
});
