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

// Blur hides nothing from a screen reader, so shared/privacy-amounts.mjs also
// has to take every amount out of the accessibility tree (Aikido: Exposure of
// Sensitive Information). A small stand-in for the DOM is enough to pin it.
function el(tag, attrs = {}, children = []) {
  const map = new Map(Object.entries(attrs));
  const isAmount = () => (map.get('class') || '').split(' ').includes('mh-amount');
  const interactive = () => ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(node.tagName) || map.has('tabindex');
  const test1 = (selector) => {
    if (selector === '.mh-amount') return isAmount();
    if (selector.startsWith('input, ')) return interactive();
    const attr = selector.match(/^\[([\w-]+)\]$/);
    assert.ok(attr, `unsupported selector ${selector}`);
    return map.has(attr[1]);
  };
  const node = {
    nodeType: 1, tagName: tag.toUpperCase(), children,
    hasAttribute: (k) => map.has(k), getAttribute: (k) => (map.has(k) ? map.get(k) : null),
    setAttribute: (k, v) => map.set(k, String(v)), removeAttribute: (k) => map.delete(k),
    matches: test1,
    querySelectorAll: (s) => node.children.flatMap((c) => [...(c.matches(s) ? [c] : []), ...c.querySelectorAll(s)]),
    querySelector: (s) => node.querySelectorAll(s)[0] || null,
    attrs: () => Object.fromEntries([...map].filter(([k]) => k !== 'class')),
  };
  return node;
}

test('privacy mode names amounts "Hidden" for screen readers and undoes it cleanly', async () => {
  const { setAmountsHidden } = await import('../shared/privacy-amounts.mjs');
  let notify;
  let live = 0;
  class Observer {
    constructor(cb) { notify = cb; }
    observe() { live++; }
    disconnect() { live--; }
  }
  const amount = el('span', { class: 'mh-amount' });
  const cell = el('td', { class: 'num mh-amount' });
  const handled = el('p', { class: 'mh-amount', 'aria-hidden': 'true' });
  const field = el('input', { class: 'mh-amount' });
  const wrapsField = el('span', { class: 'mh-amount' }, [el('button')]);
  const plain = el('span', { class: 'label' });
  const root = el('html', {}, [amount, cell, handled, field, wrapsField, plain]);
  const doc = { documentElement: root };

  setAmountsHidden(true, doc, Observer);
  assert.equal(amount.getAttribute('role'), 'img');
  assert.equal(amount.getAttribute('aria-label'), 'Hidden');
  assert.equal(cell.getAttribute('aria-hidden'), 'true');
  assert.equal(cell.hasAttribute('role'), false, 'a table cell stays a table cell');
  assert.deepEqual(handled.attrs(), { 'aria-hidden': 'true' }, 'already handled by its component');
  for (const untouched of [field, wrapsField, plain]) assert.deepEqual(untouched.attrs(), {});

  // Rendered later: a new card, and an element that gains the class.
  const late = el('span', { class: 'mh-amount' });
  root.children.push(el('div', {}, [late]));
  plain.setAttribute('class', 'label mh-amount');
  notify([
    { type: 'childList', addedNodes: [root.children.at(-1), { nodeType: 3 }] },
    { type: 'attributes', target: plain },
  ]);
  assert.equal(late.getAttribute('aria-label'), 'Hidden');
  assert.equal(plain.getAttribute('aria-label'), 'Hidden');
  plain.setAttribute('class', 'label');
  notify([{ type: 'attributes', target: plain }]);
  assert.deepEqual(plain.attrs(), {}, 'no longer an amount');

  setAmountsHidden(true, doc, Observer);
  assert.equal(live, 1, 'turning it on twice keeps one observer');
  setAmountsHidden(false, doc, Observer);
  assert.equal(live, 0);
  for (const node of [amount, cell, late]) assert.deepEqual(node.attrs(), {});
  assert.deepEqual(handled.attrs(), { 'aria-hidden': 'true' });
});

test('the privacy switch drives the screen-reader side too', () => {
  const prefs = fs.readFileSync(path.join(__dirname, '..', 'client', 'src', 'components', 'maal', 'home', 'prefs.ts'), 'utf8');
  assert.match(prefs, /function applyPrivacyAttr\(on: boolean\) \{[^}]*setAmountsHidden\(on\);\n\}/);
});
