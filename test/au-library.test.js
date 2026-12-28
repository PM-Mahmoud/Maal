'use strict';
// AU library (advisor plan step 3): official-only fetching, page text,
// chunking, hub discovery and the refresh loop, with no network or database.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const L = require('../lib/au-library');
const sources = require('../lib/au-library-sources');
const { refresh, readingList } = require('../services/au-library');
const { buildKnowledgeSection, officialSources } = require('../lib/rag');

test('only https *.gov.au addresses count as official', () => {
  for (const ok of ['https://www.ato.gov.au/x', 'https://moneysmart.gov.au/', 'https://qro.qld.gov.au/duties/']) assert.equal(L.isOfficialUrl(ok), true, ok);
  for (const bad of ['http://www.ato.gov.au/x', 'https://ato.gov.au.evil.com/', 'https://evilgov.au/', 'https://user:pw@ato.gov.au/', 'https://ato.gov.au:8443/', 'javascript:alert(1)', 'not a url']) {
    assert.equal(L.isOfficialUrl(bad), false, bad);
  }
});

test('every reading-list address is official and listed once', () => {
  const all = [...sources.pages, ...sources.hubs].map((p) => p.url);
  assert.ok(all.every(L.isOfficialUrl));
  const pageKeys = sources.pages.map((p) => L.normaliseUrl(p.url));
  assert.equal(new Set(pageKeys).size, pageKeys.length);
  assert.ok(sources.hubs.every((h) => h.prefixes.length && h.depth >= 1 && h.max > 0));
});

test('page text keeps the main content and drops navigation and scripts', () => {
  const html = '<html><head><title>CGT discount | Australian Taxation Office</title><script>var x=1</script></head><body>'
    + '<nav><a href="/">Home</a></nav><main><h1>CGT discount</h1><p>Individuals get a 50% discount&nbsp;on gains held 12&nbsp;months.</p>'
    + '<ul><li>Super funds: 33&#8531;%</li></ul><table><tr><td>Year</td><td>Rate</td></tr></table></main><footer>Copyright</footer></body></html>';
  const text = L.htmlToText(html);
  assert.equal(L.pageTitle(html), 'CGT discount');
  assert.match(text, /^## CGT discount/);
  assert.match(text, /50% discount on gains held 12 months/);
  assert.match(text, /- Super funds: 33⅓%/);
  assert.match(text, /Year \| Rate \|/);
  assert.doesNotMatch(text, /Home|Copyright|var x/);
});

test('chunks stay near the size limit and carry their heading', () => {
  const para = 'Sentence about the rule. '.repeat(30);
  const text = `## First heading\n${para}\n${para}\n## Second heading\n${para}\n${para}`;
  const chunks = L.chunkText(text, { size: 900, overlap: 100 });
  assert.ok(chunks.length >= 3);
  assert.ok(chunks.every((c) => c.length <= 900 + 160));
  assert.ok(chunks.every((c) => c.startsWith('## ')), 'each chunk opens with its heading');
  assert.ok(chunks.some((c) => c.startsWith('## Second heading')));
});

test('hub links stay on the same official host and under the prefix', () => {
  const html = '<a href="/super/a">a</a><a href="/super/b?x=1#y">b</a><a href="/tax/c">c</a>'
    + '<a href="https://evil.com/super/d">d</a><a href="/super/form.pdf">pdf</a><a href="/super">self</a>';
  assert.deepEqual(L.linksUnder(html, 'https://www.ato.gov.au/super', ['/super/']).sort(),
    ['https://www.ato.gov.au/super/a', 'https://www.ato.gov.au/super/b']);
});

test('the migration only adds its own table', () => {
  const { up } = require('../migrations/1767100000000_au_library_pages');
  const sql = [];
  return up({ query: async (q) => { sql.push(q); return { rows: [] }; } }).then(() => {
    const all = sql.join('\n');
    assert.match(all, /CREATE TABLE IF NOT EXISTS au_library_pages/);
    assert.doesNotMatch(all, /ALTER TABLE|DROP |\busers\b|linked_accounts|\btransactions\b|\bsession\b/);
  });
});

function fakeWeb(pages) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const p = pages[url];
    if (!p) return { ok: false, status: 404, url, headers: new Map(), text: async () => '' };
    return {
      ok: (p.status || 200) < 400, status: p.status || 200, url: p.redirect || url,
      headers: { get: () => p.type || 'text/html; charset=utf-8' },
      text: async () => p.html,
    };
  };
  return { fetchImpl, calls };
}

