'use strict';
// lib/listings.js — which share market a symbol belongs to, and a directory of
// widely held ASX listings. PURE, no I/O. Tested in test/listings.test.js.
//
// A symbol ending '.AX' is an ASX listing priced in AUD; a bare symbol is a US
// listing priced in USD. The same letters are often two companies: CSL.AX is
// CSL and CSL is Carlisle Companies, so the two are never treated as one
// unless they are listed in DUAL_LISTED.
//
// The directory gives a name and sector when the market data plan has no ASX
// cover, and flags tickers whose letters are a different company in the US. It
// isn't every ASX listing: add one when a member holds it. It is for lookup only, not a recommendation. Checked against the
// S&P/ASX 200 list of April 2026; edit it when a company changes its name.

const S = {
  fin: 'Financials', mat: 'Materials', hc: 'Health Care', cd: 'Consumer Discretionary', cs: 'Consumer Staples',
  en: 'Energy', ut: 'Utilities', ind: 'Industrials', it: 'Information Technology', re: 'Real Estate', com: 'Communication Services',
};

const COMPANIES = {
  fin: { CBA: 'Commonwealth Bank of Australia', WBC: 'Westpac', NAB: 'National Australia Bank', ANZ: 'ANZ Group', MQG: 'Macquarie Group', QBE: 'QBE Insurance', IAG: 'Insurance Australia Group', SUN: 'Suncorp Group', SOL: 'Soul Patts', MPL: 'Medibank Private', XYZ: 'Block', ASX: 'ASX', AMP: 'AMP', BEN: 'Bendigo and Adelaide Bank', BOQ: 'Bank of Queensland', CGF: 'Challenger', HUB: 'HUB24', NWL: 'Netwealth', PNI: 'Pinnacle Investment Management', SDF: 'Steadfast Group', AUB: 'AUB Group', NHF: 'nib holdings', ZIP: 'Zip Co' },
  mat: { BHP: 'BHP Group', FMG: 'Fortescue', RIO: 'Rio Tinto', NST: 'Northern Star Resources', EVN: 'Evolution Mining', S32: 'South32', LYC: 'Lynas Rare Earths', PLS: 'PLS Group', NEM: 'Newmont', JHX: 'James Hardie', AMC: 'Amcor', MIN: 'Mineral Resources', IGO: 'IGO', ILU: 'Iluka Resources', SFR: 'Sandfire Resources', PRU: 'Perseus Mining', RRL: 'Regis Resources', GMD: 'Genesis Minerals', BSL: 'BlueScope Steel', ORI: 'Orica', DNL: 'Dyno Nobel', LTR: 'Liontown' },
  hc: { CSL: 'CSL', SIG: 'Sigma Healthcare', RMD: 'ResMed', FPH: 'Fisher & Paykel Healthcare', PME: 'Pro Medicus', COH: 'Cochlear', SHL: 'Sonic Healthcare', RHC: 'Ramsay Health Care', TLX: 'Telix Pharmaceuticals', ANN: 'Ansell', NAN: 'Nanosonics', MSB: 'Mesoblast', PNV: 'PolyNovo' },
  cd: { WES: 'Wesfarmers', ALL: 'Aristocrat Leisure', TLC: 'The Lottery Corporation', LNW: 'Light & Wonder', JBH: 'JB Hi-Fi', APE: 'Eagers Automotive', HVN: 'Harvey Norman', BRG: 'Breville Group', SUL: 'Super Retail Group', DMP: 'Domino’s Pizza Enterprises', FLT: 'Flight Centre', LOV: 'Lovisa', TPW: 'Temple & Webster', PMV: 'Premier Investments', ARB: 'ARB Corporation' },
  cs: { WOW: 'Woolworths Group', COL: 'Coles Group', A2M: 'a2 Milk Company', EDV: 'Endeavour Group', MTS: 'Metcash', TWE: 'Treasury Wine Estates', BGA: 'Bega Cheese' },
  en: { WDS: 'Woodside Energy', STO: 'Santos', ALD: 'Ampol', WHC: 'Whitehaven Coal', WOR: 'Worley', PDN: 'Paladin Energy', NHC: 'New Hope', VEA: 'Viva Energy', BPT: 'Beach Energy', KAR: 'Karoon Energy', BOE: 'Boss Energy', YAL: 'Yancoal' },
  ut: { ORG: 'Origin Energy', APA: 'APA Group', AGL: 'AGL Energy' },
  ind: { TCL: 'Transurban', BXB: 'Brambles', SGH: 'SGH', QAN: 'Qantas Airways', AIA: 'Auckland International Airport', ALQ: 'ALS', QUB: 'Qube Holdings', REH: 'Reece', AZJ: 'Aurizon', ALX: 'Atlas Arteria', CWY: 'Cleanaway', DOW: 'Downer', VNT: 'Ventia', MND: 'Monadelphous', RWC: 'Reliance Worldwide', DRO: 'DroneShield' },
  it: { CPU: 'Computershare', WTC: 'WiseTech Global', XRO: 'Xero', TNE: 'TechnologyOne', NXT: 'NEXTDC', CDA: 'Codan', 360: 'Life360', MP1: 'Megaport' },
  re: { GMG: 'Goodman Group', SCG: 'Scentre Group', VCX: 'Vicinity Centres', SGP: 'Stockland', CHC: 'Charter Hall', GPT: 'GPT Group', MGR: 'Mirvac', DXS: 'Dexus', NSR: 'National Storage REIT', BWP: 'BWP Trust', LLC: 'Lendlease', HMC: 'HMC Capital', RGN: 'Region Group', ARF: 'Arena REIT', INA: 'Ingenia Communities' },
  com: { TLS: 'Telstra Group', REA: 'REA Group', CAR: 'CAR Group', TPG: 'TPG Telecom', SEK: 'SEEK', NWS: 'News Corp' },
};

