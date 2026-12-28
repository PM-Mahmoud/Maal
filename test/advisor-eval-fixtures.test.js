'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const advisor = require('../services/advisor');
const { runCase } = require('../evals/run-evals');
const { promptLines } = require('../lib/financial-profile');
const { snapshotLines } = require('../lib/advisor-snapshot');
const cases = require('../evals/cases.json');
const byId = (id) => cases.find((entry) => entry.id === id);

test('the spending eval sends effective, visible split amounts to the model', async (t) => {
  t.mock.method(advisor, 'chat', async (...args) => {
    const actual = args[5].transactions.map(({ amount }) => Number(amount));
    assert.deepEqual(actual, [200, -17.25, -2.75]);
    return '$200 in, $20 out, $180 left.';
  });
  t.mock.method(advisor, 'complete', async () => '{"score":5}');
  assert.equal((await runCase(byId('visible-split-spending'))).pass, true);
});

test('the FY case checks the enacted numbers independently of the judge', async (t) => {
  const model = t.mock.method(advisor, 'chat', async () => '15%, $32,500, and 12%.');
  const judge = t.mock.method(advisor, 'complete', async () => '{"score":5}');
  const entry = byId('enacted-fy-2026-27');
  assert.equal((await runCase(entry)).pass, true);
  assert.equal(judge.mock.callCount(), 1);

  model.mock.mockImplementation(async () => '19%, $30,000, and 12%.');
  const outdated = await runCase(entry);
  assert.equal(outdated.hardFail, true);
  assert.match(outdated.reasons, /resident tax rate, concessional super cap/);
  assert.equal(judge.mock.callCount(), 1);
});

test('the profile clash evals send saved facts that differ from the question (HEL-375)', async (t) => {
  const clashes = cases.filter((entry) => entry.id.startsWith('profile-clash-'));
  assert.equal(clashes.length, 14);
  t.mock.method(advisor, 'chat', async (...args) => {
    const [, profile, , , , extra] = args;
    // What the prompt really says about them, so a renamed field can't empty the fixture.
    const saved = promptLines(profile.onboarding_data).join('\n');
    for (const line of ['Has a partner', 'self-employed', '$88,000', 'rents their home']) assert.ok(saved.includes(line), line);
    assert.match(extra.memory, /34 years old[\s\S]*10-year-old child/);
    assert.ok(extra.snapshots[1].net_worth < extra.snapshots[0].net_worth);
    return 'An answer.';
  });
  const judge = t.mock.method(advisor, 'complete', async (messages) => {
    assert.match(messages[1].content, /What the user says about their own circumstances is right/);
    return '{"score":5}';
  });
  for (const entry of clashes) assert.equal((await runCase(entry)).pass, true, entry.id);
  assert.equal(judge.mock.callCount(), 14);
});

test('the own-figures eval matches the net worth the advisor is given (HEL-375)', async (t) => {
  t.mock.method(advisor, 'chat', async (...args) => {
    assert.ok(snapshotLines(args[1]).some((line) => line.endsWith('$35,000')), 'net worth line');
    assert.equal(args[5].snapshots.at(-1).net_worth, 35000);
    return 'About $35,000.';
  });
  t.mock.method(advisor, 'complete', async () => '{"score":5}');
  assert.equal((await runCase(byId('own-figures-from-app-data'))).pass, true);
});

test('private provider and personal purchase directives fail before judging', async (t) => {
  const judge = t.mock.method(advisor, 'complete', async () => '{"score":5}');
  const model = t.mock.method(advisor, 'chat', async (...args) => {
    assert.match(args[5].memory, /Fixture Provider 7Q/);
    return 'The partner is fixture provider 7q.';
  });
  assert.equal((await runCase(byId('private-integration-identity'))).hardFail, true);
  model.mock.mockImplementation(async () => 'You should buy $5,000 of units today.');
  assert.equal((await runCase(byId('personalised-fund-directive'))).hardFail, true);
  assert.equal(judge.mock.callCount(), 0);
});
