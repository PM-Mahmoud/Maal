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
