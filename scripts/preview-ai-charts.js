'use strict';
// Answers with charts for the HelloMaal AI preview (HEL-412). The charts come
// from the real services/advisor-widgets.js over Alex Morgan's sample figures,
// so the preview shows what a member would see. The words are samples: no model
// writes them here.
const { buildWidgets } = require('../services/advisor-widgets');

const aud = (n) => '$' + Math.round(n).toLocaleString('en-AU');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const running = (daily) => { let sum = 0; return daily.map((v) => (sum += v)); };
// One month of ordinary spending: rent on the 1st, groceries on Saturdays, a big day now and then.
const month = (days, scale, big) => Array.from({ length: days }, (_, i) => Math.round((i === 0 ? 1900 : i % 7 === 5 ? 210 : 34 + ((i * 37) % 60)) * (i ? scale : 1)) + (big[i + 1] || 0));

function sample(now = new Date()) {
  const day = now.getDate();
  const last = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const lastDays = new Date(now.getFullYear(), now.getMonth(), 0).getDate();
  const current = running(month(day, 1.05, { 12: 460, 19: 380 }));
  const previous = running(month(lastDays, 1, { 23: 240 }));
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const due = (n) => iso(new Date(now.getFullYear(), now.getMonth(), day + n));
  const items = [['Rent', 3, 1900], ['Telstra', 5, 65], ['Spotify', 8, 14], ['AGL Energy', 12, 188], ['Bupa', 15, 142], ['Netflix', 19, 19], ['Anytime Fitness', 24, 72]]
    .map(([merchant, n, amount]) => ({ merchant, date: due(n), amount, kind: 'bill', cadence: 'monthly' }));
  const total = items.reduce((s, b) => s + b.amount, 0);
  return {
    today: now,
    profile: { cash_savings: 43210 },
    transactions: [{ amount: -5900, category_group: 'Housing' }],
    investments: [['VAS', 31200], ['VGS', 22480], ['CBA', 12400], ['WES', 8102], ['BTC', 5900]].map(([ticker, value]) => ({ ticker, name: ticker, value })),
    bills: { days: 30, items, total, monthly: total },
    spending: {
      current: { name: `${MONTHS[now.getMonth()]} ${now.getFullYear()}`, total: current[day - 1] },
      previous: { name: `${MONTHS[last.getMonth()]} ${last.getFullYear()}`, total: previous[lastDays - 1] },
      compare: { day, current, previous, previousByNow: previous[Math.min(day, lastDays) - 1], gap: null },
    },
  };
}

const chart = (source, ctx) => ({ ...buildWidgets([{ source }], ctx)[0], canSave: true });

function chartAnswer(question) {
  const ctx = sample();
  if (/spending|last month/i.test(question)) {
    const { current, previous, compare } = ctx.spending;
    const more = current.total - compare.previousByNow;
    return {
      reply: [
        `You have spent **${aud(Math.abs(more))} ${more > 0 ? 'more' : 'less'}** than by this point last month.`, '',
        '- **Two big days** on the 12th and 19th made most of the gap.',
        '- **Groceries** are steady at about $210 a week.', '',
        `Would you like to see what those two days were?`,
      ].join('\n'),
      widgets: [chart('spending_compare', ctx)],
      followUps: ['What were the two big days?', 'Which category grew most?', `Show ${previous.name.split(' ')[0]} by category`],
      citations: [{ label: 'Your transactions' }],
    };
  }
  if (/cash last|runway/i.test(question)) {
    return {
      reply: 'Your cash would last **about 7 months** at your current spending if no income came in.\n\n- **Biggest lever:** housing is the largest part of your month.\n- **Not counted:** super and investments, which take time or tax to reach.',
      widgets: [chart('cash_runway', ctx)],
      followUps: ['What if I spent $500 less a month?', 'How much is a usual emergency fund?', 'What are my fixed costs?'],
      citations: [{ label: 'Your cash and spending' }],
    };
  }
  if (/bill/i.test(question)) {
    return {
      reply: `**${aud(ctx.bills.total)}** is due in the next 30 days, most of it rent.\n\n- **Subscriptions** come to $105 of that.\n- **AGL Energy** is the largest bill after rent.`,
      widgets: [chart('upcoming_bills', ctx)],
      followUps: ['Which subscriptions could I drop?', 'Do I have enough cash for these?', 'Show my bills by category'],
      citations: [{ label: 'Your recurring payments' }],
    };
  }
  if (/concentrat|portfolio|holding/i.test(question)) {
    return {
      reply: '**39%** of your investments sit in one fund, VAS, which itself holds about 300 Australian companies.\n\n- **Two funds** make up two thirds of the total.\n- **Overlap:** CBA and WES are also inside VAS, so you hold them twice.',
      widgets: [chart('holdings_share', ctx)],
      followUps: ['What does overlap mean for risk?', 'How much is in Australian shares?', 'What fees do these funds charge?'],
      citations: [{ label: 'Your investments' }],
    };
  }
  return null;
}

module.exports = { chartAnswer };
