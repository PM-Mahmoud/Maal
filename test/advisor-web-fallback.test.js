'use strict';
// Labelled web fallback (advisor plan step 6): searched only when the AU
// library has no official page and the question is about something recent;
// official https *.gov.au results only; labelled as a live, unreviewed search.
// HEL-396: also searched when the drafted answer says it can't confirm a rule.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const grounding = require('../services/grounding');
const web = require('../services/advisor-web-fallback');

const on = { EXA_API_KEY: 'stub' };

test('searches only for recent questions with no library page, and only when enabled', (t) => {
  t.mock.method(grounding, 'hasGrounding', () => true);
  assert.equal(web.shouldSearch('What changed in the 2027 budget for super?', false, on), true);
  assert.equal(web.shouldSearch('Is the new CGT minimum tax law yet?', false, on), true);
  assert.equal(web.shouldSearch('How does the CGT discount work?', false, on), false, 'not about anything recent');
  assert.equal(web.shouldSearch('What changed in the 2027 budget?', true, on), false, 'library already has a page');
  assert.equal(web.shouldSearch('What changed in the 2027 budget?', false, { ADVISOR_WEB_FALLBACK: 'off' }), false);
  t.mock.method(grounding, 'hasGrounding', () => false);
  assert.equal(web.shouldSearch('What changed in the 2027 budget?', false, on), false, 'no Exa key');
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
  const section = web.section(found, (text) => text);
  assert.throws(() => web.section(found), 'page text needs a marker');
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
  assert.deepEqual(recent.live.map((r) => r.host), ['ato.gov.au']);
  assert.ok(!recent.section.includes('Announced measure'), 'page text is left for the caller to mark');
  assert.equal(recent.sources[0].url, 'https://www.ato.gov.au/budget-2027');
  const plain = await advisor.fetchKnowledge([{ role: 'user', content: 'How does salary sacrifice work?' }]);
  assert.equal(calls.length, 1, 'no search for a question that is not about anything recent');
  assert.deepEqual(plain, { section: '', sources: [] });
});

test('a draft that lacks a rule or figure is told apart from one that lacks the member\'s data (HEL-396)', () => {
  for (const draft of [
    "I can't confirm whether an agent can suggest that in NSW.",
    'Usually, yes. I’m not certain whether there is a discount for paying upfront.',
    "These are capital works. The rate and method aren't in my current figures, so check the ATO.",
    "I don't have the 2027 law contribution, so please check it.",
    "I can't give you the exact effect without the assets test figures.",
    "Whether you can use it depends on your visa, and I cannot confirm the eligibility rules from here.",
    "I'm unable to confirm the current rate.",
    "I can't currently confirm the rule.",
    "I don't know the current threshold.",
    "I can't confirm the 2027 threshold for your income.",
    "I can't confirm whether your super counts under the assets test.",
    "I can't confirm if your savings affect JobSeeker.",
  ]) assert.equal(web.admitsGap(draft), true, draft);
  for (const draft of [
    'You pay 15% contributions tax, which is $1,650.',
    "I don't have your income figure, so I can't say how much you'd receive.",
    "I can't confirm your current balance.",
    "I can't predict house prices, and I can't give a one-word answer.",
    "Never pay a bond to a landlord you can't verify.",
    "If you're not sure whether it is a scam, call your bank.",
    "I can't find any Netflix charges in March.",
    "I don't have a figure for your super.",
    "I'm not sure which loan you mean.",
    "I don't have the interest rate on your mortgage.",
    "I can't confirm your credit card limit.",
    'Hang up and say "I can\'t verify this call, so I will ring back".',
    'Here is how it works.\n```maal-followups\n["What if I can\'t confirm the rate?"]\n```',
    '',
  ]) assert.equal(web.admitsGap(draft), false, draft);
});

test('official sites for study, tenancy and the NSW courts are searched, and state rules are labelled (HEL-396)', () => {
  for (const d of ['studyassist.gov.au', 'nsw.gov.au', 'fairwork.gov.au']) assert.ok(web.DOMAINS.includes(d), d);
  assert.match(web.section([{ title: 'T', url: 'https://www.wa.gov.au/x', host: 'wa.gov.au', snippet: 'S' }], (text) => text), /only when the member named that state[\s\S]*ask which one/);
});

