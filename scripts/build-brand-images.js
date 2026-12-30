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
 *   public/favicon.png                 64×64  tab icon (rounded tile)
 *   public/images/favicon-32.png       32×32  tab icon (rounded tile)
 *   public/images/apple-touch-icon.png 180×180 app icon, square (iOS masks it)
 *   public/images/og.png               1200×630 social preview card
 *   public/images/email/logo.png       296×64 lockup for emails, light
 *   public/images/email/logo-dark.png  296×64 lockup for emails, dark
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

// Brand colours (DESIGN.md section 12).
const FOREST = '#12382C';
const OFF_WHITE = '#F8F9F6';
const FOREST_GRADIENT = 'linear-gradient(160deg,#0E1B16,#12382C 55%,#1C5A43)';

// The tab icon's own drawing of the a: larger in the tile and with wider cuts
// beside the arrow, so the arrow still reads at 16 and 32 px. Used for the two
// favicons only; every other size uses the drawing in MaalLogo.tsx.
const TAB_MARK = '<path d="M17.83 10.8L12.7 5.66L12.58 5.59L12.34 5.59L11.7 5.65L10.86 5.77L10.13 5.93L9.69 6.06L9.28 6.2L8.71 6.45L8.19 6.75L7.88 6.96L7.59 7.19L7.18 7.59L6.94 7.87L6.72 8.17L6.41 8.66L6.14 9.22L5.92 9.83L5.74 10.51L5.59 11.27L5.48 12.15L5.41 13.22L5.38 14.77L5.39 17.85L5.41 18.78L5.48 19.85L5.59 20.74L5.68 21.25L5.8 21.74L5.92 22.17L6.07 22.58L6.23 22.97L6.41 23.34L6.61 23.66L6.82 23.98L7.19 24.42L7.45 24.68L7.73 24.92L8.2 25.26L8.53 25.45L8.89 25.63L9.48 25.87L9.91 26.01L10.36 26.12L11.13 26.27L11.7 26.35L12.34 26.41L13.09 26.45L14.02 26.47L26.34 26.48L26.48 26.45L26.58 26.34L26.62 26.21L26.62 19.7L26.6 19.59L26.54 19.51L21.34 14.31L24.24 11.41L26.18 13.35L26.29 13.4L26.4 13.4L26.5 13.36L26.58 13.27L26.62 13.13L26.62 5.79L26.58 5.66L26.48 5.55L26.34 5.52L19.01 5.52L18.87 5.55L18.78 5.64L18.74 5.74L18.74 5.85L18.79 5.96L20.73 7.9ZM18.48 17.9L18.44 18.4L18.37 18.88L18.27 19.21L18.12 19.57L17.93 19.87L17.69 20.13L17.41 20.35L17.15 20.5L16.78 20.64L16.35 20.75L15.94 20.8L15.4 20.82L14.39 20.82L13.75 20.79L13.26 20.71L12.78 20.56L12.57 20.46L12.32 20.31L12.1 20.13L11.91 19.93L11.74 19.69L11.61 19.43L11.5 19.13L11.43 18.88L11.36 18.5L11.32 18.04L11.32 16.58L11.34 16.2L11.39 15.78L11.47 15.43L11.58 15.12L11.67 14.91L11.82 14.66L12 14.44L12.21 14.25L12.44 14.09L12.7 13.95L13 13.84L13.26 13.77L13.64 13.71L14.1 13.67L15.55 13.66L15.94 13.68L16.35 13.74L16.7 13.82L17.01 13.92L17.41 14.13L17.59 14.26L17.79 14.44L18.05 14.79L18.25 15.2L18.38 15.69L18.45 16.2L18.48 16.92Z" fill="' + OFF_WHITE + '" fill-rule="evenodd"/>';

function toSvgAttrs(jsx) {
  return jsx
    .replace(/className=/g, 'class=')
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
  // The first path is the Forest tile; the rest is the off-white a.
  const tileEnd = iconPaths.indexOf('/>') + 2;
  return { tile: iconPaths.slice(0, tileEnd), mark: iconPaths.slice(tileEnd), wordmark };
}

const svg32 = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="100%" height="100%" style="display:block">${inner}</svg>`;

// Browser tab: the rounded Forest tile with the tab drawing.
function tabIconSvg({ tile }) {
  return svg32(tile + TAB_MARK);
}

// Home screen: a square in the Forest gradient (iOS rounds it), with the a at
// 85% so it has the margin an app icon needs.
function touchIconHtml({ mark }, size) {
  return page(size, size, svg32(`<g transform="translate(2.4 2.4) scale(.85)">${mark}</g>`),
    `body{background:${FOREST_GRADIENT}}`);
}

// On a dark surface the icon flips: off-white tile, Forest a.
function flipped({ tile, mark, wordmark }) {
  if (!tile.includes(FOREST) || !mark.includes(OFF_WHITE)) {
    throw new Error('MaalLogo.tsx no longer uses the brand colours this script flips; update FOREST and OFF_WHITE.');
  }
  return { tile: tile.replace(FOREST, OFF_WHITE), mark: mark.replace(OFF_WHITE, FOREST), wordmark };
}

function lockupSvg(logo, height, attrs = '') {
  return `<svg ${attrs} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 148 32" height="${height}" width="${(height * 148) / 32}" fill="none" style="display:block">${logo.tile}${logo.mark}${logo.wordmark}</svg>`;
}

// Emails show the lockup at 148×32, so the files are twice that.
function emailLogoHtml(logo, ink) {
  return page(296, 64, lockupSvg(logo, 64), `body{color:${ink}}`);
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
  const lockup = lockupSvg(logo, 72, 'class="lockup"');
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
  const tab = (size) => page(size, size, tabIconSvg(logo));
  shoot(chrome, tab(64), 64, 64, path.join(ROOT, 'public/favicon.png'), tmp);
  shoot(chrome, tab(32), 32, 32, path.join(ROOT, 'public/images/favicon-32.png'), tmp);
  shoot(chrome, touchIconHtml(logo, 180), 180, 180, path.join(ROOT, 'public/images/apple-touch-icon.png'), tmp);
  shoot(chrome, ogHtml(logo), 1200, 630, path.join(ROOT, 'public/images/og.png'), tmp);
  shoot(chrome, emailLogoHtml(logo, '#192C26'), 296, 64, path.join(ROOT, 'public/images/email/logo.png'), tmp);
  shoot(chrome, emailLogoHtml(flipped(logo), '#F2F5F3'), 296, 64, path.join(ROOT, 'public/images/email/logo-dark.png'), tmp);
}

if (require.main === module) main();

module.exports = { readLogo };
