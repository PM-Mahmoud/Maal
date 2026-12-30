'use strict';
// Static-preview mocks for HelloMaal AI (Stage 3, Figma page 27), in memory.
// The canonical sample member Alex Morgan: net worth $184,320 = cash 43,210 +
// super 79,228 + investments 80,082 − HECS 18,200. Referer flags:
// ?ai=empty (no chats), ?ai=error (answers fail), ?ai=limit (allowance used,
// see /api/v1/usage in preview-static.js), ?ai=nomemory.
const express = require('express');
const { chartAnswer } = require('../preview-ai-charts');

const day = 86400000;
const iso = (daysAgo) => new Date(Date.now() - daysAgo * day).toISOString();
const flag = (req, name) => new RegExp(`[?&]ai=${name}`).test(req.headers.referer || '');

const ANSWER = {
  reply: [
    'Your net worth is **$184,320** as of 8 December, up **$2,140 (1.2%)** since 1 November. Most of the rise came from saving, not market moves.',
    '',
    '- **Cash: $43,210** across 3 accounts, up $1,200 from saving',
    '- **Super: $79,228**, up $720 from contributions',
    '- **Investments: $80,082**, up $220 with market moves',
    '- **HECS-HELP: −$18,200**, unchanged until indexation on 1 June',
    '',
    'Would you like to see how your super is tracking against your retirement goal?',
  ].join('\n'),
  widgets: [{
    type: 'line', source: 'net_worth_trend', title: 'Net worth · 6 months', canSave: true,
    data: {
      format: 'currency',
      points: [171200, 173900, 176400, 178800, 182180, 184320],
      labels: ['2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01', '2026-12-08'],
    },
  }],
  followUps: ['Break down my cash accounts', 'How does HECS indexation work?', 'Show my spending this month'],
  citations: [{ label: 'Accounts' }, { label: 'Super' }, { label: 'Investments' }],
};

// A general question answered with a server-worked figure card (the real
// calculator, so the preview shows what members see). Ask anything with
// "tax" in it to get this answer.
async function taxAnswer() {
  const { runCalculator } = require('../../lib/advisor-calculators');
  const { widget } = await runCalculator('income_tax_estimate', { annualIncome: 90_000 }, {});
  return {
    reply: [
      'On a **$90,000** salary this financial year you would pay about **$19,000** in tax, including the Medicare levy, and take home about **$71,000** (around $5,917 a month).',
      '',
      'Your marginal rate is **32%** including the Medicare levy, so each extra dollar you earn up to $135,000 keeps 68 cents. The figure includes the new $1,000 standard deduction for work-related expenses. If your actual work expenses are higher, you can claim those instead.',
    ].join('\n'),
    widgets: [widget],
    followUps: ['How much would salary sacrificing $5,000 save me?', 'What is my HELP repayment on $90,000?', 'How does the standard deduction work?'],
    citations: [{ label: widget.cite }, { label: 'ATO: Tax rates – Australian residents', url: 'https://www.ato.gov.au/tax-rates-and-codes/tax-rates-australian-residents' }],
  };
}

// HEL-341: ask anything in Arabic script to get a right-to-left answer, with a
// list and $ figures mixed in, so the chat's text direction can be checked.
const ARABIC_ANSWER = {
  reply: [
    'صافي ثروتك هو **$184,320** حتى 8 ديسمبر، بزيادة **$2,140** منذ 1 نوفمبر.',
    '',
    '- **النقد: $43,210** في 3 حسابات',
    '- **التقاعد (super): $79,228**',
    '- **الاستثمارات: $80,082**',
    '',
    'هل تريد أن ترى كيف يسير رصيد التقاعد مقارنة بهدفك؟',
  ].join('\n'),
  followUps: ['Break down my cash accounts'],
  citations: [{ label: 'Accounts' }],
};

let seq = 100;
let threads = null;
let messages = null;
function seed() {
  if (threads) return;
  threads = [
    { id: '1', title: 'Net worth trends and drivers', is_favourite: true, created_at: iso(2), updated_at: iso(2) },
    { id: '2', title: 'Net worth insights', is_favourite: false, created_at: iso(5), updated_at: iso(5) },
    { id: '3', title: 'Super contributions this year', is_favourite: false, created_at: iso(6), updated_at: iso(6) },
    { id: '4', title: 'Spending in November', is_favourite: false, created_at: iso(7), updated_at: iso(7) },
    { id: '5', title: 'Explaining market movements', is_favourite: false, created_at: iso(12), updated_at: iso(12) },
    { id: '6', title: 'Building an emergency fund', is_favourite: false, created_at: iso(18), updated_at: iso(18) },
    { id: '7', title: 'General conversation', is_favourite: false, created_at: iso(25), updated_at: iso(25) },
  ];
  messages = {
    1: [
      { id: '11', role: 'user', content: 'How is my net worth tracking, and what’s driving it?' },
      { id: '12', role: 'assistant', content: ANSWER.reply, widgets: ANSWER.widgets, followUps: ANSWER.followUps, citations: ANSWER.citations, rating: null },
    ],
    2: [
      { id: '21', role: 'user', content: 'Explain how my net worth has changed recently.', context: { label: 'Net worth', value: '$184,320', note: '+$2,140 (1.2%) this month' } },
      { id: '22', role: 'assistant', content: ANSWER.reply.split('\n\n- ')[0] + '\n\n- **Cash: $43,210** across 3 accounts, up $1,200 from saving\n- **Super: $79,228**, up $720 from contributions', citations: ANSWER.citations, rating: 'down' },
    ],
  };
}