function fakeDb() {
  const pages = new Map();
  let id = 0;
  return {
    pages,
    async ensurePage(item) {
      if (!pages.has(item.url)) pages.set(item.url, { id: ++id, status: 'pending', content_hash: null, ...item });
      return { ...pages.get(item.url) };
    },
    async markChecked(pid) { for (const p of pages.values()) if (p.id === pid) p.checked = (p.checked || 0) + 1; },
    async markProblem(page, status, error) { Object.assign(pages.get(page.url), { status, error }); },
    async replaceChunks(page, { hash, chunks, title }) { Object.assign(pages.get(page.url), { status: 'ok', content_hash: hash, chunks, title }); },
  };
}

const body = (title) => `<main><h1>${title}</h1><p>${'Official guidance text for members. '.repeat(20)}</p></main>`;

test('refresh embeds changed pages once, skips unchanged ones and drops gone ones', async (t) => {
  const page = sources.pages[0].url;
  const gone = sources.pages[1].url;
  const offsite = sources.pages[2].url;
  const original = { pages: sources.pages, hubs: sources.hubs };
  sources.pages = [sources.pages[0], sources.pages[1], sources.pages[2]];
  sources.hubs = [];
  t.after(() => { sources.pages = original.pages; sources.hubs = original.hubs; });
  const web = fakeWeb({
    [page]: { html: body('Tax rates') },
    [offsite]: { html: body('Moved'), redirect: 'https://example.com/elsewhere' },
  });
  const db = fakeDb();
  let embedded = 0;
  const embed = async (texts) => { embedded += texts.length; return texts.map(() => [0.1, 0.2]); };
  const first = await refresh({ fetchImpl: web.fetchImpl, db, embed, delayMs: 0 });
  assert.deepEqual([first.changed, first.gone, first.failed], [1, 1, 1]);
  assert.ok(embedded > 0);
  const stored = db.pages.get(L.normaliseUrl(page));
  assert.equal(stored.title, 'Tax rates');
  assert.ok(stored.chunks.every((c) => c.startsWith('ATO: Tax rates\n')));
  assert.equal(db.pages.get(L.normaliseUrl(gone)).status, 'gone');
  assert.match(db.pages.get(L.normaliseUrl(offsite)).error, /off an official site/);

  const before = embedded;
  const second = await refresh({ fetchImpl: web.fetchImpl, db, embed, delayMs: 0 });
  assert.equal(second.unchanged, 1);
  assert.equal(embedded, before, 'an unchanged page is not embedded again');
});

test('pages that refuse our server are read from the copy, in one batch, keeping the official address', async (t) => {
  const [a, b, c] = sources.pages.slice(0, 3).map((p) => p.url);
  const original = { pages: sources.pages, hubs: sources.hubs };
  sources.pages = sources.pages.slice(0, 3);
  sources.hubs = [];
  t.after(() => { sources.pages = original.pages; sources.hubs = original.hubs; });
  const web = fakeWeb({
    [a]: { status: 403, html: 'denied' },
    [b]: { status: 403, html: 'denied' },
    [c]: { html: body('Direct') },
  });
  const asked = [];
  const readCopies = async (urls) => {
    asked.push(urls);
    // Exa may hand back a slightly different spelling of the address.
    return new Map([[a + '/', { text: 'Copy of the official page. '.repeat(20), title: 'From copy', url: a + '/' }]]);
  };
  const db = fakeDb();
  const embed = async (texts) => texts.map(() => [0.1]);
  const counts = await refresh({ fetchImpl: web.fetchImpl, db, embed, readCopies, delayMs: 0 });
  assert.equal(asked.length, 1, 'one batched request');
  assert.deepEqual(asked[0], [L.normaliseUrl(a), L.normaliseUrl(b)]);
  assert.deepEqual([counts.changed, counts.failed, counts.viaCopy], [2, 1, 1]);
  const stored = db.pages.get(L.normaliseUrl(a));
  assert.equal(stored.title, 'From copy');
  assert.equal(stored.url, L.normaliseUrl(a), 'source link stays the official address');
  assert.match(db.pages.get(L.normaliseUrl(b)).error, /HTTP 403; no copy available/);
});