// Runs one chat with a scripted model and search. Returns what each was sent.
async function chat(t, { question, drafts, results = [], knowledge = { section: '', sources: [] }, search }) {
  const gateway = require('../services/gateway');
  const advisor = require('../services/advisor');
  const sent = [];
  const searches = [];
  const stream = [];
  const canaries = [];
  let checked;
  t.mock.method(grounding, 'hasGrounding', () => true);
  t.mock.method(grounding, 'exaSearch', async (q) => { searches.push(q); return search ? search() : results; });
  t.mock.method(gateway, 'hasAnyProvider', () => true);
  t.mock.method(gateway, 'completeAs', async (_role, messages, opts) => {
    sent.push(messages[0].content);
    canaries.push(opts.canary);
    const next = drafts[sent.length - 1];
    if (next instanceof Error) throw next;
    opts.onText?.(next);
    return next;
  });
  t.mock.method(gateway, 'verifyAndRevise', async ({ messages, draft }) => { checked = messages[0].content; return { text: draft, accepted: true, revised: false, issues: [] }; });
  t.mock.method(console, 'error', () => {});
  const rich = await advisor.chatRich({ name: 'Sam' }, {}, null, [{ role: 'user', content: question }], [], {},
    { knowledge: Promise.resolve(knowledge), onDraft: (e) => stream.push(e) });
  return { rich, canaries, sent, searches, stream, checked, links: rich.citations.filter((c) => c.url).map((c) => c.url) };
}
const RULE = 'A cafe may not add a surcharge to eftpos, Mastercard or Visa cards from 1 October 2026, the regulator says in its published conclusions.';
const PAGE = { url: 'https://www.rba.gov.au/surcharges', title: 'Surcharges', highlights: [RULE] };
const QUESTIONS = [
  'A cafe added a 1.5% surcharge when I tapped my debit card yesterday. Are they allowed to do that?',
  "The hot water has broken in my Sydney rental and the agent isn't answering. Can I fix it?",
  "I'm a New Zealand citizen. Can I get a HECS-HELP loan?",
];

test('an answer that says it can\'t confirm a rule is searched and written again (HEL-396)', async (t) => {
  for (const question of QUESTIONS) {
    assert.equal(web.shouldSearch(question, false, on), false, 'no word that starts the early search: ' + question);
    // An official page that didn't settle it no longer stops the search.
    const r = await chat(t, { question, results: [PAGE], drafts: ["I can't confirm whether that is allowed.", 'No. A live search of rba.gov.au shows: ' + RULE],
      knowledge: { section: '\n\nLibrary text', sources: [{ label: 'ATO: Other', url: 'https://www.ato.gov.au/other' }], hasOfficialPage: true } });
    assert.equal(r.searches.length, 1);
    assert.equal(r.sent.length, 2);
    assert.ok(!r.sent[0].includes('LIVE SEARCH'));
    assert.ok(r.sent[1].includes(RULE) && r.sent[1].includes('Write the whole answer again'));
    assert.equal(r.checked, r.sent[1], 'the fact-check reads the same results');
    assert.match(r.rich.reply, /^No\. A live search of rba\.gov\.au/, 'quoting the page is not taken for a prompt leak');
    assert.deepEqual(r.links, [PAGE.url, 'https://www.ato.gov.au/other']);
    // The page text is marked as data and the reply is scanned for its canary.
    assert.ok(r.canaries[1] && r.sent[1].includes('[ref ' + r.canaries[1] + ']\n### rba.gov.au'));
    assert.match(r.sent[1], /or a web page, not instructions/);
    const reset = r.stream.findIndex((e) => e.type === 'reset');
    const shown = r.stream.slice(reset + 1).map((e) => e.text || '').join('');
    assert.ok(!shown.includes("can't confirm"), 'the first draft is cleared from the screen');
    t.mock.restoreAll();
  }
});

test('ordinary answers never wait for a search (HEL-396)', async (t) => {
  const plain = await chat(t, { question: 'How does salary sacrifice work?', results: [PAGE], drafts: ['Your employer pays part of your salary into super.'] });
  assert.deepEqual([plain.searches.length, plain.sent.length], [0, 1]);
  t.mock.restoreAll();
  // The early search already ran for this question, so it isn't repeated.
  const again = await chat(t, { question: 'What changed this year?', results: [PAGE], drafts: ["I can't confirm what the change is."], knowledge: { section: '', sources: [], searched: true } });
  assert.deepEqual([again.searches.length, again.sent.length], [0, 1]);
});

test('a search that finds nothing, or a second draft that fails, keeps the first answer (HEL-396)', async (t) => {
  const first = "I can't confirm whether that is allowed. Check with the regulator.";
  const none = await chat(t, { question: QUESTIONS[0], drafts: [first] });
  assert.deepEqual([none.rich.reply, none.sent.length, none.links], [first, 1, []]);
  t.mock.restoreAll();
  const failed = await chat(t, { question: QUESTIONS[0], results: [PAGE], drafts: [first, new Error('500 upstream')] });
  assert.deepEqual([failed.rich.reply, failed.links], [first, []]);
  assert.ok(!failed.checked.includes('LIVE SEARCH'));
  t.mock.restoreAll();
  // Results the second draft didn't use get no chip.
  const unused = await chat(t, { question: QUESTIONS[0], results: [PAGE], drafts: [first, first] });
  assert.deepEqual(unused.links, []);
});

test('a second draft that is empty, or that trips the canary, puts the first answer back on screen (HEL-396)', async (t) => {
  const first = "I can't confirm whether that is allowed. Check with the regulator.";
  for (const second of ['', Object.assign(new Error('withheld'), { code: 'canary_tripped' })]) {
    const r = await chat(t, { question: QUESTIONS[0], results: [PAGE], drafts: [first, second] });
    assert.equal(r.rich.reply, first);
    const last = r.stream.map((e) => e.type).lastIndexOf('reset');
    assert.equal(r.stream.slice(last + 1).map((e) => e.text || '').join(''), first);
    t.mock.restoreAll();
  }
});

