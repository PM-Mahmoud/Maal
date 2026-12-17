'use strict';
// HEL-311: app-side encryption of Vault objects (services/vault-crypto.js),
// the upload/download wiring in db/vault.js and scripts/encrypt-vault-objects.js.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const crypto = require('crypto');

const KEY_A = 'a'.repeat(40);
const KEY_B = 'b'.repeat(40);
const saved = { ...process.env };
function env(vars) {
  for (const k of ['VAULT_ENCRYPTION_KEY', 'VAULT_ENCRYPTION_KEY_PREVIOUS', 'VAULT_REQUIRE_ENCRYPTED', 'NODE_ENV']) delete process.env[k];
  Object.assign(process.env, vars);
}
test.after(() => { process.env = saved; });

const vc = require('../services/vault-crypto');
const STORAGE_KEY = 'vault/42/uuid-statement.pdf';
const plain = Buffer.from('%PDF-1.7 member statement BSB 062-000 acct 12345678');

test('round trip: ciphertext hides the content and decrypts back', () => {
  env({ VAULT_ENCRYPTION_KEY: KEY_A });
  const sealed = vc.encrypt(plain, STORAGE_KEY);
  assert.ok(vc.isEncrypted(sealed));
  assert.equal(sealed.length, plain.length + vc.HEADER_LEN);
  assert.ok(!sealed.includes(Buffer.from('12345678')), 'no plaintext in the stored bytes');
  assert.deepEqual(vc.decrypt(sealed, STORAGE_KEY), plain);
});

test('same file twice gives different ciphertext (random IV)', () => {
  env({ VAULT_ENCRYPTION_KEY: KEY_A });
  assert.notDeepEqual(vc.encrypt(plain, STORAGE_KEY), vc.encrypt(plain, STORAGE_KEY));
});

test('an object copied to another member\'s key does not decrypt', () => {
  env({ VAULT_ENCRYPTION_KEY: KEY_A });
  const sealed = vc.encrypt(plain, STORAGE_KEY);
  assert.throws(() => vc.decrypt(sealed, 'vault/7/uuid-statement.pdf'));
});

test('tampered bytes are rejected', () => {
  env({ VAULT_ENCRYPTION_KEY: KEY_A });
  const sealed = vc.encrypt(plain, STORAGE_KEY);
  sealed[sealed.length - 1] ^= 1;
  assert.throws(() => vc.decrypt(sealed, STORAGE_KEY));
});

test('plain legacy objects pass through unchanged', () => {
  env({ VAULT_ENCRYPTION_KEY: KEY_A });
  assert.equal(vc.isEncrypted(plain), false);
  assert.deepEqual(vc.decrypt(plain, STORAGE_KEY), plain);
});

test('wrong key fails; the previous key still opens files during rotation', () => {
  env({ VAULT_ENCRYPTION_KEY: KEY_A });
  const sealed = vc.encrypt(plain, STORAGE_KEY);
  env({ VAULT_ENCRYPTION_KEY: KEY_B });
  assert.throws(() => vc.decrypt(sealed, STORAGE_KEY), /key this server does not have/);
  assert.equal(vc.needsRotation(sealed), true);
  env({ VAULT_ENCRYPTION_KEY: KEY_B, VAULT_ENCRYPTION_KEY_PREVIOUS: KEY_A });
  assert.deepEqual(vc.decrypt(sealed, STORAGE_KEY), plain);
  assert.equal(vc.needsRotation(vc.encrypt(plain, STORAGE_KEY)), false);
});

test('short or missing keys do not count as configured', () => {
  env({});
  assert.equal(vc.isConfigured(), false);
  assert.throws(() => vc.encrypt(plain, STORAGE_KEY), /VAULT_ENCRYPTION_KEY/);
  env({ VAULT_ENCRYPTION_KEY: 'short' });
  assert.equal(vc.isConfigured(), false);
  env({ VAULT_ENCRYPTION_KEY: KEY_A });
  assert.equal(vc.isConfigured(), true);
});

// db/vault.js wiring, with storage and the pool stubbed in the require cache.
function loadVaultWithStubs() {
  const objects = new Map();
  const storagePath = require.resolve('../services/storage');
  const authPath = require.resolve('../db/auth');
  const vaultPath = require.resolve('../db/vault');
  const rows = [];
  const fakeClient = {
    async query(sql, params) {
      if (/SUM\(size_bytes\)/.test(sql)) return { rows: [{ used: 0 }] };
      if (/^INSERT INTO vault_files/.test(sql.trim())) {
        rows.push({ id: rows.length + 1, user_id: params[0], filename: params[2], mime: params[3], content: params[5], storage_key: params[6] });
        return { rows: [{ id: rows.length }] };
      }
      return { rows: [] };
    },
    release() {},
  };
  const fakePool = {
    connect: async () => fakeClient,
    async query(sql, params) {
      if (/SUM\(size_bytes\)/.test(sql)) return { rows: [{ used: 0 }] };
      if (/SELECT filename, mime, content, storage_key FROM vault_files/.test(sql)) {
        return { rows: rows.filter((r) => String(r.id) === String(params[0]) && r.user_id === params[1]) };
      }
      return { rows: [] };
    },
  };
  require.cache[storagePath] = { id: storagePath, filename: storagePath, loaded: true, exports: {
    isConfigured: () => true,
    keyFor: (u, f) => `vault/${u}/${crypto.randomUUID()}-${f}`,
    putObject: async (k, b) => { objects.set(k, b); return k; },
    getObject: async (k) => objects.get(k),
    deleteObject: async (k) => { objects.delete(k); },
  } };
  require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports: { pool: fakePool } };
  delete require.cache[vaultPath];
  const vault = require('../db/vault');
  const restore = () => { delete require.cache[storagePath]; delete require.cache[authPath]; delete require.cache[vaultPath]; };
  return { vault, objects, restore };
}

