'use strict';
// services/vault-crypto.js
// App-side encryption for Vault files kept in object storage (HEL-311).
//
// R2 (or any S3-compatible store) already encrypts at rest, but with keys the
// storage provider holds: anyone with the bucket token can read every member's
// documents. Encrypting in the app first means the bucket only ever holds
// ciphertext, and a leaked bucket token alone reveals nothing.
//
// Format of an encrypted object (all binary):
//   MAGIC (8 bytes) | key id (4) | IV (12) | GCM tag (16) | ciphertext
// AES-256-GCM, with the object's storage key as additional authenticated data,
// so a ciphertext copied to another member's key fails to decrypt.
//
// Keys:
//   VAULT_ENCRYPTION_KEY           required in production when object storage is on.
//                                  Any secret of 32+ characters (e.g. `openssl rand -base64 32`).
//   VAULT_ENCRYPTION_KEY_PREVIOUS  optional, read-only: lets files written under the old
//                                  key still open while a rotation re-encrypts them.
// Lose the key and the files are unrecoverable: keep it in the password manager
// as well as in the host's env vars.

const crypto = require('crypto');

const MAGIC = Buffer.from('HMVAULT1', 'ascii');
const KEY_ID_LEN = 4;
const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = MAGIC.length + KEY_ID_LEN + IV_LEN + TAG_LEN;
const MIN_SECRET_LEN = 32;
const SALT = 'hellomaal-vault-object-v1';

const _derived = new Map();
function derive(secret) {
  if (!_derived.has(secret)) {
    const key = crypto.scryptSync(secret, SALT, 32);
    const id = crypto.createHash('sha256').update(key).digest().subarray(0, KEY_ID_LEN);
    _derived.set(secret, { key, id });
  }
  return _derived.get(secret);
}

const _warned = new Set();
function secretFrom(name) {
  const s = (process.env[name] || '').trim();
  if (s && s.length < MIN_SECRET_LEN && !_warned.has(name)) {
    _warned.add(name);
    console.error(`[vault-crypto] ${name} is set but shorter than ${MIN_SECRET_LEN} characters: ignored`);
  }
  return s.length >= MIN_SECRET_LEN ? s : '';
}

function isConfigured() {
  return !!secretFrom('VAULT_ENCRYPTION_KEY');
}

// Production must not write plain member documents to object storage.
function isRequired() {
  return process.env.NODE_ENV === 'production';
}

function currentKey() {
  const s = secretFrom('VAULT_ENCRYPTION_KEY');
  if (!s) throw new Error(`VAULT_ENCRYPTION_KEY is not set (or shorter than ${MIN_SECRET_LEN} characters)`);
  return derive(s);
}

function keyForId(id) {
  for (const name of ['VAULT_ENCRYPTION_KEY', 'VAULT_ENCRYPTION_KEY_PREVIOUS']) {
    const s = secretFrom(name);
    if (s && derive(s).id.equals(id)) return derive(s).key;
  }
  return null;
}

function isEncrypted(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length >= HEADER_LEN && buffer.subarray(0, MAGIC.length).equals(MAGIC);
}

// The object's storage key is bound in as AAD, so the bytes only decrypt at
// the key they were written to.
function encrypt(plaintext, storageKey) {
  if (!storageKey) throw new Error('storageKey is required');
  const { key, id } = currentKey();
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(String(storageKey), 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([MAGIC, id, iv, cipher.getAuthTag(), ciphertext]);
}

// Once every object is encrypted (the script reports toEncrypt: 0), set
// VAULT_REQUIRE_ENCRYPTED=1 so plain bytes are refused: otherwise someone with a
// leaked bucket token could swap a member's file for one of their own.
function plainAllowed() {
  return !/^(1|true|yes)$/i.test((process.env.VAULT_REQUIRE_ENCRYPTED || '').trim());
}

// Plain (pre-HEL-311) objects pass through unchanged so older uploads still open.
function decrypt(buffer, storageKey, { allowPlain = plainAllowed() } = {}) {
  if (!isEncrypted(buffer)) {
    if (!allowPlain) throw new Error('Vault object is not encrypted and VAULT_REQUIRE_ENCRYPTED is set');
    return buffer;
  }
  let at = MAGIC.length;
  const id = buffer.subarray(at, at += KEY_ID_LEN);
  const iv = buffer.subarray(at, at += IV_LEN);
  const tag = buffer.subarray(at, at += TAG_LEN);
  const key = keyForId(id);
  if (!key) throw new Error('Vault object was encrypted with a key this server does not have');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(String(storageKey), 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(buffer.subarray(HEADER_LEN)), decipher.final()]);
}

// True when the object was written under an older key and should be re-encrypted.
function needsRotation(buffer) {
  if (!isEncrypted(buffer)) return true;
  const id = buffer.subarray(MAGIC.length, MAGIC.length + KEY_ID_LEN);
  return !currentKey().id.equals(id);
}

module.exports = { isConfigured, isRequired, isEncrypted, encrypt, decrypt, needsRotation, HEADER_LEN };
