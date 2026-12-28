'use strict';
// lib/estate-will-pdf.js — the Estate planning documents as PDFs (pdf-lib):
// the will, the enduring power of attorney and enduring guardian appointment
// pages, the faraid shares summary and the scholar review pack.
//
// HelloMaal is not a law firm. Each document says it was prepared from the
// member's answers, that a lawyer should check it (and a scholar an Islamic
// will), and that the will isn't valid until signed in front of two adult
// witnesses. The enduring powers are appointment pages to copy onto the
// state's official form, never presented as the form itself.

const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
// The builder asks for English letters before a will is created, so nothing a
// member typed is left out here.
const { pdfText: enc } = require('../shared/pdf-text.cjs');

const lib = () => import('../shared/estate-will.mjs');
const far = () => import('../shared/faraid.mjs');

const INK = rgb(0.098, 0.173, 0.149); // #192C26
const MUTED = rgb(0.373, 0.42, 0.396); // #5F6B65
const LINE = rgb(0.8, 0.82, 0.8);
const TINT = rgb(0.863, 0.894, 0.871); // #DCE4DE

const DISCLAIMER = 'HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.';
const LEGAL = 'HelloMaal prepared this document from your answers. HelloMaal isn’t a law firm and doesn’t give legal advice. Wills laws differ by state and territory. Have a lawyer check that it suits your situation before you sign.';

function wrap(textIn, font, size, maxW) {
  const out = [];
  // Split first: enc() drops line breaks, which would join the words either side.
  // A run of blank lines counts as one, so it can't add near-empty pages to a will.
  const lines = String(textIn == null ? '' : textIn).replace(/\r\n?/g, '\n').replace(/\n\s*\n/g, '\n\n').split('\n');
  for (const para of lines.map(enc)) {
    if (!para.trim()) { out.push(''); continue; }
    let cur = '';
    for (const word of para.split(/\s+/)) {
      const trial = cur ? `${cur} ${word}` : word;
      if (font.widthOfTextAtSize(trial, size) > maxW && cur) { out.push(cur); cur = word; } else cur = trial;
    }
    if (cur) out.push(cur);
  }
  return out;
}