test('upload stores only ciphertext in the bucket; download returns the original', async () => {
  env({ VAULT_ENCRYPTION_KEY: KEY_A, NODE_ENV: 'production' });
  const { vault, objects, restore } = loadVaultWithStubs();
  try {
    const id = await vault.addFile(42, { filename: 'statement.pdf', mime: 'application/pdf', size: plain.length, content: plain });
    const [stored] = [...objects.values()];
    assert.ok(vc.isEncrypted(stored));
    assert.ok(!stored.includes(Buffer.from('12345678')));
    const f = await vault.getFile(id, 42);
    assert.deepEqual(f.content, plain);
    assert.equal(await vault.getFile(id, 7), null, 'another member gets nothing');
  } finally { restore(); }
});

test('production without a key refuses the upload and writes nothing', async () => {
  env({ NODE_ENV: 'production' });
  const { vault, objects, restore } = loadVaultWithStubs();
  try {
    await assert.rejects(vault.addFile(42, { filename: 'a.pdf', size: plain.length, content: plain }), { code: 'VAULT_ENCRYPTION_KEY_MISSING' });
    assert.equal(objects.size, 0);
  } finally { restore(); }
});

test('encrypt-vault-objects: dry run changes nothing; apply seals plain and old-key objects', async () => {
  const { run } = require('../scripts/encrypt-vault-objects');
  const objects = new Map();
  const store = { getObject: async (k) => objects.get(k), putObject: async (k, b) => { objects.set(k, b); } };
  env({ VAULT_ENCRYPTION_KEY: KEY_A });
  objects.set('vault/1/old', vc.encrypt(plain, 'vault/1/old'));
  objects.set('vault/1/plain', plain);
  env({ VAULT_ENCRYPTION_KEY: KEY_B, VAULT_ENCRYPTION_KEY_PREVIOUS: KEY_A });
  objects.set('vault/1/current', vc.encrypt(plain, 'vault/1/current'));
  const list = [...objects.keys()].map((key) => ({ key, mime: 'application/pdf' }));

  const before = new Map(objects);
  const dry = await run({ objects: list, store, apply: false });
  assert.deepEqual(dry, { objects: 3, alreadyCurrent: 1, toEncrypt: 2, encrypted: 0, skippedDeleted: 0, failed: 0 });
  assert.deepEqual(objects, before);

  const done = await run({ objects: list, store, apply: true });
  assert.equal(done.encrypted, 2);
  assert.equal(done.failed, 0);
  for (const { key } of list) {
    assert.equal(vc.needsRotation(objects.get(key)), false);
    assert.deepEqual(vc.decrypt(objects.get(key), key), plain);
  }
});

test('VAULT_REQUIRE_ENCRYPTED refuses plain objects (no swapped-in files)', () => {
  env({ VAULT_ENCRYPTION_KEY: KEY_A, VAULT_REQUIRE_ENCRYPTED: '1' });
  assert.throws(() => vc.decrypt(plain, STORAGE_KEY), /not encrypted/);
  assert.deepEqual(vc.decrypt(vc.encrypt(plain, STORAGE_KEY), STORAGE_KEY), plain);
});

test('encrypt-vault-objects: an object it cannot open is left untouched', async () => {
  const { run } = require('../scripts/encrypt-vault-objects');
  env({ VAULT_ENCRYPTION_KEY: 'c'.repeat(40) });
  const unknown = vc.encrypt(plain, 'vault/1/x');
  const objects = new Map([['vault/1/x', unknown]]);
  env({ VAULT_ENCRYPTION_KEY: KEY_A });
  const store = { getObject: async (k) => objects.get(k), putObject: async (k, b) => { objects.set(k, b); } };
  const done = await run({ objects: [{ key: 'vault/1/x' }], store, apply: true });
  assert.equal(done.failed, 1);
  assert.equal(objects.get('vault/1/x'), unknown, 'same bytes, not rewritten');
});

test('encrypt-vault-objects: a file deleted mid-run is not written back', async () => {
  const { run } = require('../scripts/encrypt-vault-objects');
  env({ VAULT_ENCRYPTION_KEY: KEY_A });
  const objects = new Map([['vault/1/gone', plain]]);
  let puts = 0;
  const store = { getObject: async (k) => objects.get(k), putObject: async () => { puts += 1; } };
  const done = await run({ objects: [{ key: 'vault/1/gone' }], store, apply: true, stillExists: async () => false });
  assert.equal(done.skippedDeleted, 1);
  assert.equal(puts, 0);
});

test('readContent: shared (collaboration) downloads decrypt object-storage files', async () => {
  env({ VAULT_ENCRYPTION_KEY: KEY_A });
  const { vault, objects, restore } = loadVaultWithStubs();
  try {
    objects.set('vault/9/k', vc.encrypt(plain, 'vault/9/k'));
    assert.deepEqual(await vault.readContent({ storage_key: 'vault/9/k', content: null }), plain);
    assert.deepEqual(await vault.readContent({ storage_key: null, content: plain }), plain);
  } finally { restore(); }
});
