'use strict';

// HEL-199: the favicon, touch icon and social preview are built from the
// MaalLogo vectors by scripts/build-brand-images.js. These checks keep the
// files at the sizes the page heads and Open Graph tags promise, and keep the
// heads pointing at them.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { readLogo } = require('../scripts/build-brand-images');

const ROOT = path.resolve(__dirname, '..');

function pngSize(rel) {
  const buf = fs.readFileSync(path.join(ROOT, rel));
  assert.strictEqual(buf.toString('hex', 0, 8), '89504e470d0a1a0a', `${rel} is not a PNG`);
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

test('brand images have the sizes the heads and OG tags expect', () => {
  assert.deepStrictEqual(pngSize('public/favicon.png'), [64, 64]);
  assert.deepStrictEqual(pngSize('public/images/favicon-32.png'), [32, 32]);
  assert.deepStrictEqual(pngSize('public/images/apple-touch-icon.png'), [180, 180]);
  assert.deepStrictEqual(pngSize('public/images/og.png'), [1200, 630]);
  // Emails show the lockup at 148×32 (services/auth-emails.js); the files are twice that.
  assert.deepStrictEqual(pngSize('public/images/email/logo.png'), [296, 64]);
  assert.deepStrictEqual(pngSize('public/images/email/logo-dark.png'), [296, 64]);
});

test('the build script can read the icon and wordmark from MaalLogo.tsx', () => {
  const logo = readLogo();
  assert.match(logo.tile, /fill="#12382C"/);
  assert.match(logo.mark, /fill="#F8F9F6"/);
  assert.doesNotMatch(logo.mark, /fillRule|clipRule/);
  assert.match(logo.wordmark, /^<g fill="currentColor">/);
});

test('public and app heads link the favicon and touch icons', () => {
  for (const rel of ['views/partials/hm-head.ejs', 'views/partials/hm-auth-top.ejs', 'client/index.html']) {
    const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(html, /rel="icon"[^>]*href="\/favicon\.png"/, `${rel} favicon`);
    assert.match(html, /sizes="32x32" href="\/images\/favicon-32\.png"/, `${rel} 32px icon`);
    assert.match(html, /rel="apple-touch-icon" href="\/images\/apple-touch-icon\.png"/, `${rel} touch icon`);
  }
});
