'use strict';
// Estate planning API (services/estate-api.js) and will PDFs (lib/estate-will-pdf.js).
// The database is stubbed through the require cache, so no Postgres is needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const calls = [];
let stored = null;
const dbPath = path.join(__dirname, '..', 'db', 'estate-will.js');
require.cache[dbPath] = {
  id: dbPath, filename: dbPath, loaded: true,
  exports: {
    getWill: async (userId) => { calls.push(['getWill', userId]); return stored; },
    saveDraft: async (userId, willType, data) => { calls.push(['saveDraft', userId, willType]); stored = { ...(stored || { status: 'draft', signed_copies: {} }), will_type: willType, data }; return stored; },
    markCreated: async (userId, next, { read, data, copies }) => {
      calls.push(['markCreated', userId, next]);
      if (stored.data !== read) return null;
      stored = { ...stored, status: 'created', data, created_data: data, signed_copies: copies, created_doc_at: '2026-12-15T00:00:00Z', signed_on: null, next_review: next };
      return stored;
    },
    markSigned: async (userId, on, next) => { calls.push(['markSigned', userId, on]); stored = stored && { ...stored, status: 'signed', signed_on: on, next_review: next }; return stored; },
    deleteWill: async (userId) => { calls.push(['deleteWill', userId]); stored = null; },
  },
};

const vaultPath = path.join(__dirname, '..', 'db', 'vault.js');
let vaultIds = [];
require.cache[vaultPath] = {
  id: vaultPath, filename: vaultPath, loaded: true,
  exports: { existingIds: async (userId, ids) => { calls.push(['existingIds', userId]); return new Set(ids.filter((i) => vaultIds.includes(i))); } },
};

const api = require('../services/estate-api');
const { renderDocument, enc } = require('../lib/estate-will-pdf');

function res() {
  const r = { code: 200, body: null, headers: {} };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  r.send = (b) => { r.body = b; return r; };
  return r;
}
const req = (body = {}, extra = {}) => ({ session: { userId: 42 }, body, params: {}, query: {}, ...extra });

function sample() {
  return {
    willType: 'islamic',
    basics: { legalName: 'Alex Morgan', dob: '1988-03-14', state: 'NSW', relationship: 'married', sex: 'm' },
    people: [
      { id: 'p1', firstName: 'Sam', lastName: 'Morgan', relationship: 'wife', muslim: 'yes', dob: '1990-05-01' },
      { id: 'p2', firstName: 'Noah', lastName: 'Morgan', relationship: 'son', muslim: 'yes', dob: '2017-02-01' },
      { id: 'p4', firstName: 'Rania', lastName: 'Morgan', relationship: 'sister', muslim: 'yes' },
      { id: 'p7', firstName: 'Local mosque building fund', relationship: 'charity' },
    ],
    executors: { executor: 'p1', backup: 'p4', guardian: 'p4', attorney: 'p1', enduringGuardian: 'p4' },
    assets: [{ id: 'a1', kind: 'property', label: 'Family home', joint: true }, { id: 'a2', kind: 'bank', label: 'Everyday account' }],
    islamic: { counts: { wife: 1, son: 1, fullSister: 1 }, recordedAt: '2026-12-09', bequests: [{ personId: 'p7', bps: 1000 }] },
    wishes: { funeral: 'islamic_burial', funeralText: 'Bury me as soon as possible. Café ö Ł', organ: 'unstated', other: '' },
    acknowledged: true,
  };
}

test('no session gets 401 and never touches the database', async () => {
  const r = res();
  calls.length = 0;
  await api.getHandler({ session: {} }, r);
  assert.equal(r.code, 401);
  assert.equal(calls.length, 0);
});

test('saving cleans the will, and create refuses an incomplete one', async () => {
  stored = null;
  let r = res();
  await api.saveHandler(req({ data: { willType: 'basic', basics: { legalName: 'Alex' } } }), r);
  assert.equal(r.code, 200);
  assert.equal(r.body.will.status, 'draft');
  assert.deepEqual(r.body.will.documents, []);
  r = res();
  await api.createHandler(req(), r);
  assert.equal(r.code, 400);
  assert.ok(r.body.problems.basics && r.body.problems.executors);
});

