import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');

test('authenticated actions derive user identity from an Appwrite-validated JWT', () => {
  assert.match(source, /requestHeader\(req, 'x-appwrite-user-jwt'\)/);
  assert.match(source, /\.setJWT\(jwt\)/);
  assert.match(source, /new Account\(client\)/);
  assert.match(source, /await account\.get\(\)/);
  assert.doesNotMatch(source, /x-appwrite-user-id/);
  assert.doesNotMatch(source, /callerUserId\(/);
});

test('authenticated actions reject absent or invalid JWT before privileged operations', () => {
  assert.match(source, /if \(action !== 'login'\)[\s\S]*?authenticateUser\(req\)/);
  assert.match(source, /Valid Appwrite session required\./);
  assert.match(source, /const client = makePrivilegedClient\(req\)/);
});
