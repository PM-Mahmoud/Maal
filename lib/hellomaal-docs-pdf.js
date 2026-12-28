'use strict';
// PDF copies of the "From HelloMaal" documents (Vault, Figma page 28). Built
// on request from lib/hellomaal-docs.js, so a download always matches what
// the Vault drawer and the public page show. Standard fonts only.
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const { clauseText, DISCLAIMER } = require('./hellomaal-docs');
const { LINE: COMPANY_LINE } = require('./company');

const INK = rgb(0.098, 0.173, 0.149); // #192C26
const MUTED = rgb(0.33, 0.38, 0.36);

// WinAnsi covers Latin-1 plus curly quotes and dashes; drop anything else.
const WIN_EXTRA = new Set(['‘', '’', '“', '”', '–', '—', '…', '•']);
function enc(s) {
  return Array.from(String(s == null ? '' : s)).map((ch) => {
    const c = ch.codePointAt(0);
    if (ch === '\t') return ' ';
    if (c < 0x20 && ch !== '\n') return '';
    if (c < 0x7f || ch === '\n' || (c >= 0xa0 && c <= 0xff) || WIN_EXTRA.has(ch)) return ch;
    return '';
  }).join('');
}

function wrap(text, font, size, maxW) {
  const out = [];
  for (const para of enc(text).split('\n')) {
    if (!para.trim()) { out.push(''); continue; }
    let cur = '';
    for (const word of para.split(/\s+/)) {
      const trial = cur ? `${cur} ${word}` : word;
      if (cur && font.widthOfTextAtSize(trial, size) > maxW) { out.push(cur); cur = word; } else cur = trial;
    }
    if (cur) out.push(cur);
  }
  return out;
}

/** Returns the PDF bytes (Uint8Array) for one document from hellomaalDocs(). */
async function buildDocPdf(doc) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(enc(`${doc.title} | HelloMaal`)); pdf.setProducer('HelloMaal'); pdf.setCreator('HelloMaal');
  const sans = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const serif = await pdf.embedFont(StandardFonts.TimesRoman);
  const W = 595; const H = 842; const M = 64; const maxW = W - M * 2;
  let page = pdf.addPage([W, H]);
  let y = H - M;
  const line = (s, { font = sans, size = 11, color = INK, gap = 5 } = {}) => {
    for (const l of wrap(s, font, size, maxW)) {
      if (y - size < M + 20) { page = pdf.addPage([W, H]); y = H - M; }
      if (l) page.drawText(l, { x: M, y: y - size, size, font, color });
      y -= size + gap;
    }
  };
  line('HELLOMAAL', { font: bold, size: 9, color: MUTED, gap: 10 });
  line(doc.title, { font: serif, size: 26, gap: 8 });
  line(`Last updated ${doc.updatedLabel}${doc.draft ? '  ·  Beta' : ''}`, { size: 10, color: MUTED, gap: 18 });
  doc.clauses.forEach((c, i) => {
    y -= 6;
    line(`${i + 1}. ${c.title}`, { font: bold, size: 12.5, gap: 8 });
    line(clauseText(c.html), { size: 11, gap: 5 });
  });
  y -= 18;
  line(`${COMPANY_LINE} · hello@hellomaal.com`, { size: 9, color: MUTED, gap: 4 });
  line(DISCLAIMER, { size: 9, color: MUTED, gap: 4 });
  return pdf.save();
}

module.exports = { buildDocPdf };