async function newDoc(title) {
  const doc = await PDFDocument.create();
  doc.setTitle(enc(title)); doc.setProducer('HelloMaal'); doc.setCreator('HelloMaal');
  const fonts = {
    regular: await doc.embedFont(StandardFonts.TimesRoman),
    bold: await doc.embedFont(StandardFonts.TimesRomanBold),
    sans: await doc.embedFont(StandardFonts.Helvetica),
    sansBold: await doc.embedFont(StandardFonts.HelveticaBold),
  };
  const W = 595, H = 842, M = 64, maxW = W - M * 2;
  let page, y;
  const pages = [];
  const newPage = () => { page = doc.addPage([W, H]); pages.push(page); y = H - M; };
  newPage();
  const ensure = (h) => { if (y - h < M + 30) newPage(); };
  const w = {
    doc, fonts, get y() { return y; },
    text(s, { size = 11.5, font = fonts.regular, color = INK, gap = 5, indent = 0, after = 0 } = {}) {
      for (const line of wrap(s, font, size, maxW - indent)) {
        ensure(size + gap);
        page.drawText(line, { x: M + indent, y: y - size, size, font, color });
        y -= size + gap;
      }
      y -= after;
    },
    centre(s, { size = 20, font = fonts.regular, color = INK, after = 6 } = {}) {
      const t = enc(s); ensure(size + 8);
      page.drawText(t, { x: (W - font.widthOfTextAtSize(t, size)) / 2, y: y - size, size, font, color });
      y -= size + 8 + after;
    },
    space(h) { y -= h; },
    keep(h) { ensure(h); },
    rule() { ensure(14); page.drawLine({ start: { x: M, y: y - 6 }, end: { x: W - M, y: y - 6 }, thickness: 0.6, color: LINE }); y -= 16; },
    box(lines, { size = 10, font = fonts.sans } = {}) {
      const rows = lines.flatMap((l) => wrap(l, font, size, maxW - 24));
      const h = rows.length * (size + 4) + 20;
      ensure(h);
      page.drawRectangle({ x: M, y: y - h, width: maxW, height: h, color: TINT });
      let yy = y - 12;
      for (const r of rows) { page.drawText(r, { x: M + 12, y: yy - size, size, font, color: INK }); yy -= size + 4; }
      y -= h + 12;
    },
    signature(label) {
      ensure(58); y -= 34;
      page.drawLine({ start: { x: M, y }, end: { x: M + 250, y }, thickness: 0.7, color: INK });
      page.drawText(enc(label), { x: M, y: y - 13, size: 9, font: fonts.sans, color: MUTED });
      page.drawLine({ start: { x: M + 290, y }, end: { x: W - M, y }, thickness: 0.7, color: INK });
      page.drawText('Date', { x: M + 290, y: y - 13, size: 9, font: fonts.sans, color: MUTED });
      y -= 22;
    },
    table(rows, widths, { size = 10 } = {}) {
      for (const [i, row] of rows.entries()) {
        const font = i === 0 ? fonts.sansBold : fonts.sans;
        const cells = row.map((c, j) => wrap(c, font, size, widths[j] - 8));
        const h = Math.max(...cells.map((c) => c.length)) * (size + 3) + 8;
        ensure(h);
        let x = M;
        cells.forEach((lines, j) => {
          let yy = y - 4;
          for (const l of lines) { page.drawText(l, { x, y: yy - size, size, font, color: i === 0 ? MUTED : INK }); yy -= size + 3; }
          x += widths[j];
        });
        y -= h;
        page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.4, color: LINE });
      }
      y -= 8;
    },
    // `cover`: the first page is not printed with the rest, so it has no number or initials.
    finish({ footer, initials = false, cover = false }) {
      const numbered = cover ? pages.slice(1) : pages;
      const n = numbered.length;
      numbered.forEach((p, i) => {
        const f = enc(`${footer} · Page ${i + 1} of ${n}`);
        p.drawText(f, { x: M, y: 34, size: 8, font: fonts.sans, color: MUTED });
        if (initials) {
          const t = 'Initials:  ________   Witness:  ________   Witness:  ________';
          p.drawText(t, { x: W - M - fonts.sans.widthOfTextAtSize(t, 8), y: 34, size: 8, font: fonts.sans, color: MUTED });
        }
      });
      return doc.save();
    },
  };
  return w;
}

// The day in Sydney: the server runs in UTC, which is still yesterday there each morning.
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
const niceDate = (iso) => {
  if (!iso) return '';
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
};

function coverPage(w, { title, name, forWhom, islamic, stateName }) {
  w.text('HelloMaal · Estate planning', { size: 9, font: w.fonts.sansBold, color: MUTED, after: 14 });
  w.text(title, { size: 22, after: 4 });
  w.text(`Prepared for ${name} on ${niceDate(today())}`, { size: 10.5, font: w.fonts.sans, color: MUTED, after: 16 });
  w.text('Before you sign', { size: 13, font: w.fonts.sansBold, after: 4 });
  for (const [i, s] of [
    'Read every page. Make sure names, dates and wishes are right. If anything is wrong, change it in HelloMaal and download it again.',
    islamic ? 'Ask a lawyer to check it suits your situation, and a qualified scholar to review the Islamic parts.' : 'Ask a lawyer to check it suits your situation, especially if your family or assets are complex.',
    'Print it single-sided on plain A4 paper. Don’t staple anything to it or remove pages. Don’t print this cover page with it.',
    'Sign it in front of two adult witnesses who are present at the same time. They then sign in front of you and each other. A witness shouldn’t inherit under your will, and nor should their partner.',
    'Initial the bottom of every page, and have both witnesses initial it too. Use the same pen for every signature and write the date in full.',
    `Witnessing rules are set by state and territory law, so check what applies in ${stateName || 'your state or territory'}. You don’t need a Justice of the Peace to sign a will, but one can certify copies later.`,
    `Keep the signed original somewhere safe, tell ${forWhom} where it is, and upload a scan to your Vault in HelloMaal.`,
  ].entries()) w.text(`${i + 1}.  ${s}`, { size: 10.5, font: w.fonts.sans, indent: 0, after: 3 });
  w.space(10);
  w.box([LEGAL]);
  w.text(DISCLAIMER, { size: 8.5, font: w.fonts.sans, color: MUTED });
}

