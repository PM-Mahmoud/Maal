'use strict';
// lib/estate-document.js — PDFs for Estate planning: the draft will and the signing guide.
// Rendered with pdf-lib using the existing report helpers (services/report.js sanitize /
// wrapText) so user text never breaks the WinAnsi encoding. Pure apart from pdf-lib.

const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const { sanitize, wrapText } = require('../services/report');
const { AU_STATES } = require('./estate-plan');

const LEGAL_LINE = 'HelloMaal does not provide legal advice; your will is prepared and reviewed by our licensed partner.';
const MAAL_DISCLAIMER = 'HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.';

const SIGNING_STEPS = Object.freeze([
  'Print your will single-sided. Do not staple, unstaple or attach anything to it.',
  'Choose two adult witnesses (18 or over). They must not be beneficiaries or the partner of a beneficiary.',
  'You and both witnesses must be in the same room at the same time for the whole signing.',
  'Sign the bottom of each page and at the end of the will. Each witness then signs where shown, watching you and each other sign.',
  'Use the same pen for every signature and write the date in full.',
  'Keep the signed original somewhere safe and tell your executor where it is. Upload a copy to HelloMaal so it is stored in your Vault.',
]);

/** A general, state-aware note. Specific rules are confirmed by the will provider. */
function stateSigningNote(state) {
  const name = AU_STATES[state];
  const where = name ? `in ${name}` : 'in your state or territory';
  return `Witnessing rules are set by state law and differ slightly ${where}. Our will provider confirms what applies to you. A Justice of the Peace is not needed to sign a will, but can certify copies later.`;
}

const INK = rgb(0.07, 0.07, 0.07);
const MUTED = rgb(0.4, 0.4, 0.4);
const BAND = rgb(0.98, 0.93, 0.8);

function writer(doc, fonts) {
  const W = 595; const H = 842; const M = 56; const maxW = W - M * 2;
  let page; let y;
  const newPage = (band) => {
    page = doc.addPage([W, H]);
    y = H - M;
    if (band) {
      page.drawRectangle({ x: 0, y: H - 28, width: W, height: 28, color: BAND });
      page.drawText(sanitize(band), { x: M, y: H - 18, size: 8.5, font: fonts.bold, color: INK });
    }
  };
  const ensure = (h, band) => { if (y - h < M) newPage(band); };
  const text = (s, { size = 10.5, font = fonts.regular, color = INK, gap = 4, indent = 0, band } = {}) => {
    for (const line of wrapText(s, font, size, maxW - indent)) {
      ensure(size + gap, band);
      page.drawText(line, { x: M + indent, y: y - size, size, font, color });
      y -= size + gap;
    }
  };
  const space = (h) => { y -= h; };
  const rule = (band) => { ensure(12, band); page.drawLine({ start: { x: M, y: y - 4 }, end: { x: W - M, y: y - 4 }, thickness: 0.6, color: MUTED }); y -= 12; };
  const signatureLine = (label, band) => {
    ensure(46, band);
    y -= 28;
    page.drawLine({ start: { x: M, y }, end: { x: M + 240, y }, thickness: 0.6, color: INK });
    page.drawText(sanitize(label), { x: M, y: y - 12, size: 8.5, font: fonts.regular, color: MUTED });
    y -= 18;
  };
  return { newPage, text, space, rule, signatureLine };
}

/** Draft will PDF. `draft` comes from buildDraftWill (lib/estate-will-draft.js). Returns a Buffer. */
async function renderDraftWillPdf(draft, { generatedAt = new Date() } = {}) {
  const doc = await PDFDocument.create();
  doc.setTitle(sanitize(`${draft.title} (draft)`));
  doc.setProducer('HelloMaal');
  const fonts = { regular: await doc.embedFont(StandardFonts.TimesRoman), bold: await doc.embedFont(StandardFonts.TimesRomanBold), sans: await doc.embedFont(StandardFonts.Helvetica) };
  const w = writer(doc, fonts);
  const band = draft.label.toUpperCase();
  w.newPage(band);
  w.text(draft.title, { size: 18, font: fonts.bold, band, gap: 8 });
  w.text(`Draft prepared on ${generatedAt.toLocaleDateString('en-AU', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Australia/Sydney' })} under the law of ${draft.state}.`, { size: 9.5, color: MUTED, band });
  w.space(10);
  for (const c of draft.clauses) {
    w.text(`${c.number}. ${c.heading}`, { size: 12, font: fonts.bold, band, gap: 6 });
    c.paragraphs.forEach((p, i) => w.text(i === 0 || !/^[^:]+: \d/.test(p) ? p : `   ${p}`, { band, gap: 4 }));
    w.space(8);
  }
  w.text('Signing', { size: 12, font: fonts.bold, band, gap: 6 });
  w.text(draft.attestation.testatorLine, { band });
  w.signatureLine('Signature of will-maker            Date', band);
  w.signatureLine('Witness 1: signature, full name and address', band);
  w.signatureLine('Witness 2: signature, full name and address', band);
  w.space(10);
  w.rule(band);
  if (draft.schedule.length) {
    w.text('Schedule of assets (for information only)', { size: 11, font: fonts.bold, band, gap: 6 });
    for (const a of draft.schedule) {
      w.text(`${a.group}: ${a.name}, about $${Math.round(a.value).toLocaleString('en-AU')}`, { size: 9.5, band });
    }
    w.space(6);
  }
  w.text('Notes for review', { size: 11, font: fonts.bold, band, gap: 6 });
  for (const n of draft.notes) w.text(`- ${n}`, { size: 9.5, band });
  w.space(10);
  w.text(draft.label, { size: 9, font: fonts.sans, color: MUTED, band });
  w.text(LEGAL_LINE, { size: 8, font: fonts.sans, color: MUTED, band });
  w.text(MAAL_DISCLAIMER, { size: 8, font: fonts.sans, color: MUTED, band });
  return Buffer.from(await doc.save());
}

/** Signing and witnessing guide PDF. */
async function renderSigningGuidePdf({ name, state }) {
  const doc = await PDFDocument.create();
  doc.setTitle('Signing and witnessing guide');
  doc.setProducer('HelloMaal');
  const fonts = { regular: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
  const w = writer(doc, fonts);
  w.newPage();
  w.text('Signing and witnessing guide', { size: 18, font: fonts.bold, gap: 8 });
  if (name) w.text(`For ${name}`, { size: 10, color: MUTED });
  w.space(8);
  w.text('Sign only the final version our will provider marks ready to sign. The draft is not valid.', { size: 10.5 });
  w.space(6);
  SIGNING_STEPS.forEach((s, i) => { w.text(`${i + 1}. ${s}`, { gap: 6 }); });
  w.space(6);
  w.text(stateSigningNote(state), { size: 10, color: MUTED });
  w.space(12);
  w.text(LEGAL_LINE, { size: 8, color: MUTED });
  w.text(MAAL_DISCLAIMER, { size: 8, color: MUTED });
  return Buffer.from(await doc.save());
}

module.exports = { LEGAL_LINE, SIGNING_STEPS, stateSigningNote, renderDraftWillPdf, renderSigningGuidePdf };