const ETFS = {
  VAS: 'Vanguard Australian Shares Index ETF', VGS: 'Vanguard MSCI Index International Shares ETF', VTS: 'Vanguard US Total Market Shares Index ETF',
  VEU: 'Vanguard All-World ex-US Shares Index ETF', VHY: 'Vanguard Australian Shares High Yield ETF', VDHG: 'Vanguard Diversified High Growth Index ETF',
  A200: 'Betashares Australia 200 ETF', NDQ: 'Betashares Nasdaq 100 ETF', DHHF: 'Betashares Diversified All Growth ETF', ETHI: 'Betashares Global Sustainability Leaders ETF',
  IVV: 'iShares S&P 500 ETF', IOZ: 'iShares Core S&P/ASX 200 ETF', STW: 'SPDR S&P/ASX 200 ETF', QUAL: 'VanEck MSCI International Quality ETF',
};

const ASX_LISTINGS = Object.freeze([
  ...Object.entries(COMPANIES).flatMap(([s, list]) => Object.entries(list).map(([t, name]) => ({ symbol: `${t}.AX`, name, kind: 'stock', sector: S[s] }))),
  ...Object.entries(ETFS).map(([t, name]) => ({ symbol: `${t}.AX`, name, kind: 'etf', sector: null })),
]);
const BY_SYMBOL = new Map(ASX_LISTINGS.map((l) => [l.symbol, l]));

// The same company under the same letters on the ASX and a US exchange.
const DUAL_LISTED = new Set(['BHP', 'RIO', 'JHX', 'RMD', 'NEM', 'NWS', 'WDS', 'XYZ', 'TLX']);

const upper = (s) => String(s || '').trim().toUpperCase();

/** 'asx:bhp', 'BHP.ASX' → 'BHP.AX'; 'NASDAQ:AAPL' → 'AAPL'; anything else upper-cased. */
function canonical(symbol) {
  const s = upper(symbol).replace(/\.ASX$/, '.AX');
  if (s.startsWith('ASX:')) return `${s.slice(4).replace(/\.AX$/, '')}.AX`;
  return s.replace(/^(NYSE|NASDAQ|ARCA):/, '');
}

/**
 * 'ASX' | 'US' | null. US class shares keep their dot (BRK.B); any other
 * suffix is an exchange HelloMaal doesn't cover (BHP.L), and a colon is a coin.
 */
function marketOf(symbol) {
  const s = canonical(symbol);
  if (!s || s.includes(':')) return null;
  if (s.endsWith('.AX')) return 'ASX';
  return !s.includes('.') || /^[A-Z]{1,5}\.[AB]$/.test(s) ? 'US' : null;
}

const asxListing = (symbol) => BY_SYMBOL.get(canonical(symbol)) || null;