/** The will itself. */
async function willPdf(will, meta = {}) {
  const L = await lib();
  const data = will;
  const name = data.basics.legalName;
  const state = L.AU_STATES[data.basics.state] || 'Australia';
  const islamic = data.willType === 'islamic';
  const ex = L.personById(data, data.executors.executor);
  const bk = L.personById(data, data.executors.backup);
  const gd = L.personById(data, data.executors.guardian);
  const rel = (p) => (p && L.RELATIONSHIPS[p.relationship] && !L.RELATIONSHIPS[p.relationship].charity && p.relationship !== 'friend' && p.relationship !== 'relative'
    ? `my ${L.relLabel(p.relationship).toLowerCase()}, ` : '');
  const who = (p) => `${rel(p)}${L.fullName(p)}`;

  const w = await newDoc(`Will of ${name}`);
  coverPage(w, { title: 'Your will', name, forWhom: ex ? `${ex.firstName}, your executor,` : 'your executor', islamic, stateName: L.AU_STATES[data.basics.state] });

  // Start the will on a fresh page.
  w.space(2000);
  w.centre('Last will and testament', { size: 24 });
  w.centre(`of ${name}`, { size: 14, color: MUTED, after: 2 });
  if (data.basics.dob) w.centre(`born ${niceDate(data.basics.dob)}, of ${state}`, { size: 10.5, font: w.fonts.sans, color: MUTED, after: 14 });

  let n = 0;
  const clause = (heading, body) => {
    n += 1;
    w.text(`${n}.  ${heading}`, { size: 12, font: w.fonts.bold, after: 2 });
    for (const para of [].concat(body)) w.text(para, { indent: 18, after: 4 });
    w.space(4);
  };

  clause('Earlier wills', 'I revoke all earlier wills and codicils.');
  clause('Executor', `I appoint ${who(ex)} as executor and trustee of this will.${bk ? ` If ${ex.firstName} dies before me, or can’t or won’t act, I appoint ${who(bk)} as executor and trustee instead.` : ''}`);
  const kids = L.childrenOf(data);
  if (gd && kids.length) clause('Guardian', `If any of my children is under 18 when I die and has no surviving parent, I appoint ${who(gd)} as their guardian.`);

  const gifts = islamic ? [] : data.inherits.gifts;
  if (gifts.length) clause('Gifts', gifts.map((g) => `I give ${g.item} to ${who(L.personById(data, g.personId))}, if they survive me.`));

  const debts = 'after paying my debts, my funeral expenses and the costs of administering my estate';
  const shareLines = (list) => list.map((s) => `•  ${L.bpsText(s.bps)} to ${who(L.personById(data, s.personId))}`);
  const predeceased = data.inherits.ifPredeceased === 'children'
    ? 'If a person named above doesn’t survive me by 30 days but leaves children who do, those children take their parent’s share between them equally. Otherwise that share is added to the other shares, in proportion.'
    : 'If a person named above doesn’t survive me by 30 days, their share is added to the other shares, in proportion. If an organisation named above no longer exists, my executor may give its share to a similar charity.';
  if (islamic) {
    const bequests = data.islamic.bequests;
    const bqClause = n + 1;
    if (bequests.length) {
      clause('Bequest (wasiyyah)', [
        `I give the following, ${debts} (including any unpaid mahr), and together not more than one third of my estate:`,
        ...bequests.map((q) => `•  ${L.bpsText(q.bps)} of my estate to ${who(L.personById(data, q.personId))}.`),
        'If a bequest above is to someone who inherits under clause ' + (bqClause + 1) + ', it takes effect only if my other heirs agree after my death.',
      ]);
    }
    clause('My heirs', [
      `I direct my executor to distribute the rest of my estate${bequests.length ? ` (after the bequest in clause ${bqClause})` : `, ${debts} (including any unpaid mahr),`} among my heirs who survive me according to the Islamic law of inheritance (faraid), as it applies to my heirs at the date of my death.`,
      'The shares worked out from the relatives I recorded on ' + niceDate(data.islamic.recordedAt) + ' are in my Shares summary, for guidance only. I ask my executor to confirm the shares with a qualified Islamic scholar before distributing my estate.',
      'If this clause, or part of it, can’t take effect, I give the part affected to my heirs in the shares set out in my Shares summary.',
    ]);
  } else if (data.inherits.mode === 'partner' && L.partnerOf(data)) {
    const p = L.partnerOf(data);
    const gift = `I give the rest of my estate, ${debts}, to ${who(p)}, if ${p.firstName} survives me by 30 days.`;
    const without = `If ${p.firstName} doesn’t survive me by 30 days, I give it to`;
    if (L.backupTo(data) === 'children') {
      clause('The rest of my estate', [`${gift} ${without} those of my children who survive me by 30 days, in equal shares.`,
        ...(data.inherits.ifPredeceased === 'children' ? ['If a child of mine doesn’t survive me by 30 days but leaves children who do, those children take the share their parent would have taken, equally between them.'] : [])]);
    } else if (data.inherits.backup.length) {
      clause('The rest of my estate', [gift, `${without} the following people and organisations, in these shares:`, ...shareLines(data.inherits.backup), predeceased]);
    } else clause('The rest of my estate', gift);
  } else {
    const shares = data.inherits.shares;
    clause('The rest of my estate', [
      `I give the rest of my estate, ${debts}, to the following people and organisations, in these shares:`,
      ...shareLines(shares),
      predeceased,
    ]);
  }

  // Young beneficiaries: a share isn't handed to someone too young to manage it.
  const age = islamic ? 18 : data.inherits.trustAge;
  clause('Young beneficiaries', [
    `If anyone who takes a share of my estate${gifts.length ? ' or a gift' : ''} under this will is under ${age}, my executor is to hold it on trust for them until they reach ${age}.`,
    'Until then my executor may use the income and capital for their maintenance, education, advancement and benefit, and may pay it to their parent or guardian for that purpose.',
  ]);

  const ws = data.wishes;
  const wishes = [];
  if (ws.funeral && ws.funeral !== 'none') wishes.push(`I would like ${{ islamic_burial: 'an Islamic burial', burial: 'to be buried', cremation: 'to be cremated' }[ws.funeral]}.`);
  if (ws.funeralText) wishes.push(ws.funeralText);
  if (ws.organ === 'yes') wishes.push('I wish to donate my organs and tissue if I can.');
  if (ws.organ === 'no') wishes.push('I don’t wish to donate my organs or tissue.');
  if (ws.other) wishes.push(ws.other);
  if (wishes.length) clause('My wishes', [...wishes, 'These wishes guide my executor and family. They aren’t binding.']);

  w.space(10);
  w.keep(330); // keep the witnessing clause on the same page as the signatures
  w.text('Signed by the will-maker as their last will, in the presence of both of us, present at the same time, who at the will-maker’s request and in the presence of the will-maker and each other have signed below as witnesses.', { size: 10.5, after: 6 });
  w.signature(`Signature of ${name}`);
  for (const k of ['first', 'second']) {
    w.signature(`Signature of ${k} witness`);
    w.text(`Full name of ${k} witness: ____________________________________________`, { size: 10, font: w.fonts.sans, after: 2 });
    w.text('Address: _________________________________________________________', { size: 10, font: w.fonts.sans, after: 6 });
  }
  return w.finish({ footer: `Will of ${name}${meta.version ? ` · ${meta.version}` : ''}`, initials: true, cover: true });
}