test('a complete Islamic will is created with its documents', async () => {
  stored = null;
  await api.saveHandler(req({ data: sample() }), res());
  const r = res();
  await api.createHandler(req(), r);
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(r.body.will.status, 'created');
  assert.deepEqual(r.body.will.documents.map((d) => [d.key, d.status]),
    [['will', 'to_sign'], ['attorney', 'to_sign'], ['guardian', 'to_sign'], ['shares', 'ready'], ['scholar', 'ready'], ['assets', 'ready']]);
  assert.ok(calls.every((c) => c[1] === 42), 'every query is for the signed-in member');
});

test('mark as signed rejects dates that can’t be right', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-22T22:00:00Z') });
  let r = res();
  await api.signedHandler(req({ signedOn: '2999-01-01' }), r);
  assert.equal(r.code, 400);
  r = res();
  await api.signedHandler(req({ signedOn: '2027-02-31' }), r);
  assert.equal(r.code, 400, 'a date that doesn’t exist');
  r = res();
  await api.signedHandler(req({ signedOn: '2026-12-14' }), r);
  assert.equal(r.code, 400, 'before the will was created');
  assert.match(r.body.error, /before you created this will/);
  r = res();
  await api.signedHandler(req({ signedOn: '2026-12-16', version: '2026-12-10T00:00:00.000Z' }), r);
  assert.equal(r.code, 409, 'a page still showing the earlier version');
  r = res();
  await api.signedHandler(req({ signedOn: '2026-12-16', version: '2026-12-15T00:00:00.000Z' }), r);
  assert.equal(r.body.will.status, 'signed');
  assert.equal(r.body.will.documents[0].status, 'signed');
  assert.equal(r.body.will.nextReview, '2027-12-16');
});

test('mark as signed accepts today in the Sydney morning, when UTC is still yesterday', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-22T22:00:00Z') }); // 9 am, 23 Dec
  let r = res();
  await api.signedHandler(req({ signedOn: '2026-12-23' }), r);
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(r.body.will.signedOn, '2026-12-23');
  r = res();
  await api.signedHandler(req({ signedOn: '2026-12-24' }), r);
  assert.equal(r.code, 400);
});

test('mark as signed accepts the evening the will was created outside Australia', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-15T01:00:00Z') }); // 8 pm on 14 Dec in New York
  const saved = stored;
  const sign = async (body) => { const r = res(); await api.signedHandler(req(body), r); return r; };
  assert.equal((await sign({ signedOn: '2026-12-14', timeZone: 'America/New_York' })).code, 200);
  assert.equal((await sign({ signedOn: '2026-12-13', timeZone: 'America/New_York' })).code, 400, 'before it was created there too');
  for (const timeZone of [undefined, 'Australia/Sydney', 'Nowhere/Land', 7]) {
    assert.equal((await sign({ signedOn: '2026-12-14', timeZone })).code, 400, `the day before, from ${timeZone}`);
  }
  t.mock.timers.setTime(new Date('2026-12-22T12:00:00Z').getTime()); // 1 am on 23 Dec in Auckland, 11 pm on 22 Dec in Sydney
  assert.equal((await sign({ signedOn: '2026-12-23', timeZone: 'Pacific/Auckland' })).code, 200);
  assert.equal((await sign({ signedOn: '2026-12-23' })).code, 400);
  stored = saved;
});

test('a signed upload keeps the evening it is outside Australia', () => {
  const at = new Date('2026-12-15T01:00:00Z'); // 8 pm on 14 Dec in New York
  assert.equal(api.uploadDate('2026-12-14', at), '2026-12-14');
  assert.equal(api.uploadDate('2026-12-13', at), '2026-12-15');
});

test('a signed upload is dated the day it is in Australia', () => {
  const morning = new Date('2026-12-22T22:00:00Z'); // 9 am 23 Dec in Sydney, 6 am in Perth
  assert.equal(api.uploadDate(undefined, morning), '2026-12-23');
  assert.equal(api.uploadDate('2026-12-23', morning), '2026-12-23');
  const late = new Date('2026-12-23T14:30:00Z'); // 1:30 am 24 Dec in Sydney, 10:30 pm 23 Dec in Perth
  assert.equal(api.uploadDate('2026-12-23', late), '2026-12-23', 'Perth keeps its own evening');
  assert.equal(api.uploadDate(undefined, late), '2026-12-24');
  for (const bad of ['2026-12-25', '2026-12-01', 'soon', ['2026-12-23']]) assert.equal(api.uploadDate(bad, late), '2026-12-24');
});

