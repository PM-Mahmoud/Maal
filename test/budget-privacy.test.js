'use strict';
// HEL-292: privacy mode must hide every dollar figure on the suggested-budget
// page, including the "Why $X?" explanation lines. Privacy mode blurs elements
// with the .mh-amount class, so every visible aud() figure has to sit inside one.
// Screen-reader-only text (aria-label, aria-valuetext) is outside this check:
// the chart's aria-label already switches to "amounts hidden" in privacy mode.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const file = path.join(__dirname, '..', 'client', 'src', 'components', 'maal', 'spending', 'breakdown', 'AiBudgetBuilder.tsx');
const source = fs.readFileSync(file, 'utf8');
const lines = source.split('\n');

// Drop attribute values that only reach assistive technology.
function visiblePart(line) {
  return line
    .replace(/aria-(label|valuetext)=\{`[^`]*`\}/g, '')
    .replace(/aria-(label|valuetext)=\{[^{}]*\}/g, '');
}

test('every visible dollar figure on the budget page is wrapped for privacy mode', () => {
  const offenders = [];
  lines.forEach((line, i) => {
    const visible = visiblePart(line);
    if (!/\baud\(/.test(visible)) return;
    if (/mh-amount/.test(visible)) return;
    // Second branch of the chart's aria-label, used only with privacy off
    // (checked by the last test).
    if (/^: `Monthly spending: /.test(line.trim())) return;
    offenders.push(`${i + 1}: ${line.trim()}`);
  });
  assert.deepEqual(offenders, [], 'aud() figures outside an .mh-amount element');
});

test('the privacy helper used in explanation sentences wraps the figure', () => {
  assert.match(source, /const A = \(n: number\) => <span className="mh-amount">\{aud\(n\)\}<\/span>;/);
});

test('rule-based "Why" lines only show figures through the privacy helper', () => {
  const start = source.indexOf('function ruleWhy(');
  assert.ok(start > -1, 'ruleWhy() exists');
  const end = source.indexOf('\n}\n', start);
  const body = source.slice(start, end);
  assert.doesNotMatch(body, /\baud\(/, 'ruleWhy() must use A(), not aud()');
  assert.match(body, /\bA\(/);
});

test('model-written "Why" lines are blurred as a whole in privacy mode', () => {
  assert.match(source, /generatedWhy\.map\(\(w, i\) => <li key=\{i\} className="mh-amount">\{w\}<\/li>\)/);
});

test('the chart description hides amounts in privacy mode', () => {
  assert.match(source, /aria-label=\{privacy\s*\?\s*"Monthly spending and a suggested budget: amounts hidden"/);
});