/** Enduring power of attorney or enduring guardian: the appointment to copy onto the official form. */
async function powerPdf(will, kind) {
  const L = await lib();
  const name = will.basics.legalName;
  const state = L.AU_STATES[will.basics.state] || 'your state or territory';
  const attorney = kind === 'attorney';
  const p = L.personById(will, attorney ? will.executors.attorney : will.executors.enduringGuardian);
  const title = attorney ? 'Enduring power of attorney' : 'Enduring guardian';
  const w = await newDoc(`${title} · ${name}`);
  w.text('HelloMaal · Estate planning', { size: 9, font: w.fonts.sansBold, color: MUTED, after: 14 });
  w.text(title, { size: 22, after: 4 });
  w.text(`Your appointment, prepared for ${name} on ${niceDate(today())}`, { size: 10.5, font: w.fonts.sans, color: MUTED, after: 16 });
  w.box([
    `Each state and territory has its own official form for this, with its own witnessing rules. In ${state}, use the official form from the state’s public trustee or guardianship body, or ask a lawyer. Copy the details below onto that form. This page is not the form itself.`,
  ]);
  w.text(attorney
    ? 'An enduring power of attorney lets someone you trust make financial and legal decisions for you, and keeps working if you lose the capacity to make them yourself.'
    : 'An enduring guardian makes personal, lifestyle and health decisions for you if you can’t make them yourself. Some states call this an enduring power of attorney (personal or health) or an advance care directive.',
  { size: 11, after: 12 });
  w.table([
    ['Detail', 'Your answer'],
    ['You (the person appointing)', `${name}${will.basics.dob ? `, born ${niceDate(will.basics.dob)}` : ''}`],
    ['State or territory', state],
    [attorney ? 'Attorney' : 'Enduring guardian', p ? `${L.fullName(p)} (${L.relLabel(p.relationship) || 'person'})` : 'Not chosen'],
    ['Contact', p ? [p.email, p.mobile].filter(Boolean).join(' · ') || 'Not given' : ''],
  ], [200, 267]);
  w.text('Before you sign the official form', { size: 13, font: w.fonts.sansBold, after: 4 });
  for (const s of [
    `Ask ${p ? p.firstName : 'the person'} if they’re willing to act. They usually need to sign an acceptance on the form.`,
    'Check who can witness the form where you live. Some states need a lawyer, a Justice of the Peace or another qualified witness.',
    attorney ? 'Decide when the power starts (straight away, or only if you lose capacity) and any limits you want.' : 'Think about any directions you want to give, like health treatments you would or wouldn’t want.',
    'Keep the signed form safe and give a copy to the person you appointed. Upload a scan to your Vault.',
  ]) w.text(`•  ${s}`, { size: 10.5, font: w.fonts.sans, after: 3 });
  w.space(10);
  w.box([LEGAL]);
  w.text(DISCLAIMER, { size: 8.5, font: w.fonts.sans, color: MUTED });
  return w.finish({ footer: `${title} · ${name}` });
}

