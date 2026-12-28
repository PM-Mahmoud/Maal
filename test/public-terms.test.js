'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const ejs = require('ejs');
const membership = require('../lib/membership');
const { publicTermsUrl, termsLocals } = require('../lib/public-terms');

function render(file, locals) {
  return ejs.renderFile(path.join(__dirname, '../views', file + '.ejs'), locals);
}

test('terms are linked by default; PUBLIC_TERMS_LINKS=0 hides them, marked beta and noindex', async () => {
  assert.equal(publicTermsUrl('0'), null);
  assert.equal(publicTermsUrl(''), '/terms');
  assert.equal(publicTermsUrl('1'), '/terms');
  const draft = await render('terms', termsLocals('0'));
  assert.match(draft, /<strong>BETA<\/strong>/);
  assert.match(draft, /name="robots" content="noindex, nofollow"/);
  assert.match(draft, /\$14\.99/);
  assert.match(draft, /\$149\.90/);
  assert.doesNotMatch(draft, /\$4\.99|\$49\.99/);
  const approved = await render('terms', termsLocals('1'));
  assert.doesNotMatch(approved, /<strong>BETA|noindex/);
});

test('the privacy policy follows the same gate and claims no live bank connections', async () => {
  const draft = await render('privacy', termsLocals('0'));
  assert.match(draft, /<strong>BETA<\/strong>/);
  assert.match(draft, /name="robots" content="noindex, nofollow"/);
  assert.match(draft, /Bank connections aren’t live yet/);
  const approved = await render('privacy', termsLocals('1'));
  assert.doesNotMatch(approved, /<strong>BETA|noindex/);
});

test('the public footer and signup link to terms unless they are switched off', async () => {
  for (const template of ['partials/hm-footer', 'auth-signup']) {
    const locals = { error: null, email: '', name: '', membership };
    const hidden = await render(template, { ...locals, publicTermsUrl: publicTermsUrl('0') });
    const linked = await render(template, { ...locals, publicTermsUrl: publicTermsUrl('1') });
    assert.doesNotMatch(hidden, /href="\/terms"/);
    assert.match(linked, /href="\/terms"/);
  }
});

test('the footer (both twins), Security and AI pages link to the help centre (HEL-214)', async () => {
  const fs = require('node:fs');
  const footer = await render('partials/hm-footer', { publicTermsUrl: null });
  assert.match(footer, /<a href="https:\/\/help\.hellomaal\.com\/">Help centre<\/a>/);
  const tsx = fs.readFileSync(path.join(__dirname, '../client/src/components/maal/site/PublicFooter.tsx'), 'utf8');
  assert.match(tsx, /<a href="https:\/\/help\.hellomaal\.com\/">Help centre<\/a>/, 'keep PublicFooter.tsx in step');
  for (const view of ['security', 'ai-transparency']) {
    const src = fs.readFileSync(path.join(__dirname, '../views', view + '.ejs'), 'utf8');
    assert.match(src, /href="https:\/\/help\.hellomaal\.com\//, `${view} links to the help centre`);
  }
});
