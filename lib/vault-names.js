'use strict';
// Pure helpers for the Vault API (Figma page 28): folder and file names, and
// which documents HelloMaal AI reads first. Deterministic-tested in
// test/vault-api.test.js.

const MY_DOCUMENTS = 'My Documents';
const FOLDER_MAX = 40;
const FILE_MAX = 120;

// Control characters, path separators and characters that break a
// Content-Disposition header or a filename on common systems.
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u001f\u007f<>:"/\\|?*]/g;

function squash(s) {
  return String(s == null ? '' : s).replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim();
}

/** A folder name, or { error } when it can't be used. */
function cleanFolderName(raw) {
  const name = squash(raw);
  if (!name) return { error: 'Give your folder a name.' };
  if (name.length > FOLDER_MAX) return { error: `Keep folder names to ${FOLDER_MAX} characters.` };
  if (name.toLowerCase() === MY_DOCUMENTS.toLowerCase()) return { error: 'You already have a folder with that name.' };
  return { name };
}

function extensionOf(filename) {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(filename || ''));
  return m ? `.${m[1]}` : '';
}

/**
 * A new file name. The member edits the name only: the original extension is
 * always kept (typed or not), so a PDF stays a PDF when it downloads.
 */
function cleanFileName(raw, original) {
  const ext = extensionOf(original);
  let base = squash(raw);
  if (ext && base.toLowerCase().endsWith(ext.toLowerCase())) base = base.slice(0, -ext.length).trim();
  base = base.replace(/^\.+/, '').trim();
  if (!base) return { error: 'Give your file a name.' };
  if (base.length + ext.length > FILE_MAX) return { error: `Keep file names to ${FILE_MAX} characters.` };
  return { name: base + ext };
}

/**
 * Readable documents for HelloMaal AI, most relevant first: a document the
 * question names (e.g. Ask HelloMaal AI on a file) moves to the front so it
 * fits in the prompt's document budget even when it is an older upload.
 * Otherwise the order (newest first) is kept.
 */
function prioritiseDocs(docs, message) {
  if (!Array.isArray(docs) || docs.length < 2) return Array.isArray(docs) ? docs : [];
  const q = String(message || '').toLowerCase();
  if (!q) return docs;
  const named = [];
  const rest = [];
  for (const d of docs) {
    const name = String((d && d.filename) || '').toLowerCase();
    const base = name.replace(/\.[a-z0-9]{1,8}$/, '');
    (base.length >= 3 && q.includes(base) ? named : rest).push(d);
  }
  return named.length ? [...named, ...rest] : docs;
}

// Same list as shared/vault.mjs UPLOAD_EXTENSIONS (test/vault-api.test.js keeps them in step).
const UPLOAD_EXTENSIONS = ['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt'];

function isAllowedUpload(filename) {
  return UPLOAD_EXTENSIONS.includes(extensionOf(filename).slice(1).toLowerCase());
}

/** Parses a folder id from a request: null (My Documents), a positive id, or undefined when invalid. */
function parseFolderId(raw) {
  if (raw === null || raw === '' || raw === 'mine' || raw === 'null') return null;
  const s = String(raw);
  return /^[1-9]\d{0,17}$/.test(s) ? s : undefined;
}

/**
 * A Content-Disposition value that keeps accents and other scripts: a plain
 * ASCII name for old clients, and the real name in filename* (RFC 6266).
 */
function dispositionFor(type, filename) {
  const name = (squash(filename) || 'document').toWellFormed();
  const ascii = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w .()-]/g, '_');
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

module.exports = { dispositionFor, UPLOAD_EXTENSIONS, isAllowedUpload, MY_DOCUMENTS, cleanFolderName, cleanFileName, extensionOf, prioritiseDocs, parseFolderId };
