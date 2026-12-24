'use strict';
// The deep report's fact-check gets the web evidence as source data and only
// the question as the member's words (HEL-375). No network, no database.

const assert = require('node:assert/strict');
const test = require('node:test');
const advisor = require('../services/advisor');
const gateway = require('../services/gateway');
const grounding = require('../services/grounding');
const marketdata = require('../services/marketdata');
const financialdatasets = require('../services/financialdatasets');
const researchDb = require('../db/research');
const { runDeepResearch } = require('../services/research');

test('web evidence reaches the checker as grounding, not as the question', async (t) => {
  t.mock.method(advisor, 'hasAdvisor', () => true);
  t.mock.method(advisor, 'complete', async () => 'Draft report.');
  t.mock.method(grounding, 'hasGrounding', () => true);
  t.mock.method(grounding, 'deepSearch', async () => [{ title: 'Forum post', url: 'https://example.com/a', snippet: 'I earn $400,000 and rent.' }]);
  t.mock.method(grounding, 'searchNews', async () => []);
  t.mock.method(marketdata, 'hasMarketData', () => false);
  t.mock.method(financialdatasets, 'hasFinancialDatasets', () => false);
  for (const name of ['setJobPhase', 'completeReport', 'completeJob', 'failJob']) t.mock.method(researchDb, name, async () => {});
  t.mock.method(researchDb, 'createReport', async () => 7);
  const check = t.mock.method(gateway, 'verifyAndRevise', async ({ draft }) => ({ text: draft + ' Checked.' }));

  await runDeepResearch({ jobId: 1, userId: 2, profile: {}, maal: null, question: 'how is my super tracking' });

  assert.equal(researchDb.failJob.mock.callCount(), 0);
  const [system, user] = check.mock.calls[0].arguments[0].messages;
  assert.equal(system.role, 'system');
  assert.match(system.content, /I earn \$400,000 and rent/);
  assert.deepEqual(user, { role: 'user', content: 'how is my super tracking' });
  assert.equal(researchDb.completeReport.mock.calls[0].arguments[2], 'Draft report. Checked.');
});
