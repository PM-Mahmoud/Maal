'use strict';
// HEL-343: the advisor's "Based on" chips show clean page titles, and only the
// library pages that match the question closely enough.

const test = require('node:test');
const assert = require('node:assert/strict');

// Stub the database and embeddings before lib/rag.js loads them.
let rows = [];
const stub = (path, exports) => {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
};
stub('../db/pool', { query: async () => ({ rows }) });
stub('../services/embeddings', { hasEmbeddings: () => true, embedText: async () => [0.1, 0.2] });

const { cleanTitle, chipChunks, officialSources, retrieveAndFormat } = require('../lib/rag');

const page = (slug, publisher, title, score) => ({
  source: 'au-library', article_slug: slug, url: `https://www.example.gov.au/${slug}`, publisher, article_title: title, content: `about ${slug}`, score,
});
const SUPER = page('super', 'ATO', 'Payments from super | Australian Taxation Office', 0.55);
const PENSION = page('pension', 'Services Australia', 'How much Age Pension you can get - Age Pension - Services Australia', 0.41);

test('a trailing site name that repeats the publisher is cut from the title', () => {
  assert.equal(cleanTitle('ATO', 'Payments from super | Australian Taxation Office'), 'Payments from super');
  assert.equal(cleanTitle('Services Australia', 'How much Age Pension you can get - Age Pension - Services Australia'), 'How much Age Pension you can get');
  assert.equal(cleanTitle('Services Australia', 'Income test - Services Australia'), 'Income test');
  assert.equal(cleanTitle('Moneysmart', 'Budgeting - Moneysmart.gov.au'), 'Budgeting');
});

test('a title is left alone when the ending is not the publisher', () => {
  assert.equal(cleanTitle('ATO', 'CGT discount'), 'CGT discount');
  assert.equal(cleanTitle('ATO', 'Super - what you can claim'), 'Super - what you can claim');
  assert.equal(cleanTitle('ATO', 'Super - what you can claim | Australian Taxation Office'), 'Super - what you can claim');
  assert.equal(cleanTitle('ATO', 'Work-related expenses | Australian Taxation Office'), 'Work-related expenses');
  assert.equal(cleanTitle('Services Australia', 'Services Australia'), 'Services Australia');
  assert.equal(cleanTitle('ATO', null), '');
});

test('chips use the clean title', () => {
  assert.deepEqual(officialSources([SUPER, PENSION]).map((s) => s.label), [
    'ATO: Payments from super', 'Services Australia: How much Age Pension you can get',
  ]);
});

test('a chunk needs a high enough score, close to the best one, to become a chip', () => {
  const at = (score) => ({ score });
  const kept = (...scores) => chipChunks(scores.map(at)).map((c) => c.score);
  assert.deepEqual(kept(0.45, 0.44), [0.45], 'floor');
  assert.deepEqual(kept(0.7, 0.6, 0.5), [0.7, 0.6], 'margin below the best chunk');
  assert.deepEqual(kept(0.4, 0.36), [], 'nothing relevant, no chips');
  assert.deepEqual(chipChunks([{}, at(null)]), [], 'no score, no chip');
  assert.deepEqual(chipChunks([]), []);
  assert.deepEqual(chipChunks(undefined), []);
});

test('an off-topic page loses its chip but stays in the prompt context', async () => {
  rows = [SUPER, PENSION];
  const out = await retrieveAndFormat('I was made redundant. How much tax will I pay?', { minScore: 0.35 });
  assert.deepEqual(out.sources.map((s) => s.label), ['ATO: Payments from super']);
  assert.equal(out.chunks.length, 2);
  assert.match(out.section, /about pension/);
});

test('an official page too weak for a chip still counts as found, so no extra live search runs', async () => {
  rows = [PENSION];
  const weak = await retrieveAndFormat('What changed?', { minScore: 0.35 });
  assert.deepEqual(weak.sources, []);
  assert.equal(weak.hasOfficialPage, true);
  rows = [];
  assert.equal((await retrieveAndFormat('What changed?')).hasOfficialPage, false);
});