test('thrown fetch errors are logged as short text, not [object Object]', () => {
  const { errorText } = require('../services/au-library');
  const e = Object.assign(new TypeError('fetch failed'), { code: 'ECONNRESET' });
  assert.equal(errorText(e), 'TypeError ECONNRESET');
  assert.equal(typeof errorText('weird'), 'string');
});

test('hub discovery follows links under the prefix up to the cap', async (t) => {
  const original = { pages: sources.pages, hubs: sources.hubs };
  sources.pages = [];
  sources.hubs = [{ publisher: 'ATO', topic: 'super', url: 'https://www.ato.gov.au/super', prefixes: ['/super/'], depth: 2, max: 3 }];
  t.after(() => { sources.pages = original.pages; sources.hubs = original.hubs; });
  const web = fakeWeb({
    'https://www.ato.gov.au/super': { html: '<a href="/super/a">a</a><a href="/super/b">b</a><a href="/tax/x">x</a>' },
    'https://www.ato.gov.au/super/a': { html: '<a href="/super/a/1">1</a><a href="/super/a/2">2</a>' },
    'https://www.ato.gov.au/super/b': { html: '' },
  });
  const { list } = await readingList({ fetchImpl: web.fetchImpl });
  assert.deepEqual(list.map((p) => p.url), [
    'https://www.ato.gov.au/super', 'https://www.ato.gov.au/super/a', 'https://www.ato.gov.au/super/b', 'https://www.ato.gov.au/super/a/1',
  ]);
});

