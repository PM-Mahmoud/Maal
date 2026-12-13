'use strict';
// Fonts must be served from our own origin: no Google Fonts hosts in templates,
// stylesheets, the client entry HTML or the CSP.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const BANNED = /fonts\.(googleapis|gstatic)\.com/;

function walk(dir, exts, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, exts, out);
    else if (exts.includes(path.extname(e.name))) out.push(p);
  }
  return out;
}

test('no Google Fonts hosts in views, public/css or client/index.html', () => {
  const files = [
    ...walk(path.join(root, 'views'), ['.ejs', '.html', '.css', '.js']),
    ...walk(path.join(root, 'public', 'css'), ['.css']),
    path.join(root, 'client', 'index.html'),
  ];
  const offenders = files.filter((f) => BANNED.test(fs.readFileSync(f, 'utf8')));
  assert.deepStrictEqual(offenders.map((f) => path.relative(root, f)), []);
});

test('CSP does not allow Google Fonts hosts', () => {
  assert.ok(!BANNED.test(fs.readFileSync(path.join(root, 'lib', 'security-headers.js'), 'utf8')));
});

test('fonts.css references only files that exist in public/fonts', () => {
  const css = fs.readFileSync(path.join(root, 'public', 'css', 'fonts.css'), 'utf8');
  const urls = [...css.matchAll(/url\((\/fonts\/[^)]+)\)/g)].map((m) => m[1]);
  assert.ok(urls.length > 0);
  for (const u of urls) assert.ok(fs.existsSync(path.join(root, 'public', u)), u);
});
