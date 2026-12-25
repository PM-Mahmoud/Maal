#!/usr/bin/env node
'use strict';
// Writes CommonJS copies of shared ESM modules that synchronous server code
// needs. Render runs Node 20.11, which cannot require() an ES module, while
// the client (Vite) needs the ESM original. The .mjs file stays the single
// source of truth; the .cjs copy is generated and checked by
// test/shared-cjs.test.js, which fails if the copy is out of date.
//
// Usage: node scripts/build-shared-cjs.js          (write the copies)
//        node scripts/build-shared-cjs.js --check  (exit 1 if any is stale)
const fs = require('fs');
const path = require('path');

const MODULES = ['shared/private-health.mjs', 'shared/sentry-scrub.mjs', 'shared/debt-kind.mjs', 'shared/super-name.mjs', 'shared/pdf-text.mjs', 'shared/merchant-logos.mjs'];
const ROOT = path.join(__dirname, '..');

function toCommonJs(source, file) {
  if (/^\s*import\s/m.test(source) || /\bimport\s*\(/.test(source)) {
    throw new Error(`${file}: imports are not supported in a CommonJS copy`);
  }
  const names = [];
  const body = source.replace(/^export (function|const) ([A-Za-z_$][\w$]*)/gm, (_, kind, name) => {
    names.push(name);
    return `${kind} ${name}`;
  });
  if (/^\s*export\s/m.test(body)) {
    throw new Error(`${file}: only "export function" and "export const" declarations are supported`);
  }
  return [
    `// GENERATED from ${file} by scripts/build-shared-cjs.js. Do not edit:`,
    '// change the .mjs file and run `node scripts/build-shared-cjs.js`.',
    "'use strict';",
    body.trimEnd(),
    '',
    `module.exports = { ${names.join(', ')} };`,
    '',
  ].join('\n');
}

function outputFor(file) {
  return file.replace(/\.mjs$/, '.cjs');
}

function build({ check = false } = {}) {
  const stale = [];
  for (const file of MODULES) {
    const want = toCommonJs(fs.readFileSync(path.join(ROOT, file), 'utf8'), file);
    const out = path.join(ROOT, outputFor(file));
    const have = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : null;
    if (have === want) continue;
    if (check) stale.push(outputFor(file));
    else fs.writeFileSync(out, want);
  }
  return stale;
}

if (require.main === module) {
  const check = process.argv.includes('--check');
  const stale = build({ check });
  if (stale.length) {
    console.error(`Out of date: ${stale.join(', ')}. Run node scripts/build-shared-cjs.js`);
    process.exit(1);
  }
}

module.exports = { toCommonJs, outputFor, build, MODULES };
