// HEL-341: the advisor chat lays out Arabic (and other right-to-left text) by
// its own direction. Without dir="auto" an Arabic answer is drawn left to right,
// so punctuation, bullets and $ figures land at the wrong end.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const md = read('client/src/components/maal/ai/Markdown.tsx');
const convo = read('client/src/components/maal/ai/Conversation.tsx');
const css = read('client/src/components/maal/ai/ai.css');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('  ✓ ' + name); }

console.log('\nadvisor chat text direction');

test('answer paragraphs, headings, lists and list items set dir="auto"', () => {
  assert.match(md, /<p key=\{k\} dir="auto">/);
  assert.match(md, /<Tag key=\{k\} dir="auto">/);
  assert.match(md, /<List key=\{k\} dir="auto">/);
  assert.match(md, /<li key=\{j\} dir="auto">/);
});

test('the question bubble and the composer set dir="auto"', () => {
  assert.match(convo, /className="ai-q" data-q><p dir="auto">/);
  assert.match(convo, /<textarea\s+ref=\{ref\}\s+rows=\{3\}\s+dir="auto"/);
});

test('answer lists indent on the logical start side, not the left', () => {
  assert.match(css, /\.ai-md ul, \.ai-md ol \{[^}]*padding-inline-start: 20px/);
  assert.doesNotMatch(css, /\.ai-md ul, \.ai-md ol \{[^}]*padding-left/);
});

console.log(`\n${passed} passed, 0 failed`);