const memory = {
  memory: '- Lives in Surry Hills, NSW, with partner Sam.\n- Saving for a home deposit and interested in the First Home Super Saver scheme.\n- Has a HECS-HELP debt and wants to understand indexation.\n- Prefers short answers with clear figures.',
  customInstructions: 'Keep answers short and use dot points. Explain any jargon in plain English.',
};

module.exports = function aiMocks(app) {
  const json = express.json();
  app.get('/api/v1/advisor/threads', (req, res) => { seed(); res.json({ threads: flag(req, 'empty') ? [] : threads }); });
  app.post('/api/v1/advisor/threads', json, (_req, res) => {
    seed();
    const t = { id: String(++seq), title: 'New chat', is_favourite: false, created_at: iso(0), updated_at: iso(0) };
    threads.unshift(t); messages[t.id] = [];
    res.status(201).json({ thread: t });
  });
  app.get('/api/v1/advisor/threads/:id', (req, res) => {
    seed();
    const t = threads.find((x) => x.id === req.params.id);
    if (!t) return res.status(404).json({ error: 'Chat not found' });
    res.json({ thread: t, messages: messages[t.id] || [] });
  });
  app.patch('/api/v1/advisor/threads/:id', json, (req, res) => {
    seed();
    const t = threads.find((x) => x.id === req.params.id);
    if (!t) return res.status(404).json({ error: 'Chat not found' });
    if (typeof req.body.title === 'string') t.title = req.body.title.trim().slice(0, 120);
    if (typeof req.body.is_favourite === 'boolean') t.is_favourite = req.body.is_favourite;
    res.json({ thread: t });
  });
  app.delete('/api/v1/advisor/threads/:id', (req, res) => {
    seed();
    threads = threads.filter((x) => x.id !== req.params.id);
    res.json({ ok: true });
  });
  app.post('/api/v1/advisor/threads/:id/messages', json, (req, res) => {
    seed();
    const t = threads.find((x) => x.id === req.params.id);
    if (!t) return res.status(404).json({ error: 'Chat not found' });
    const rows = (req.body.messages || []).map((m) => ({ id: String(++seq), role: m.role, content: m.content, ...(m.meta || {}) }));
    messages[t.id] = [...(messages[t.id] || []), ...rows];
    const first = rows.find((m) => m.role === 'user');
    if (t.title === 'New chat' && first) t.title = first.context ? `${first.context.label} insights` : first.content.slice(0, 60);
    t.updated_at = iso(0);
    res.status(201).json({ thread: t, messageIds: rows.map((m) => m.id) });
  });
  app.post('/api/v1/advisor/threads/:id/messages/:mid/feedback', json, (req, res) => res.json({ rating: req.body.rating ?? null }));

  // Streams the working steps, the draft word by word while "drafting" runs
  // (HEL-309), then the canned answer. ?draft_ms=N on the page sets the pace.
  app.post('/api/v1/advisor/stream', json, (req, res) => {
    if (flag(req, 'error')) return res.status(500).json({ error: 'Preview failure' });
    res.setHeader('Content-Type', 'text/event-stream');
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const referer = new URL(req.get('Referer') || '/', 'http://localhost');
    const pace = Number(referer.searchParams.get('draft_ms')) || 40;
    const asked = String(req.body && req.body.message || '');
    const answer = /\btax\b/i.test(asked) ? null : /[\u0590-\u08FF]/.test(asked) ? ARABIC_ANSWER : chartAnswer(asked) || ANSWER;
    if (!answer) return taxAnswer().then((a) => stream(a)).catch(() => res.end());
    stream(answer);
    function stream(ANSWER) {
    const words = ANSWER.reply.match(/\S+\s*/g) || [];
    // Ask anything with "should I" in it to see the second-look step (HEL-412).
    const stages = ['retrieving_data', 'checking_constants', ...(/should i/i.test(asked) ? ['consulting'] : []), 'drafting', 'verifying'];
    const detail = { retrieving_data: 'Read 214 transactions, 5 holdings and 2 goals.' };
    let i = 0;
    const tick = () => {
      if (i > 0) send('step', { stage: stages[i - 1], phase: 'end', detail: detail[stages[i - 1]] });
      if (i < stages.length) {
        send('step', { stage: stages[i], phase: 'start' });
        i++;
        if (stages[i - 1] !== 'drafting') { setTimeout(tick, 700); return; }
        let w = 0;
        const word = () => {
          if (w < words.length) { send('draft', { type: 'delta', text: words[w++] }); setTimeout(word, pace); return; }
          tick();
        };
        word();
        return;
      }
      send('final', ANSWER); send('done', {}); res.end();
    };
    tick();
    }
  });

  app.get('/api/v1/advisor/memory', (req, res) => res.json(flag(req, 'nomemory')
    ? { memory: '', customInstructions: '', updatedAt: null }
    : { ...memory, updatedAt: iso(1) }));
  app.put('/api/v1/advisor/memory', json, (req, res) => {
    if (typeof req.body.memory === 'string') memory.memory = req.body.memory;
    if (typeof req.body.customInstructions === 'string') memory.customInstructions = req.body.customInstructions.slice(0, 500);
    res.json({ ok: true });
  });
  app.delete('/api/v1/advisor/memory', (_req, res) => { memory.memory = ''; res.json({ ok: true }); });
};
