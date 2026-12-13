'use strict';
// Every executable <script> in views/ must carry the CSP nonce, because the
// enforced script-src has no 'unsafe-inline' and uses 'strict-dynamic' (which
// ignores host allowlists). Data blocks (ld+json, json) never execute.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const VIEWS = path.join(__dirname, '..', 'views');

function ejsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return ejsFiles(full);
    return e.name.endsWith('.ejs') ? [full] : [];
  });
}

const offenders = [];
let scripts = 0;
for (const file of ejsFiles(VIEWS)) {
  // Tag attributes can contain <%= ... %>, whose '>' would end the match early.
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(/<script(?=[\s>])(?:<%[\s\S]*?%>|[^>])*>/gi)) {
    const tag = m[0];
    if (/type\s*=\s*["'](application\/ld\+json|application\/json)["']/i.test(tag)) continue;
    scripts += 1;
    if (!/\bnonce\s*=\s*"<%=\s*locals\.cspNonce \|\| ''\s*%>"/.test(tag)) {
      offenders.push(`${path.relative(VIEWS, file)}: ${tag}`);
    }
  }
}

assert.ok(scripts > 10, `expected to find the view scripts, found ${scripts}`);
assert.deepStrictEqual(offenders, [], `scripts without a CSP nonce:\n${offenders.join('\n')}`);
console.log(`views-script-nonce: ${scripts} executable <script> tags all carry the nonce`);