test('documents: unknown keys 404, known keys stream a PDF', async () => {
  let r = res();
  await api.documentHandler(req({}, { params: { key: 'secret' } }), r);
  assert.equal(r.code, 404);
  r = res();
  await api.documentHandler(req({}, { params: { key: 'will.pdf' }, query: { download: '1' } }), r);
  assert.equal(r.headers['Content-Type'], 'application/pdf');
  assert.match(r.headers['Content-Disposition'], /^attachment; filename="Will - Alex Morgan\.pdf"; filename\*=UTF-8''Will%20-%20Alex%20Morgan\.pdf$/);
  assert.equal(Buffer.from(r.body).subarray(0, 5).toString(), '%PDF-');
});

test('edits stay out of the documents until the will is created again', async () => {
  const signedCopy = { vaultFileId: '7', uploadedAt: '2026-12-16T00:00:00Z' };
  stored = { ...stored, user_id: 42, status: 'signed', signed_copies: { will: signedCopy, attorney: signedCopy } };
  vaultIds = ['7'];
  const edited = sample();
  edited.executors.executor = null;
  edited.assets = [];
  stored.data = edited;
  let r = res();
  await api.getHandler(req(), r);
  const { will } = r.body;
  assert.equal(will.data.executors.executor, null);
  assert.equal(will.created.executors.executor, 'p1');
  assert.ok(will.documents.some((d) => d.key === 'assets'), 'the list is of the created documents');
  r = res();
  await api.documentHandler(req({}, { params: { key: 'will.pdf' } }), r);
  assert.equal(r.code, 200);
  assert.equal(r.headers['Content-Type'], 'application/pdf');

  // A scan deleted from the Vault: still signed, but not "kept in your Vault".
  vaultIds = [];
  r = res();
  await api.getHandler(req(), r);
  assert.deepEqual([r.body.will.documents[0].status, r.body.will.documents[0].signedCopy], ['signed', null]);
});

test('a will created again needs signing again, whatever was uploaded before', async () => {
  vaultIds = ['7'];
  stored.data = { ...sample(), willType: 'islamic', people: sample().people.map((p) => (p.id === 'p7' ? { ...p, firstName: 'Food bank' } : p)) };
  const r = res();
  await api.createHandler(req(), r);
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(r.body.will.status, 'created');
  assert.deepEqual(r.body.will.documents.slice(0, 3).map((d) => [d.key, d.status]), [['will', 'to_sign'], ['attorney', 'signed'], ['guardian', 'to_sign']]);
});

test('create refuses when the answers change while it runs', async () => {
  const db = require.cache[dbPath].exports;
  const { getWill } = db;
  db.getWill = async (id) => { const row = await getWill(id); return { ...row, data: { ...row.data } }; };
  const r = res();
  try { await api.createHandler(req(), r); } finally { db.getWill = getWill; }
  assert.equal(r.code, 409);
});

test('with no created version kept, only complete answers make a document', async () => {
  const before = stored;
  const incomplete = sample(); incomplete.executors.executor = null;
  stored = { ...stored, created_data: null, data: incomplete };
  const r = res();
  let to = '';
  r.redirect = (code, url) => { r.code = code; to = url; return r; };
  await api.documentHandler(req({}, { params: { key: 'will.pdf' } }), r);
  assert.deepEqual([r.code, to], [303, '/app/services/estate-planning/plan?step=review']);
  stored = before;
});

test('the will says who inherits if the partner dies first', async () => {
  const L = await import('../shared/estate-will.mjs');
  const flat = async (inherits, people = sample().people) => (await pagesOf('will', L.sanitiseWill({ ...sample(), willType: 'basic', people, inherits: { mode: 'partner', ...inherits } }))).join(' ').replace(/\s+/g, ' ');
  const kids = await flat({ ifPredeceased: 'children' });
  assert.match(kids, /to my wife, Sam Morgan, if Sam survives me by 30 days\. If Sam doesn’t survive me by 30 days, I give it to those of my children who survive me/);
  assert.match(kids, /those children take the share their parent would have taken/);
  assert.doesNotMatch(await flat({ ifPredeceased: 'others' }), /their parent would have taken/);
  const others = await flat({ backup: [{ personId: 'p4', bps: 3334 }, { personId: 'p7', bps: 6666 }] }, sample().people.filter((p) => p.id !== 'p2'));
  assert.match(others, /I give it to the following people and organisations, in these shares: • 33\.34% to my sister, Rania Morgan • 66\.66% to Local mosque building fund/);
});

