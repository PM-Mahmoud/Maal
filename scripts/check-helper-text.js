/**
 * Keeps long helper text from creeping back into the signed-in app.
 *
 * Lists every piece of grey helper text longer than 90 characters: text inside
 * an element whose class ends in -muted, -hint, -note, -sub, -lede or -help,
 * and hint, sub and lede text passed to a component. Each file has a budget,
 * its count when the wording was last cut, so a file can only get shorter.
 *
 *   node scripts/check-helper-text.js          pass or fail
 *   node scripts/check-helper-text.js --list   every long line, with its length
 *   node scripts/check-helper-text.js --json   counts by file
 */
const fs = require('fs');
const path = require('path');

const MAX = 90;
const BUDGET = {
  'components/maal/accounts/HecsCard.tsx': 1,
  'components/maal/ai/Personalise.tsx': 1,
  'components/maal/briefs/MarketBriefStory.tsx': 1,
  'components/maal/checkout/CheckoutPage.tsx': 2,
  'components/maal/equity/AddEquityDialog.tsx': 3,
  'components/maal/equity/EditCompanyDialog.tsx': 1,
  'components/maal/equity/EquityOverview.tsx': 1,
  'components/maal/estate/builder/steps-a.tsx': 2,
  'components/maal/forecast/CustomiseData.tsx': 2,
  'components/maal/forecast/EventForms.tsx': 3,
  'components/maal/forecast/ForecastPage.tsx': 2,
  'components/maal/forecast/Wizard.tsx': 3,
  'components/maal/goals/GoalsPage.tsx': 1,
  'components/maal/goals/actions.tsx': 1,
  'components/maal/health/HealthPage.tsx': 3,
  'components/maal/health/StepPanel.tsx': 2,
  'components/maal/invest/PortfolioCard.tsx': 1,
  'components/maal/market-watch/EarningsCard.tsx': 1,
  'components/maal/market-watch/MarketRecapCard.tsx': 1,
  'components/maal/services/IncomeFundPage.tsx': 1,
  'components/maal/settings/MembershipTab.tsx': 1,
  'components/maal/settings/SecurityTab.tsx': 4,
  'components/maal/spending/breakdown/AiBudgetBuilder.tsx': 2,
  'components/maal/spending/breakdown/ManageCategoriesDrawer.tsx': 1,
  'components/maal/spending/budget/BudgetSetup.tsx': 1,
  'components/maal/spending/categories/CategorySettings.tsx': 1,
  'components/maal/spending/recurring/BankPayments.tsx': 1,
  'components/maal/spending/recurring/CancelGuideDialog.tsx': 1,
  'components/maal/spending/recurring/RecurringPage.tsx': 1,
  'components/maal/spending/reports/ReportsPage.tsx': 1,
  'components/maal/spending/transactions/SecondaryViews.tsx': 1,
  'components/maal/spending/transactions/TransactionsPage.tsx': 2,
  'components/maal/zakat/ZakatPage.tsx': 7,
  'routes/index.tsx': 3,
};

const HELPER = /<(\w+)\b(?:[^<>]|=>)*className=(?:"|\{`)[^"`]*-(?:muted|hint|note|sub|lede|help)(?=[\s"`])(?:[^<>]|=>)*>([\s\S]*?)<\/\1>/g;
const PROP = /\b(?:hint|sub|lede|info)(?:=|:\s*)(?=["{])/g;

/** The words a reader sees: tags and {expressions} count as one short word. */
function plain(text) {
  let out = text;
  for (let last = ''; last !== out;) { last = out; out = out.replace(/\{[^{}]*\}/g, 'x'); }
  return out.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}

/** Text written as a string inside code, such as {ready ? "One" : "Two"}. */
function literals(code) {
  return [...code.matchAll(/"([^"\n]*)"|`([^`]*)`/g)].map((m) => plain((m[1] ?? m[2]).replace(/\$\{/g, '{')));
}

/** The {…} that starts at `from`, brackets balanced. */
function braced(source, from) {
  let depth = 0;
  for (let i = from; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') { depth -= 1; if (!depth) return source.slice(from, i + 1); }
  }
  return '';
}

function longLines(source) {
  const found = [];
  for (const m of source.matchAll(HELPER)) found.push(plain(m[2]), ...literals(m[2]));
  for (const m of source.matchAll(PROP)) {
    const at = m.index + m[0].length;
    found.push(...literals(source[at] === '{' ? braced(source, at) : source.slice(at, source.indexOf('"', at + 1) + 1)));
  }
  return [...new Set(found)].filter((t) => t.length > MAX);
}

function scan(root) {
  const src = path.join(root, 'client', 'src');
  const out = {};
  for (const file of fs.readdirSync(src, { recursive: true })) {
    if (!String(file).endsWith('.tsx')) continue;
    const lines = longLines(fs.readFileSync(path.join(src, String(file)), 'utf8'));
    if (lines.length) out[String(file).split(path.sep).join('/')] = lines;
  }
  return out;
}

/** Files over their budget, as readable messages. */
function problems(found, budget = BUDGET) {
  return Object.entries(found)
    .filter(([file, lines]) => lines.length > (budget[file] || 0))
    .map(([file, lines]) => `${file}: ${lines.length} long helper lines, budget ${budget[file] || 0}`);
}

module.exports = { BUDGET, MAX, longLines, problems, scan };

if (require.main === module) {
  const found = scan(process.argv.find((a) => a.startsWith('--root='))?.slice(7) || path.join(__dirname, '..'));
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(Object.fromEntries(Object.entries(found).sort().map(([f, l]) => [f, l.length])), null, 2));
  } else if (process.argv.includes('--list')) {
    for (const [file, lines] of Object.entries(found)) for (const l of lines) console.log(`${file} (${l.length}) ${l}`);
  } else {
    const bad = problems(found);
    for (const b of bad) console.error(b);
    console.log(bad.length ? `Shorten the text or fold it behind an info button (${MAX} characters at most).` : 'Helper text is within budget.');
    process.exitCode = bad.length ? 1 : 0;
  }
}