async function sharesRows(will) {
  const L = await lib();
  const F = await far();
  const r = L.faraidFor(will);
  const rows = [['Heir', 'Why', 'Share', 'Of estate']];
  for (const n of L.namedHeirs(will, r)) {
    rows.push([`${n.name}\n${n.line.label}`, n.line.reason, n.line.inherits ? n.line.display : '-', F.percentText(n.line.perPersonPercent)]);
  }
  return { r, rows, F, L };
}

/** Faraid shares summary. */
async function sharesPdf(will) {
  const { r, rows, L, F } = await sharesRows(will);
  const name = will.basics.legalName;
  const w = await newDoc(`Shares summary · ${name}`);
  w.text('HelloMaal · Estate planning', { size: 9, font: w.fonts.sansBold, color: MUTED, after: 14 });
  w.text('Shares summary', { size: 22, after: 4 });
  w.text(`Faraid shares for the relatives ${name} recorded on ${niceDate(will.islamic.recordedAt)}`, { size: 10.5, font: w.fonts.sans, color: MUTED, after: 14 });
  w.text('These shares apply to what’s left after funeral and burial costs, debts (including any unpaid mahr) and the bequest. They are worked out from the relatives alive today and change if your family changes. A qualified scholar should confirm them.', { size: 11, after: 10 });
  w.table(rows, [130, 217, 60, 60]);
  const bt = L.bequestTotal(will);
  if (bt) {
    w.text(`Bequest: ${L.bpsText(bt)} of the estate`, { size: 12, font: w.fonts.bold, after: 4 });
    w.table([['To', 'Share'], ...will.islamic.bequests.map((q) => [L.fullName(L.personById(will, q.personId)), L.bpsText(q.bps)])], [367, 100]);
  }
  if (r.unallocated.n) w.text(`Not covered by fixed shares: ${F.fractionText(r.unallocated)} (${F.percentText(r.unallocatedPercent)}).`, { size: 11, after: 6 });
  const notes = [...r.notes, ...r.scholarNotes];
  if (will.islamic.expected) notes.push('A child is expected. An unborn child counts as an heir, so the shares change once the child is born. Your executor should hold back enough for the child’s share until then.');
  if (notes.length) { w.text('Notes', { size: 13, font: w.fonts.sansBold, after: 4 }); for (const s of notes) w.text(`•  ${s}`, { size: 10.5, font: w.fonts.sans, after: 3 }); }
  w.space(8);
  w.box(['These shares are an example worked out from your answers, not a religious ruling. Schools of thought differ on some cases. Ask a qualified scholar to review them before you sign.', LEGAL]);
  w.text(DISCLAIMER, { size: 8.5, font: w.fonts.sans, color: MUTED });
  return w.finish({ footer: `Shares summary · ${name}` });
}