/** A bare ticker that belongs to a different company on the ASX, so on its own it doesn't say which is meant. */
function ambiguousTicker(symbol) {
  const s = canonical(symbol);
  return !s.includes('.') && BY_SYMBOL.has(`${s}.AX`);
}

/** The listings that are the same company as `symbol`, itself first. */
function sameCompany(symbol) {
  const s = canonical(symbol);
  const bare = s.replace(/\.AX$/, '');
  if (!DUAL_LISTED.has(bare)) return [s];
  return s === bare ? [s, `${s}.AX`] : [s, bare];
}

/**
 * Which listing a ticker in someone's question means: 'ASX', 'US' or null when
 * the letters are two companies and the text doesn't say which. 'ASX:CSL',
 * 'CSL.AX', the ASX company's name or a mention of the ASX settle it one way;
 * 'NYSE:CSL', a US exchange or US dollars the other. No figure should be shown
 * for null: it could be the wrong company's.
 */
function marketMeant(ticker, question) {
  // Radar tickers can be typed by a member, and they go into a pattern below.
  if (!/^[A-Z0-9]{1,6}$/.test(String(ticker))) return marketOf(ticker);
  const q = String(question || '').slice(0, 5000);
  if (new RegExp(`\\b(NYSE|NASDAQ):\\s?${ticker}\\b`, 'i').test(q)) return 'US';
  if (new RegExp(`\\bASX:\\s?${ticker}\\b|\\b${ticker}\\.AX\\b`, 'i').test(q)) return 'ASX';
  if (!ambiguousTicker(ticker) || DUAL_LISTED.has(ticker)) return 'US';
  const { name } = asxListing(`${ticker}.AX`);
  const named = name !== ticker && q.includes(shortName(name));
  const asx = named || /\bASX\b|\bA\$/.test(q);
  const us = /\b(NYSE|NASDAQ|Nasdaq|Wall Street|USD)\b|\bUS\$/.test(q);
  return asx === us ? null : asx ? 'ASX' : 'US';
}

/** 'Woolworths Group' → 'Woolworths': how a company is usually written. */
function shortName(name) {
  return name.replace(/ (Group|Holdings|Energy|Resources|of Australia)$/, '');
}

/** ASX directory search: exact ticker, then ticker prefix, name prefix, a later word in the name. */
function searchAsx(query, limit = 8) {
  const q = String(query || '').trim().toLowerCase().replace(/^asx:/, '').replace(/\.ax$/, '');
  if (!q) return [];
  const score = (l) => {
    const t = l.symbol.slice(0, -3).toLowerCase();
    const n = l.name.toLowerCase();
    return t === q ? 0 : t.startsWith(q) ? 1 : n.startsWith(q) ? 2 : q.length > 2 && n.includes(` ${q}`) ? 3 : -1;
  };
  return ASX_LISTINGS.map((l) => ({ l, s: score(l) })).filter((x) => x.s >= 0).sort((a, b) => a.s - b.s).slice(0, limit).map((x) => x.l);
}

/**
 * One result list from both markets, so neither crowds the other out. Rows
 * need a `symbol`. An exact ticker match leads, then the markets take turns;
 * other exchanges only fill what is left.
 */
function mixMarkets(rows, query, limit = 8) {
  const seen = new Set();
  const list = (rows || []).filter((r) => r && r.symbol && !seen.has(canonical(r.symbol)) && seen.add(canonical(r.symbol)));
  const q = canonical(query);
  const exact = (r) => { const s = canonical(r.symbol); return s === q || s === `${q}.AX`; };
  const side = (m) => { const l = list.filter((r) => marketOf(r.symbol) === m); return [...l.filter(exact), ...l.filter((r) => !exact(r))]; };
  const [asx, us] = [side('ASX'), side('US')];
  // A US ticker typed in full goes above ASX names that only contain it.
  const [first, second] = us[0] && exact(us[0]) && !(asx[0] && exact(asx[0])) ? [us, asx] : [asx, us];
  const out = [];
  for (let i = 0; i < Math.max(first.length, second.length); i++) out.push(...[first[i], second[i]].filter(Boolean));
  return [...out, ...list.filter((r) => marketOf(r.symbol) === null)].slice(0, limit);
}

module.exports = { ASX_LISTINGS, DUAL_LISTED, canonical, marketOf, asxListing, ambiguousTicker, sameCompany, marketMeant, shortName, searchAsx, mixMarkets };
