'use strict';
// Deterministic tests for lib/password-rules.js — the new-account password
// rules the server enforces on POST /signup and the sign-up page mirrors.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const pr = require('../lib/password-rules');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { failed++; console.error('  FAIL ' + name + '\n       ' + e.message); }
}

console.log('password-rules');

test('a strong password passes every rule', () => {
  assert.strictEqual(pr.passwordStrengthError('Kangaroo#2026'), null);
  assert.deepStrictEqual(pr.checkPassword('Kangaroo#2026'), { upper: true, lower: true, num: true, len: true, bytes: true, special: true });
});

test('the UTF-8 byte limit accepts 72 bytes and rejects 73 within the character limit', () => {
  const boundary = 'Aa1!' + '🐨'.repeat(17);
  assert.strictEqual(pr.passwordStrengthError(boundary), null);
  assert.match(pr.passwordStrengthError(boundary + 'x'), /too long.*[Ee]moji/);
});

test('length is reported first', () => {
  assert.match(pr.passwordStrengthError('Ab1!'), /8 to 64/);
  assert.match(pr.passwordStrengthError(''), /8 to 64/);
});

test('over 64 characters fails', () => {
  const long = 'Aa1!' + 'x'.repeat(61); // 65
  assert.strictEqual(long.length, 65);
  assert.match(pr.passwordStrengthError(long), /8 to 64/);
  assert.strictEqual(pr.passwordStrengthError(long.slice(0, 64)), null);
});

test('each missing class is named', () => {
  assert.match(pr.passwordStrengthError('kangaroo#2026'), /uppercase/);
  assert.match(pr.passwordStrengthError('KANGAROO#2026'), /lowercase/);
  assert.match(pr.passwordStrengthError('Kangaroo#roo'), /number/);
  assert.match(pr.passwordStrengthError('Kangaroo2026'), /special/);
});

test('non-strings are treated as empty, never throw', () => {
  assert.match(pr.passwordStrengthError(undefined), /8 to 64/);
  assert.strictEqual(pr.checkPassword(null).len, false);
});

// Both pages render the shared checklist partial (views/partials/hm-auth-rules.ejs).
const readView = (f) => fs.readFileSync(path.join(__dirname, '..', 'views', f), 'utf8');

test('the shared password checklist mirrors every labelled server rule and hides the byte limit', () => {
  const partial = readView('partials/hm-auth-rules.ejs');
  assert.deepStrictEqual(pr.RULES.filter((r) => !r.label).map((r) => r.id), ['bytes']);
  assert.ok(!/bytes/i.test(partial), 'the byte limit must not show in the checklist');
  for (const r of pr.RULES.filter((x) => x.label)) {
    assert.ok(partial.includes(`'${r.id}'`), `hm-auth-rules.ejs missing rule ${r.id}`);
    assert.ok(partial.includes(`'${r.label}'`), `hm-auth-rules.ejs label differs for ${r.id}`);
  }
});

test('sign-up and reset pages both show the shared checklist', () => {
  for (const f of ['auth-signup.ejs', 'auth-reset-password.ejs']) {
    assert.ok(readView(f).includes("include('partials/hm-auth-rules')"), `${f} must include the password checklist`);
  }
});