/** Everything a scholar needs to check an Islamic will. */
async function scholarPdf(will) {
  const { r, rows, L, F } = await sharesRows(will);
  const name = will.basics.legalName;
  const w = await newDoc(`Scholar review pack · ${name}`);
  w.text('HelloMaal · Estate planning', { size: 9, font: w.fonts.sansBold, color: MUTED, after: 14 });
  w.text('Scholar review pack', { size: 22, after: 4 });
  w.text(`For ${name}, ${will.basics.sex === 'f' ? 'a woman' : 'a man'} living in ${L.AU_STATES[will.basics.state] || 'Australia'}`, { size: 10.5, font: w.fonts.sans, color: MUTED, after: 14 });
  w.text('Thank you for reviewing this Islamic will. It lists the surviving relatives recorded, the faraid shares worked out from them, and the bequest. Please note anything you would change in the space at the end.', { size: 11, after: 10 });
  w.text('1. Surviving relatives', { size: 13, font: w.fonts.sansBold, after: 4 });
  const recorded = L.recordedHeirs(will).map(([h, n]) => [h.plural, String(n)]);
  w.table([['Relative', 'Number'], ...(recorded.length ? recorded : [['None recorded', '0']])], [367, 100]);
  w.text(`Recorded on ${niceDate(will.islamic.recordedAt)}. Only relatives who are Muslim and alive were counted.${will.islamic.expected ? ' A child is expected.' : ''}`, { size: 10, font: w.fonts.sans, color: MUTED, after: 10 });
  w.text('2. Shares', { size: 13, font: w.fonts.sansBold, after: 4 });
  w.table(rows, [130, 217, 60, 60]);
  w.text(`Method: fixed shares after blocking, then the nearest male relatives as residuaries; ‘awl if fixed shares exceed the estate; radd to heirs other than a spouse. Where schools differ, the Hanafi view is used.${r.awl ? ' ‘Awl applies here.' : ''}${r.radd ? ' Radd applies here.' : ''}`, { size: 10, font: w.fonts.sans, color: MUTED, after: 10 });
  w.text('3. Bequest (wasiyyah)', { size: 13, font: w.fonts.sansBold, after: 4 });
  const bq = will.islamic.bequests;
  w.table([['To', 'Share'], ...(bq.length ? bq.map((q) => { const p = L.personById(will, q.personId); return [`${L.fullName(p)} (${L.relLabel(p.relationship)}${p.muslim === 'no' ? ', not Muslim' : ''})`, L.bpsText(q.bps)]; }) : [['No bequest', '-']])], [367, 100]);
  w.text('4. Order of payment', { size: 13, font: w.fonts.sansBold, after: 4 });
  for (const s of ['Funeral and burial costs', 'Debts, including any unpaid mahr', 'The bequest, up to one third of what’s left', 'Fixed shares for the heirs (faraid), then any remainder']) w.text(`•  ${s}`, { size: 10.5, font: w.fonts.sans, after: 2 });
  const notes = [...r.notes, ...r.scholarNotes];
  if (notes.length) { w.space(6); w.text('5. Notes', { size: 13, font: w.fonts.sansBold, after: 4 }); for (const s of notes) w.text(`•  ${s}`, { size: 10.5, font: w.fonts.sans, after: 3 }); }
  w.space(10);
  w.text('Scholar’s comments', { size: 13, font: w.fonts.sansBold, after: 6 });
  for (let i = 0; i < 6; i += 1) w.rule();
  w.signature('Scholar’s name and signature');
  w.box([LEGAL]);
  w.text(DISCLAIMER, { size: 8.5, font: w.fonts.sans, color: MUTED });
  return w.finish({ footer: `Scholar review pack · ${name}` });
}