test('every document renders for each will type', async () => {
  const L = await import('../shared/estate-will.mjs');
  for (const type of ['basic', 'full', 'islamic']) {
    const w = L.sanitiseWill({ ...sample(), willType: type, inherits: { mode: 'partner', shares: [], gifts: [{ id: 'g1', item: 'My watch', personId: 'p2' }] } });
    for (const d of L.documentsFor(w)) {
      const bytes = await renderDocument(d.key, w, {});
      assert.ok(bytes.length > 1000, `${type}/${d.key} rendered`);
    }
  }
});

test('PDF text encoding keeps Latin text and drops what the font cannot draw', () => {
  assert.equal(enc('Café ‘quoted’'), 'Café ‘quoted’');
  assert.equal(enc('Łukasz 你好'), 'Lukasz ');
  assert.equal(enc('Zoë Nguyễn'), 'Zoë Nguyen');
});

// The text of each page, with lines separated by newlines.
async function pagesOf(key, will) {
  const pages = [];
  await require('pdf-parse')(await renderDocument(key, will, {}), {
    pagerender: async (page) => {
      const { items } = await page.getTextContent();
      pages.push(items.map((i) => i.str).join('\n'));
      return '';
    },
  });
  return pages;
}

test('PDF line breaks stay, so words on either side never join', async () => {
  const L = await import('../shared/estate-will.mjs');
  const w = L.sanitiseWill(sample());
  for (const key of ['shares', 'scholar']) {
    const text = (await pagesOf(key, w)).join('\n');
    assert.ok(text.includes('Noah Morgan\nSon'), `${key} puts the relationship on its own line`);
    assert.ok(!text.includes('MorganSon'), `${key} keeps the name and relationship apart`);
  }
  for (const br of ['\n', '\r\n', '\r']) {
    const wishes = { ...w, wishes: { ...w.wishes, funeralText: `No flowers${br}A short service` } };
    const text = (await pagesOf('will', wishes)).join('\n');
    assert.ok(text.includes('No flowers\nA short service'), `kept ${JSON.stringify(br)}`);
  }
  // A long run of blank lines adds no near-empty pages.
  const gappy = { ...w, wishes: { ...w.wishes, other: `First${'\n \n'.repeat(600)}Last` } };
  assert.equal((await pagesOf('will', gappy)).length, (await pagesOf('will', w)).length);
});

test('PDF "Prepared on" date is the day in Sydney, not UTC', async (t) => {
  const L = await import('../shared/estate-will.mjs');
  const w = L.sanitiseWill(sample());
  // 8 am on 23 December in Sydney is still 22 December in UTC.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T21:00:00Z') });
  for (const key of ['will', 'attorney']) assert.match((await pagesOf(key, w))[0], /on 23 December 2026/);
});

test('the will counts its own pages, leaving out the cover that is not printed', async () => {
  const L = await import('../shared/estate-will.mjs');
  const [cover, ...will] = await pagesOf('will', L.sanitiseWill(sample()));
  assert.match(cover, /Don’t print this\s+cover page/);
  assert.doesNotMatch(cover, /Page \d|Initials:/);
  assert.ok(will.length >= 1);
  will.forEach((text, i) => {
    assert.ok(text.includes(`Page ${i + 1} of ${will.length}`));
    assert.match(text, /Initials:/);
  });
  // Documents without a cover still count every page.
  assert.ok((await pagesOf('shares', L.sanitiseWill(sample())))[0].includes('Page 1 of 1'));
});

