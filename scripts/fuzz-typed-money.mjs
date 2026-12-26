/**
 * Fuzzes shared/typed-money.mjs: the `upkeep` skill's fuzz job. Not part of npm test.
 *
 *   node scripts/fuzz-typed-money.mjs [inputs=10000] [seed=20261226]
 *
 * Each amount is built from known digits, so the right answer is worked out in whole
 * numbers (BigInt) and never with the code under test. Exits 1 if anything is wrong.
 */
import { readMoney, checkMoney, maskMoney, MAX_TYPED_MONEY } from '../shared/typed-money.mjs';

const inputs = Number(process.argv[2]) || 10000;
let state = Number(process.argv[3]) || 20261226;

// mulberry32: the same seed always gives the same inputs, so a fault repeats.
function random() {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (n) => Math.floor(random() * n);
const pick = (list) => list[int(list.length)];
const digits = (n) => Array.from({ length: n }, () => int(10)).join('');
/** num/den to the nearest whole number, halves up. */
const nearest = (num, den) => Number((2n * num + den) / (2n * den));

const faults = {};
const fault = (kind, input, got, want) => (faults[kind] ??= []).push(`${JSON.stringify(input)}: got ${got}, want ${want}`);

function checkAmount() {
  let whole = pick([() => '', () => digits(1 + int(3)), () => String(int(1e6)), () => String(int(999999999))])();
  const cents = pick([null, digits(1), digits(2), digits(2), digits(1 + int(6))]);
  if (!whole && cents === null) whole = '7';
  const suffix = pick(['', '', '', 'k', 'K', 'm', 'M']);
  const currency = pick(['', '', '$', 'A$', 'aud', 'AUD ', '$ ']);
  const commas = random() < 0.4 ? whole.replace(/\B(?=(\d{3})+$)/g, ',') : whole;
  const body = `${commas}${cents === null ? '' : `.${cents}`}${suffix}`;
  const [text, sign] = pick([
    [`${currency}${body}`, 1], [` ${currency}${body} `, 1], [`-${currency}${body}`, -1],
    [`−${currency}${body}`, -1], [`${currency}-${body}`, -1], [`(${currency}${body})`, -1],
  ]);

  const den = 10n ** BigInt((cents || '').length);
  const num = BigInt(`${whole || 0}${cents || ''}`) * { '': 1n, k: 1000n, m: 1000000n }[suffix.toLowerCase()];
  const wantCents = nearest(num * 100n, den);
  const read = readMoney(text);
  if (read !== (sign * wantCents) / 100 + 0) fault('readMoney', text, read, (sign * wantCents) / 100);

  const checked = checkMoney(text, { allowNegative: true });
  if (wantCents / 100 > MAX_TYPED_MONEY) {
    if (!checked.error) fault('over the limit', text, checked.value, 'refused');
  } else {
    const want = sign * nearest(num, den) + 0;
    if (checked.error || checked.value !== want) fault('checkMoney', text, checked.value, want);
    if (sign < 0 && wantCents && !checkMoney(text).error) fault('minus allowed', text, 'accepted', 'refused');
  }

  // The mask, typed one key at a time, never changes the amount.
  if (whole) {
    const plain = `${whole}${cents === null ? '' : `.${cents.slice(0, 2)}`}`;
    let shown = '';
    for (const key of plain) shown = maskMoney(shown + key);
    if (readMoney(shown) !== readMoney(plain)) fault('maskMoney', plain, shown, plain);
  }
}

function checkJunk() {
  const text = Array.from({ length: int(14) }, () => pick([...'0123456789.,$-()kKmMaudAUD eE+x٣０\n\t'])).join('');
  const read = readMoney(text);
  checkMoney(text);
  maskMoney(text);
  if (read === null || read === undefined) return;
  if (!Number.isFinite(read) || !/\d/.test(text) || text.split('.').length > 2) fault('junk read as money', text, read, 'refused');
}

for (let i = 0; i < inputs; i += 1) {
  checkAmount();
  checkJunk();
}

// Very long text must not hang the pattern.
const started = performance.now();
for (const text of ['1'.repeat(1e5), '1,'.repeat(5e4), '('.repeat(1e5), `${'1,111'.repeat(3e4)}x`]) {
  readMoney(text);
  maskMoney(text);
}
const longMs = performance.now() - started;
if (longMs > 1000) fault('slow', 'long text', `${Math.round(longMs)} ms`, 'under 1000 ms');

const total = Object.values(faults).reduce((n, list) => n + list.length, 0);
console.log(`${inputs} amounts and ${inputs} junk strings: ${total} faults`);
for (const [kind, list] of Object.entries(faults)) {
  console.log(`\n${kind}: ${list.length}\n  ${list.sort((a, b) => a.length - b.length).slice(0, 5).join('\n  ')}`);
}
process.exitCode = total ? 1 : 0;