/** What the member owns, so their executor knows where to look. Not part of the will. */
async function assetsPdf(will) {
  const L = await lib();
  const name = will.basics.legalName;
  const w = await newDoc(`Asset list · ${name}`);
  w.text('HelloMaal · Estate planning', { size: 9, font: w.fonts.sansBold, color: MUTED, after: 14 });
  w.text('Asset list', { size: 22, after: 4 });
  w.text(`Prepared for ${name} on ${niceDate(today())}`, { size: 10.5, font: w.fonts.sans, color: MUTED, after: 14 });
  w.text('This list helps your executor find what you own. It isn’t part of your will and doesn’t change who inherits. Keep it with your will, and don’t staple it to the will.', { size: 11, after: 10 });
  const held = (a) => (a.kind === 'super' ? 'Paid by your fund, not by your will' : a.joint ? 'Owned jointly, so it usually passes to the other owner' : 'Covered by your will');
  w.table([['What', 'Type', 'Details', 'What happens to it'], ...will.assets.map((a) => [a.label, L.ASSET_KINDS[a.kind], a.note || '-', held(a)])], [135, 85, 125, 122]);
  w.box([LEGAL]);
  w.text(DISCLAIMER, { size: 8.5, font: w.fonts.sans, color: MUTED });
  return w.finish({ footer: `Asset list · ${name}` });
}

async function renderDocument(key, will, meta) {
  if (key === 'will') return willPdf(will, meta);
  if (key === 'attorney' || key === 'guardian') return powerPdf(will, key);
  if (key === 'shares') return sharesPdf(will);
  if (key === 'scholar') return scholarPdf(will);
  if (key === 'assets') return assetsPdf(will);
  throw new Error('unknown document');
}

module.exports = { renderDocument, enc, _test: { wrap } };
