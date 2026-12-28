#!/usr/bin/env node
'use strict';

/**
 * Rebuilds the brand image assets from the logo vectors in
 * client/src/components/maal/MaalLogo.tsx, so the favicon, touch icon and
 * social preview never drift from the lockup the site draws (HEL-199).
 *
 *   node scripts/build-brand-images.js            # needs a local Chrome/Chromium
 *   CHROME_BIN=/path/to/chrome node scripts/build-brand-images.js
 *
 * Writes:
 *   public/favicon.png                 64×64  app icon (rounded tile)
 *   public/images/favicon-32.png       32×32  app icon (rounded tile)
 *   public/images/apple-touch-icon.png 180×180 app icon, square (iOS masks it)
 *   public/images/og.png               1200×630 social preview card
 *
 * Not run in CI. test/brand-assets.test.js checks the outputs' sizes.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const LOGO_TSX = path.join(ROOT, 'client/src/components/maal/MaalLogo.tsx');

// Brand copy for the social card: the homepage's own title line.
const OG_HEADLINE = 'Your interest-free ecosystem';
const OG_SUBLINE = 'Track your money, see your 0–100 Financial Health Score and get a personalised action plan.';

function toSvgAttrs(jsx) {
  return jsx
    .replace(/fillRule=/g, 'fill-rule=')
    .replace(/clipRule=/g, 'clip-rule=');
}

function readLogo() {
  const src = fs.readFileSync(LOGO_TSX, 'utf8');
  const body = src.match(/<svg[^>]*>([\s\S]*?)<\/svg>/);
  if (!body) throw new Error('Could not find the <svg> in MaalLogo.tsx');
  const inner = body[1];
  const groupAt = inner.indexOf('<g fill="currentColor">');
  if (groupAt < 0) throw new Error('Could not find the wordmark group in MaalLogo.tsx');
  const iconPaths = toSvgAttrs(inner.slice(0, groupAt).trim());
  const wordmark = toSvgAttrs(inner.slice(groupAt).trim());
  // The first path is the lime tile; the rest is the jade eye-and-arrow mark.
  const tileEnd = iconPaths.indexOf('/>') + 2;
  return { tile: iconPaths.slice(0, tileEnd), mark: iconPaths.slice(tileEnd), wordmark };
}

function iconSvg({ tile, mark }, { square }) {
  const backing = square ? '<rect width="32" height="32" fill="#C3E7A6"/>' : tile;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="100%" height="100%">${backing}${mark}</svg>`;
}

function page(width, height, body, extraCss = '') {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;padding:0;width:${width}px;height:${height}px;overflow:hidden;background:transparent}
    ${extraCss}
  </style></head><body>${body}</body></html>`;
}

function ogHtml(logo) {
  const fontDir = 'file://' + path.join(ROOT, 'public/fonts');
  const css = `
    @font-face{font-family:Lora;src:url(${fontDir}/lora-latin-wght-normal.woff2) format('woff2');font-weight:400 700}
    @font-face{font-family:Inter;src:url(${fontDir}/inter-latin-wght-normal.woff2) format('woff2');font-weight:100 900}
    body{background:#F8F9F6;color:#192C26;font-family:Inter,sans-serif}
    .card{box-sizing:border-box;width:1200px;height:630px;padding:96px 104px;display:flex;flex-direction:column;justify-content:space-between}
    .lockup{color:#192C26;height:72px}
    h1{font-family:Lora,serif;font-weight:500;font-size:76px;line-height:1.08;letter-spacing:-0.01em;margin:0 0 24px}
    p{font-size:30px;line-height:1.4;margin:0;max-width:880px;color:#3D4F48}
    .rule{height:6px;width:120px;background:#07583F;border-radius:3px;margin-bottom:32px}`;
  const lockup = `<svg class="lockup" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 148 32" height="72" width="${(72 * 148) / 32}" fill="none">${logo.tile}${logo.mark}${logo.wordmark}</svg>`;
  return page(1200, 630, `<div class="card">${lockup}<div><div class="rule"></div><h1>${OG_HEADLINE}</h1><p>${OG_SUBLINE}</p></div></div>`, css);
}

function findChrome() {
  const candidates = [process.env.CHROME_BIN, 'google-chrome', 'chromium', 'chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean);
  for (const c of candidates) {
    try { execFileSync(c, ['--version'], { stdio: 'ignore' }); return c; } catch { /* try next */ }
  }
  throw new Error('No Chrome/Chromium found. Set CHROME_BIN.');
}

function shoot(chrome, html, width, height, out, tmp) {
  const file = path.join(tmp, path.basename(out) + '.html');
  fs.writeFileSync(file, html);
  execFileSync(chrome, ['--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    '--default-background-color=00000000', '--force-device-scale-factor=1',
    `--window-size=${width},${height}`, `--screenshot=${out}`, 'file://' + file], { stdio: 'ignore' });
  console.log('wrote', path.relative(ROOT, out));
}

function main() {
  const logo = readLogo();
  const chrome = findChrome();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'brand-'));
  const icon = (size, square) => page(size, size, iconSvg(logo, { square }));
  shoot(chrome, icon(64, false), 64, 64, path.join(ROOT, 'public/favicon.png'), tmp);
  shoot(chrome, icon(32, false), 32, 32, path.join(ROOT, 'public/images/favicon-32.png'), tmp);
  shoot(chrome, icon(180, true), 180, 180, path.join(ROOT, 'public/images/apple-touch-icon.png'), tmp);
  shoot(chrome, ogHtml(logo), 1200, 630, path.join(ROOT, 'public/images/og.png'), tmp);
}

if (require.main === module) main();

module.exports = { readLogo };
