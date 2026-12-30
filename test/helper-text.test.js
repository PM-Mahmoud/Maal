// Grey helper text in the signed-in app stays short (scripts/check-helper-text.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { longLines, problems, scan } = require('../scripts/check-helper-text.js');

const long = 'This sentence explains at great length something that the label right above it has already said once.';

test('no file has more long helper lines than its budget', () => {
  assert.deepEqual(problems(scan(path.join(__dirname, '..'))), []);
});

test('long helper text is found in elements and in props', () => {
  assert.deepEqual(longLines(`<p className="st-note">${long}</p>`), [long]);
  assert.deepEqual(longLines(`<p className="hp-small hp-muted m-0" style={{ margin: 0 }}>${long}</p>`), [long]);
  assert.deepEqual(longLines(`<Field label="Price" hint="${long}" />`), [long]);
  assert.deepEqual(longLines(`<Field hint={ready ? "Short." : "${long}"} />`), [long]);
  assert.deepEqual(longLines(`<p className="st-note">{ready ? "Short." : "${long}"}</p>`), [long]);
  assert.deepEqual(longLines(`<p onClick={() => go()} className={\`st-note \${tone}\`}>${long}</p>`), [long]);
});

test('short helper text, other text and code inside braces are left alone', () => {
  assert.deepEqual(longLines('<p className="st-note">Rough figures are fine.</p>'), []);
  assert.deepEqual(longLines(`<p className="mf-err">${long}</p>`), []);
  assert.deepEqual(longLines(`<p className="st-note">{${'a'.repeat(120)}} left</p>`), []);
});

test('a file with no budget may not gain a long line', () => {
  assert.equal(problems({ 'a.tsx': [long] }, {}).length, 1);
  assert.equal(problems({ 'a.tsx': [long] }, { 'a.tsx': 1 }).length, 0);
});