test('official chunks are labelled with their page and become source chips', () => {
  const chunks = [
    { source: 'au-library', url: 'https://www.ato.gov.au/cgt', publisher: 'ATO', article_title: 'CGT discount', article_slug: 'au-lib/ato.gov.au/cgt', content: 'x' },
    { source: 'au-library', url: 'https://www.ato.gov.au/cgt', publisher: 'ATO', article_title: 'CGT discount', article_slug: 'au-lib/ato.gov.au/cgt', content: 'y' },
    { source: 'original', article_title: 'Franking credits', article_slug: 'au/franking-credits', content: 'z' },
  ];
  const section = buildKnowledgeSection(chunks);
  assert.match(section, /### ATO: CGT discount \(https:\/\/www\.ato\.gov\.au\/cgt\)/);
  assert.match(section, /### Franking credits/);
  assert.deepEqual(officialSources(chunks), [{ label: 'ATO: CGT discount', url: 'https://www.ato.gov.au/cgt' }]);
});

const scheduler = require('../services/au-library-scheduler');

test('a refresh is due when empty, weekly, and on the indexation and new-year dates in Sydney', () => {
  const at = (s) => new Date(s);
  assert.equal(scheduler.isDue(at('2027-02-10T00:00:00Z'), null), true);
  assert.equal(scheduler.isDue(at('2027-02-10T00:00:00Z'), at('2027-02-05T00:00:00Z')), false);
  assert.equal(scheduler.isDue(at('2027-02-12T01:00:00Z'), at('2027-02-05T00:00:00Z')), true);
  // 20 March in Sydney (UTC 19 March 14:00 is 20 March 01:00 AEDT), last check the day before.
  assert.equal(scheduler.isDue(at('2027-03-19T14:00:00Z'), at('2027-03-18T20:00:00Z')), true);
  // Already refreshed on 20 March (Sydney): not again that day.
  assert.equal(scheduler.isDue(at('2027-03-20T05:00:00Z'), at('2027-03-19T14:30:00Z')), false);
  // 1 July in Sydney (AEST, UTC+10).
  assert.equal(scheduler.isDue(at('2027-06-30T15:00:00Z'), at('2027-06-29T00:00:00Z')), true);
});

test('the schedule only starts in production with embeddings, and can be switched off', () => {
  const run = () => {};
  {
    assert.equal(scheduler.start({ env: { NODE_ENV: 'development' }, run, hasEmbeddings: () => true }), false);
    assert.equal(scheduler.start({ env: { NODE_ENV: 'production', AU_LIBRARY_REFRESH: 'off' }, run, hasEmbeddings: () => true }), false);
    assert.equal(scheduler.start({ env: { NODE_ENV: 'production' }, run, hasEmbeddings: () => false }), false);
    assert.equal(scheduler.start({ env: { NODE_ENV: 'production' }, run, hasEmbeddings: () => true }), true);
    scheduler.stop();
  }
});

function fakePool({ last = null, locked = true } = {}) {
  const sql = [];
  const client = { query: async (q) => { sql.push(q); return { rows: [{ locked }] }; }, release() { sql.push('release'); } };
  return { sql, query: async (q) => { sql.push(q); return { rows: [{ last }] }; }, connect: async () => client };
}

test('a scheduled refresh takes the lock, and runs the drift check when a reviewed source page changed', async () => {
  const pool = fakePool();
  const watched = require('../services/constants-audit').TOPICS[0].page;
  let drift = 0;
  const result = await scheduler.tick({
    pool, log: () => {}, drift: async () => { drift++; },
    refresh: async () => ({ changed: 2, unchanged: 0, failed: 0, gone: 0, changedUrls: [watched, 'https://moneysmart.gov.au/budgeting'] }),
  });
  assert.deepEqual(result.changedSources, [watched]);
  assert.equal(drift, 1);
  assert.ok(pool.sql.some((q) => /pg_try_advisory_lock/.test(q)));
  assert.ok(pool.sql.some((q) => /pg_advisory_unlock/.test(q)));
  assert.equal(pool.sql[pool.sql.length - 1], 'release');
});

test('a scheduled refresh stands down when not due or when another instance holds the lock', async () => {
  let ran = 0;
  const refresh = async () => { ran++; return { changedUrls: [] }; };
  assert.deepEqual(await scheduler.tick({ pool: fakePool({ last: new Date() }), refresh }), { skipped: 'not due' });
  assert.deepEqual(await scheduler.tick({ pool: fakePool({ locked: false }), refresh }), { skipped: 'another instance is refreshing' });
  assert.equal(ran, 0);
});

test('exaContents sends only the addresses and keeps only successful pages', async (t) => {
  const { exaContents } = require('../services/grounding');
  const prev = process.env.EXA_API_KEY;
  process.env.EXA_API_KEY = 'test-key';
  t.after(() => { if (prev === undefined) delete process.env.EXA_API_KEY; else process.env.EXA_API_KEY = prev; });
  let sent;
  const fetchImpl = async (url, init) => {
    sent = { url, body: JSON.parse(init.body) };
    return { ok: true, json: async () => ({
      results: [
        { id: 'https://www.ato.gov.au/a', url: 'https://www.ato.gov.au/a', title: 'A', text: 'page a text' },
        { id: 'https://www.ato.gov.au/b', url: 'https://www.ato.gov.au/b', title: 'B', text: 'page b text' },
      ],
      statuses: [{ id: 'https://www.ato.gov.au/a', status: 'success' }, { id: 'https://www.ato.gov.au/b', status: 'error' }],
    }) };
  };
  const out = await exaContents(['https://www.ato.gov.au/a', 'https://www.ato.gov.au/b'], { fetchImpl });
  assert.equal(sent.url, 'https://api.exa.ai/contents');
  assert.deepEqual(Object.keys(sent.body).sort(), ['maxAgeHours', 'text', 'urls']);
  assert.deepEqual([...out.keys()], ['https://www.ato.gov.au/a']);
  delete process.env.EXA_API_KEY;
  assert.equal((await exaContents(['https://www.ato.gov.au/a'], { fetchImpl })).size, 0, 'no key, no call');
});

test('retrieval keeps at most two passages per page, so a second topic still gets a source', () => {
  const { diversify } = require('../lib/rag');
  const row = (slug, i, url) => ({ article_slug: slug, id: `${slug}-${i}`, source: 'au-library', url, publisher: 'X', article_title: slug });
  const caps = 'https://www.ato.gov.au/caps';
  const bonus = 'https://www.servicesaustralia.gov.au/how-work-bonus-works';
  const rows = [row('caps', 1, caps), row('caps', 2, caps), row('caps', 3, caps), row('caps', 4, caps), row('caps', 5, caps), row('bonus', 1, bonus), row('test', 1, 'https://www.servicesaustralia.gov.au/income-test')];
  const picked = diversify(rows, 5, 2);
  assert.deepEqual(picked.map((r) => r.id), ['caps-1', 'caps-2', 'bonus-1', 'test-1']);
  assert.deepEqual(officialSources(picked).map((s) => s.url), [caps, bonus, 'https://www.servicesaustralia.gov.au/income-test']);
  assert.equal(diversify(rows, 2, 2).length, 2, 'never more than topK');
});
