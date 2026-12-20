'use strict';
// Labelled web fallback (advisor plan step 6): searched only when the AU
// library has no official page and the question is about something recent;
// official https *.gov.au results only; labelled as a live, unreviewed search.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const grounding = require('../services/grounding');
const web = require('../services/advisor-web-fallback');

const on = { EXA_API_KEY: 'stub' };

test('searches only for recent questions with no library page, and only when enabled', (t) => {
  t.mock.method(grounding, 'hasGrounding', () => true);
  assert.equal(web.shouldSearch('What changed in the 2027 budget for super?', [], on), true);
  assert.equal(web.shouldSearch('Is the new CGT minimum tax law yet?', [], on), true);
  assert.equal(web.shouldSearch('How does the CGT discount work?', [], on), false, 'not about anything recent');
  assert.equal(web.shouldSearch('What changed in the 2027 budget?', [{ label: 'ATO: Budget', url: 'https://www.ato.gov.au/x' }], on), false, 'library already has a page');
  assert.equal(web.shouldSearch('What changed in the 2027 budget?', [], { ADVISOR_WEB_FALLBACK: 'off' }), false);
  t.mock.method(grounding, 'hasGrounding', () => false);
  assert.equal(web.shouldSearch('What changed in the 2027 budget?', [], on), false, 'no Exa key');
});

test('search asks official domains only and drops anything that is not https *.gov.au', async () => {
  let asked;
  const exa = async (q, opts) => {
    asked = { q, opts };
    return [
      { url: 'https://www.ato.gov.au/new-rule', title: 'New rule', highlights: ['From 1 July 2027 the rule applies.'] },
      { url: 'https://example.com/blog', title: 'Blog', highlights: ['Opinion'] },
      { url: 'http://www.ato.gov.au/insecure', title: 'Insecure', highlights: ['x'] },
      { url: 'https://treasury.gov.au/empty', title: 'Empty', highlights: [] },
    ];
  };
  const found = await web.search('What is the new rule?', { exa });
  assert.match(asked.q, /Australia$/);
  assert.ok(asked.opts.includeDomains.every((d) => d.endsWith('gov.au')));
  assert.ok(asked.opts.timeoutMs <= 6000);
  assert.deepEqual(found.map((r) => r.url), ['https://www.ato.gov.au/new-rule']);
  const section = web.section(found);
  assert.match(section, /LIVE SEARCH OF OFFICIAL SITES \(not yet reviewed by HelloMaal\)/);
  assert.match(section, /a proposed or announced change is not law/);
  assert.deepEqual(web.sources(found), [{ label: 'Live search · ato.gov.au: New rule', url: 'https://www.ato.gov.au/new-rule' }]);
});

test('the advisor adds labelled live results to the knowledge only in the fallback case', async (t) => {
  const advisor = require('../services/advisor');
  t.mock.method(grounding, 'hasGrounding', () => true);
  const calls = [];
  t.mock.method(grounding, 'exaSearch', async (q) => { calls.push(q); return [{ url: 'https://www.ato.gov.au/budget-2027', title: 'Budget 2027', highlights: ['Announced measure.'] }]; });
  const recent = await advisor.fetchKnowledge([{ role: 'user', content: 'What did the 2027 budget announce for HELP?' }]);
  assert.equal(calls.length, 1);
  assert.match(recent.section, /LIVE SEARCH OF OFFICIAL SITES/);
  assert.equal(recent.sources[0].url, 'https://www.ato.gov.au/budget-2027');
  const plain = await advisor.fetchKnowledge([{ role: 'user', content: 'How does salary sacrifice work?' }]);
  assert.equal(calls.length, 1, 'no search for a question that is not about anything recent');
  assert.deepEqual(plain, { section: '', sources: [] });
});
