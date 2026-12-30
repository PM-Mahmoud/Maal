'use strict';
// Keeps the signed-in app on the shared design scale (DESIGN.md section 5).
// Counts what is off it in the app's style files and fails when a count grows,
// so old leftovers can be cleared over time but new ones can't come in.
// Run: node scripts/check-design-scale.js  (test/design-scale.test.js runs it in CI)
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'client', 'src');
// The public site keeps its own look until it is redesigned (DESIGN.md).
const PUBLIC = ['landing/', 'site/', 'v2-landing', 'coming-soon/', 'welcome/', 'globals.css', 'print.css'];
const SCALE = new Set([0, 1, 2, 3, 4, 8, 12, 16, 20, 24, 32, 40, 48]); // 1 to 3px only fine-tune

// Today's counts. Lower one when you clear some; raising one needs a reason in the PR.
const BUDGET = { offScaleSpace: 32, rawCorner: 5, negativeMargin: 23 };

function cssFiles(dir = SRC) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return cssFiles(p);
    return e.name.endsWith('.css') && !PUBLIC.some((x) => path.relative(SRC, p).split(path.sep).join('/').includes(x)) ? [p] : [];
  });
}

function findings(css, file = '') {
  const out = { offScaleSpace: [], rawCorner: [], negativeMargin: [] };
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const re = /(?:^|[{;\s])((?:margin|padding|gap|row-gap|column-gap)(?:-[a-z]+)*|border(?:-[a-z]+)*-radius)\s*:\s*([^;{}]+)/g;
  for (const m of text.matchAll(re)) {
    const [, prop, raw] = m;
    const value = raw.trim();
    const at = `${file}:${text.slice(0, m.index + 1).split('\n').length} ${prop}: ${value}`;
    if (prop.endsWith('radius')) {
      const bare = value.replace(/var\([^()]*\)/g, '');
      if (/\d*\.?\d+(?:px|%|rem|em)/.test(bare)) out.rawCorner.push(at);
      continue;
    }
    const px = [...value.matchAll(/(?<![\w.#-])(-?\d*\.?\d+)px/g)].map((x) => Number(x[1]));
    if (px.some((n) => !SCALE.has(Math.abs(n)))) out.offScaleSpace.push(at);
    // The shared bleed (--mh-bleed) is the one allowed pull past the text edge.
    if (prop.startsWith('margin') && px.some((n) => n < 0)) out.negativeMargin.push(at);
  }
  return out;
}

function count() {
  const all = { offScaleSpace: [], rawCorner: [], negativeMargin: [] };
  for (const f of cssFiles()) {
    const one = findings(fs.readFileSync(f, 'utf8'), path.relative(SRC, f));
    for (const k of Object.keys(all)) all[k].push(...one[k]);
  }
  return all;
}

module.exports = { BUDGET, count, findings };

if (require.main === module) {
  const all = count();
  let bad = false;
  for (const [k, list] of Object.entries(all)) {
    console.log(`${k}: ${list.length} (allowed ${BUDGET[k]})`);
    if (list.length > BUDGET[k] || process.argv.includes('--list')) list.forEach((x) => console.log(`  ${x}`));
    if (list.length > BUDGET[k]) bad = true;
  }
  if (bad) console.log('Use the steps, corners and --mh-bleed in DESIGN.md section 5.');
  process.exit(bad ? 1 : 0);
}