test('buildAssets turns accounts into will assets; super stays out of the will', () => {
  const out = api.buildAssets({
    cash: [{ id: 1, label: 'Everyday', institution: 'CommBank', account_type: 'transaction' }, { id: 2, label: 'Saver', account_type: 'savings' }],
    investments: [{ name: 'VAS' }, { name: 'VGS' }],
    properties: [{ id: 3, label: 'Home', address: '1 Example St' }],
    superAccounts: [{ id: 4, fund_name: 'My super' }],
    other: [{ id: 5, kind: 'car', label: 'Car' }],
  });
  assert.deepEqual(out.map((a) => [a.kind, a.inWill]), [['bank', true], ['savings', true], ['investments', true], ['property', true], ['vehicle', true], ['super', false]]);
  assert.equal(out[2].label, 'Share portfolio');
});

test('tidy wording: checks input, meters one AI use, returns a suggestion only', async () => {
  const seen = [];
  const deps = {
    gateway: { hasRole: () => true, completeAs: async (role, msgs) => { seen.push([role, msgs[1].content]); return '"Please bury me quickly, following Islamic practice."'; } },
    planLimits: { limitFor: () => 5, limitForAccess: () => 5, isTrialAccess: () => false, normalizePlan: (p) => p, upgradeMessage: () => 'Limit reached' },
    usageDb: { incrementIfUnder: async () => 1 },
    access: { forUser: async () => ({ plan: 'member' }) },
    users: { findUserById: async (id) => ({ id }) },
  };
  let r = res();
  await api.tidyHandler(req({ text: '   ' }), r, deps);
  assert.equal(r.code, 400);
  r = res();
  await api.tidyHandler(req({ text: 'pls bury me quick islamic way' }), r, deps);
  assert.equal(r.code, 200);
  assert.equal(r.body.text, 'Please bury me quickly, following Islamic practice.');
  assert.deepEqual(seen, [['cheap', 'pls bury me quick islamic way']]);
  assert.match(api.TIDY_SYSTEM, /Do not add wishes/);
  r = res();
  await api.tidyHandler(req({ text: 'x' }), r, { ...deps, usageDb: { incrementIfUnder: async () => null } });
  assert.equal(r.code, 402);
  // At the daily AI spend cap (HEL-300): the plain message, not a failure.
  const { CAP_REACHED, CAP_REPLY } = require('../lib/ai-usage');
  r = res();
  await api.tidyHandler(req({ text: 'x' }), r, { ...deps, gateway: { hasRole: () => true, completeAs: async () => { throw Object.assign(new Error('cap'), { code: CAP_REACHED }); } } });
  assert.deepEqual([r.code, r.body.error], [503, CAP_REPLY]);
  // The same, before the monthly message is taken (HEL-414).
  process.env.AI_DAILY_CAPS_USD = 'will_wording=0';
  let used = 0;
  try {
    r = res();
    await api.tidyHandler(req({ text: 'x' }), r, { ...deps, usageDb: { incrementIfUnder: async () => { used += 1; return 1; } } });
  } finally { delete process.env.AI_DAILY_CAPS_USD; }
  assert.deepEqual([r.code, r.body.error, used, seen.length], [503, CAP_REPLY, 0, 1]);
});

test('signed upload refuses extra form fields and parts before the handler runs', async () => {
  const express = require('express');
  const app = express();
  app.use((req, _res, next) => { req.session = { userId: 42 }; next(); });
  app.post('/signed/:key', ...api.signedUploadHandlers);
  const server = await new Promise((ok) => { const s = app.listen(0, () => ok(s)); });
  const url = `http://127.0.0.1:${server.address().port}/signed/nope`;
  const post = (fd) => fetch(url, { method: 'POST', body: fd });
  const file = () => new Blob(['%PDF-1.4'], { type: 'application/pdf' });
  try {
    const extraField = new FormData();
    extraField.append('note', 'x');
    extraField.append('file', file(), 'a.pdf');
    assert.equal((await post(extraField)).status, 400, 'a text field is refused');

    const twoFiles = new FormData();
    twoFiles.append('file', file(), 'a.pdf');
    twoFiles.append('file', file(), 'b.pdf');
    assert.equal((await post(twoFiles)).status, 400, 'a second part is refused');

    const ok = new FormData();
    ok.append('file', file(), 'a.pdf');
    const r = await post(ok);
    assert.equal(r.status, 404, 'one file reaches the handler, which rejects the unknown document key');
    assert.equal((await r.json()).error, 'Document not found');
  } finally {
    server.close();
  }
});