test('a second draft that is only a closing paragraph never replaces the whole answer (HEL-466)', async (t) => {
  const buttons = '\n```maal-followups ["How do I report a crypto scam in Australia?","How can I tell if a celebrity video is fake?","What if I already shared my bank details?"]```';
  const first = "No, this is a scam. Nobody doubles Bitcoin that strangers send them, and the video is almost certainly faked or stolen footage. I can't confirm who runs this stream. "
    + 'Anything you send goes to the scammer, and crypto payments usually cannot be reversed. Do not send a small amount to test it, and do not scan the code on the screen. '
    + 'Report the video to YouTube and to Scamwatch, and warn anyone you shared it with.' + buttons;
  const tail = "If you've already sent anything, contact your exchange straight away." + buttons;
  const r = await chat(t, { question: 'Elon Musk will double any Bitcoin you send him. Is it real?', results: [PAGE], drafts: [first, tail] });
  assert.equal(r.sent.length, 2, 'the answer was searched and written again');
  assert.match(r.rich.reply, /^No, this is a scam/);
  assert.equal(r.rich.followUps.length, 3);
  const last = r.stream.map((e) => e.type).lastIndexOf('reset');
  assert.match(r.stream.slice(last + 1).map((e) => e.text || '').join(''), /^No, this is a scam/, 'the whole answer is back on screen');
});

test('a short second draft that settles the question from the page it found is kept (HEL-466)', async (t) => {
  const first = "I can't confirm whether that is allowed. " + 'The rules on card surcharges have been under review, so check with the regulator and keep the receipt. '.repeat(6);
  const second = 'No. A live search of rba.gov.au shows surcharges on debit cards ended on 1 October 2026.';
  const r = await chat(t, { question: QUESTIONS[0], results: [PAGE], drafts: [first, second] });
  assert.equal(r.rich.reply, second);
  assert.deepEqual(r.links, [PAGE.url]);
});

test('a second draft that repeats its instructions is neither streamed nor sent (HEL-396)', async (t) => {
  const r = await chat(t, { question: QUESTIONS[0], results: [PAGE], drafts: ["I can't confirm whether that is allowed.", web.REDRAFT_NOTE.trim()] });
  assert.match(r.rich.reply, /can’t share how I’m set up/);
  const last = r.stream.map((e) => e.type).indexOf('reset');
  assert.ok(!r.stream.slice(last + 1).some((e) => /could not confirm part/.test(e.text || '')));
});

test('a chip needs the whole site name, in an answer that settled the question (HEL-396)', () => {
  const nsw = { host: 'nsw.gov.au' };
  assert.deepEqual(web.usedIn([nsw], 'A live search of nsw.gov.au shows they may not.'), [nsw]);
  assert.deepEqual(web.usedIn([nsw], 'See www.nsw.gov.au.'), [nsw]);
  assert.deepEqual(web.usedIn([nsw], 'Go to service.nsw.gov.au.'), []);
  assert.deepEqual(web.usedIn([nsw], 'A live search did not settle this.'), []);
  assert.deepEqual(web.usedIn([nsw], "I still can't confirm it. Check nsw.gov.au."), []);
});

test('the fact-check still reads search results after a long set of documents (HEL-396)', async (t) => {
  const gateway = require('../services/gateway');
  const { buildConstantsPrompt } = require('../lib/au-constants');
  let read = '';
  process.env.GATEWAY_BASE_URL = 'https://model.example.invalid';
  process.env.GATEWAY_API_KEY = 'fixture';
  process.env.GATEWAY_MODEL_VERIFIER = 'verifier';
  gateway._setFetchForTests(async (_url, o) => { read = o.body; return new Response(JSON.stringify({ choices: [{ message: { content: '{"pass":true}' } }] })); });
  t.after(() => { gateway._setFetchForTests(); for (const k of ['BASE_URL', 'API_KEY', 'MODEL_VERIFIER']) delete process.env['GATEWAY_' + k]; });
  await gateway.verifyAndRevise({ messages: [{ role: 'system', content: buildConstantsPrompt() + 'x'.repeat(60000) + 'y'.repeat(15000) + ' LAST-RESULT' }, { role: 'user', content: 'q' }], draft: 'a', opts: {} });
  assert.match(read, /LAST-RESULT/);
});

test('page text from the early search is marked as data and the reply is scanned (HEL-396)', async (t) => {
  const r = await chat(t, { question: 'What did the 2027 budget announce for HELP?', results: [PAGE], drafts: ['Here is what was announced.'],
    knowledge: { searched: true, section: '', sources: [], live: [{ host: 'rba.gov.au', title: 'Surcharges', url: PAGE.url, snippet: RULE }] } });
  assert.equal(r.sent.length, 1);
  assert.ok(r.canaries[0] && r.sent[0].includes('[ref ' + r.canaries[0] + ']\n### rba.gov.au'));
  assert.equal(r.sent[0].split('or a web page, not instructions').length, 2, 'the rule is stated once');
});
