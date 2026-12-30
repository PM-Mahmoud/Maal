'use strict';
// Static-preview mocks for the Market watch part (HEL-146–149). Realistic,
// local-only figures for design review; never shown in production.
const express = require('express');
const mw = require('../../lib/market-watch');
const { asxListing, searchAsx, mixMarkets } = require('../../lib/listings');

const NAMES = {
  BHP: ['BHP Group', 'bhp.com', 'NYSE'], NVDA: ['NVIDIA Corp', 'nvidia.com', 'NASDAQ'], AAPL: ['Apple Inc', 'apple.com', 'NASDAQ'],
  MSFT: ['Microsoft Corp', 'microsoft.com', 'NASDAQ'], TSLA: ['Tesla Inc', 'tesla.com', 'NASDAQ'], AMZN: ['Amazon.com Inc', 'amazon.com', 'NASDAQ'],
  CRM: ['Salesforce Inc', 'salesforce.com', 'NYSE'], COST: ['Costco Wholesale', 'costco.com', 'NASDAQ'], AVGO: ['Broadcom Inc', 'broadcom.com', 'NASDAQ'],
  ORCL: ['Oracle Corp', 'oracle.com', 'NYSE'], ADBE: ['Adobe Inc', 'adobe.com', 'NASDAQ'], LULU: ['Lululemon Athletica', 'lululemon.com', 'NASDAQ'],
  DG: ['Dollar General', 'dollargeneral.com', 'NYSE'], KR: ['Kroger Co', 'kroger.com', 'NYSE'], MDB: ['MongoDB Inc', 'mongodb.com', 'NASDAQ'],
  SNOW: ['Snowflake Inc', 'snowflake.com', 'NYSE'], DOCU: ['DocuSign Inc', 'docusign.com', 'NASDAQ'], GIS: ['General Mills', 'generalmills.com', 'NYSE'],
  FDX: ['FedEx Corp', 'fedex.com', 'NYSE'], MU: ['Micron Technology', 'micron.com', 'NASDAQ'], NKE: ['Nike Inc', 'nike.com', 'NYSE'],
};
const PRICES = { BHP: [54.12, 1.24], NVDA: [177.19, 4.17], AAPL: [264.18, 3.21], MSFT: [512.4, -0.84], TSLA: [348.9, -2.31], AMZN: [231.05, 0.62] };

function profile(sym) {
  const n = NAMES[sym];
  if (asxListing(sym)) return { name: asxListing(sym).name, exchange: 'ASX' };
  return n ? { name: n[0], exchange: n[2] } : { name: sym, exchange: null };
}
function row(sym, starred) {
  // As on the free data plan: no ASX prices.
  if (asxListing(sym)) return { symbol: sym, ...profile(sym), currency: 'AUD', price: null, change: null, changePercent: null, starred };
  const [price, pct] = PRICES[sym] || [100, 0.5];
  const p = profile(sym);
  return { symbol: sym, name: p.name, exchange: p.exchange, currency: 'USD', price, change: +(price * pct / 100).toFixed(2), changePercent: pct, starred };
}
function walk(n, start, drift, seed) {
  let v = start; let s = seed;
  return Array.from({ length: n }, () => { s = (s * 9301 + 49297) % 233280; v *= 1 + drift + ((s / 233280) - 0.5) * 0.02; return +v.toFixed(4); });
}

module.exports = function register(app) {
  const watch = ['NVDA', 'AAPL'];
  const today = () => mw.sydneyParts(new Date()).date;

  // The existing brief endpoint (routes/briefs.js) — Market recap + Markets at a glance.
  app.get('/api/v1/briefs/market-brief', (_req, res) => res.json({
    date: today(),
    headline: 'Miners lift Australian shares as iron ore firms',
    story: [
      'Australian shares rose in the latest session as iron ore prices firmed, lifting the big miners, while US shares were mixed after a strong run in technology stocks earlier in the week.',
      'The Australian dollar edged higher against the US dollar on the latest reference rate.',
    ],
    outlook: 'Markets are watching this week’s Australian GDP figures and the Reserve Bank’s next cash rate decision for signs of how quickly inflation is easing.',
    lookingAhead: [
      { date: 'Wednesday 3 December', title: 'Australian GDP (September quarter)', body: 'The ABS releases economic growth figures, a key input for the RBA’s outlook.' },
      { date: 'Tuesday 9 December', title: 'RBA cash rate decision', body: 'The Reserve Bank’s final meeting of the year.' },
    ],
    indices: [
      { symbol: 'EWA', label: 'Australian shares', sub: 'EWA · MSCI Australia ETF proxy', price: 26.41, changePercent: 0.84, series: walk(22, 25.6, 0.0015, 3) },
      { symbol: 'SPY', label: 'US shares (S&P 500)', sub: 'SPY · S&P 500 ETF proxy', price: 684.12, changePercent: -0.43, series: walk(22, 690, -0.0004, 7) },
      { symbol: 'QQQ', label: 'US tech (Nasdaq 100)', sub: 'QQQ · Nasdaq 100 ETF proxy', price: 612.3, changePercent: 0.92, series: walk(22, 598, 0.001, 11) },
    ],
    aud: { rate: 0.6542, changePercent: 0.21, series: walk(22, 0.648, 0.0003, 5), asOf: today() },
    sources: ['ASX closes higher on miners', 'Banks slip before the RBA meets', 'Retail sales rise in November'].flatMap((title, i) => [
      { title, url: `https://example.com/au${i}`, source: 'Example News', market: 'AU' },
      { title: ['Wall Street mixed as tech stocks rally', 'S&P 500 ends a five-day run', 'US jobs figures due on Friday'][i], url: `https://example.com/us${i}`, source: 'Example Wire', market: 'US' },
    ]),
    ai: true,
    available: true,
    generatedAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
  }));

  app.get('/api/v1/market-watch/status', (_req, res) => res.json({ ...mw.asxStatus(new Date()), timezone: mw.TZ, us: mw.usStatus(new Date()) }));

  app.get('/api/v1/market-watch/sectors', (_req, res) => {
    const pct = [1.42, 1.18, 0.86, 0.71, 0.52, 0.33, 0.12, -0.24, -0.58, -0.91, -1.37];
    const names = ['Energy', 'Materials', 'Utilities', 'Real Estate', 'Consumer Staples', 'Industrials', 'Health Care', 'Communications', 'Consumer Disc.', 'Technology', 'Financials'];
    res.json({ available: true, source: 'US-listed sector ETF proxies (S&P 500 sectors)', sectors: mw.sectorBars(names.map((name, i) => ({ name, symbol: name, changePercent: pct[i] }))) });
  });

  app.get('/api/v1/market-watch/crypto', (_req, res) => res.json({
    available: true, audUsd: 0.6542,
    coins: [
      { symbol: 'BTC', name: 'Bitcoin', priceAud: mw.usdToAud(91250.4, 0.6542), changePercent: 2.14 },
      { symbol: 'ETH', name: 'Ethereum', priceAud: mw.usdToAud(3025.8, 0.6542), changePercent: -1.08 },
      { symbol: 'XRP', name: 'XRP', priceAud: mw.usdToAud(2.04, 0.6542), changePercent: 3.71 },
      { symbol: 'SOL', name: 'Solana', priceAud: mw.usdToAud(138.6, 0.6542), changePercent: 0.47 },
    ],
  }));

  app.get('/api/v1/market-watch/search', (req, res) => {
    const q = String(req.query.q || '').trim().toUpperCase();
    const results = Object.entries(NAMES)
      .filter(([s, [n]]) => q && (s.startsWith(q) || n.toUpperCase().includes(q)))
      .map(([symbol, [name]]) => ({ symbol, name, type: 'Stock' }));
    const asx = searchAsx(q).map((l) => ({ symbol: l.symbol, name: l.name, type: l.kind === 'etf' ? 'ETF' : 'Stock' }));
    res.json({ results: [...mw.searchCoins(q), ...mixMarkets([...asx, ...results], q)] });
  });

  app.get('/api/v1/market-watch/watchlist', (_req, res) => res.json({
    items: watch.map((s) => row(s, true)),
    suggestions: ['BHP', 'NVDA', 'AAPL', 'MSFT', 'TSLA'].filter((s) => !watch.includes(s)).map((s) => row(s, false)),
  }));
  app.post('/api/v1/market-watch/watchlist', express.json(), (req, res) => {
    const sym = mw.cleanSymbol((req.body && req.body.symbol) || '');
    if (!sym) return res.status(400).json({ error: 'Enter a valid ticker.' });
    if (!watch.includes(sym)) watch.push(sym);
    res.status(201).json({ ok: true, symbol: sym });
  });
  app.delete('/api/v1/market-watch/watchlist/:symbol', (req, res) => {
    const i = watch.indexOf(String(req.params.symbol).toUpperCase());
    if (i >= 0) watch.splice(i, 1);
    res.json({ ok: true });
  });

  const syms = Object.keys(NAMES);
  function calendar(start, days) {
    const rows = [];
    for (let d = 0; d < days; d++) {
      const date = mw.addDays(start, d);
      const w = new Date(date + 'T12:00:00Z').getUTCDay();
      if (w === 0 || w === 6) continue;
      const count = 18 + ((d * 37) % 120);
      for (let i = 0; i < count; i++) {
        const sym = i < 3 ? syms[(d * 3 + i) % syms.length] : `X${d}${i}`;
        rows.push({ symbol: sym, date, revenueEstimate: i < 3 ? 1e9 * (3 - i) : 1000 - i });
      }
    }
    return rows;
  }
  app.get('/api/v1/market-watch/earnings', (req, res) => {
    const start = mw.weekStart(mw.parseIso(String(req.query.start || '')) ? String(req.query.start) : today());
    const days = mw.earningsWeek(calendar(start, 14), start, { mine: ['BHP.AX', ...watch], perDay: 2, days: 14 })
      .map((d) => ({ ...d, items: d.items.map((i) => ({ ...i, ...(NAMES[i.symbol] ? profile(i.symbol) : { name: null }) })) }));
    res.json({ start, end: mw.addDays(start, 13), today: today(), available: true, days, season: mw.reportingSeason(today()) });
  });
  app.get('/api/v1/market-watch/earnings/day', (req, res) => {
    const date = String(req.query.date || '');
    const [day] = mw.earningsWeek(calendar(date, 1), date, { mine: watch, perDay: 100, days: 1 });
    res.json({ date, total: day.total, items: day.items.map((i) => ({ ...i, ...(NAMES[i.symbol] ? profile(i.symbol) : { name: null }) })) });
  });

  app.get('/api/v1/market-watch/holding/:symbol', (req, res) => {
    const sym = String(req.params.symbol).toUpperCase();
    const r = row(sym, watch.includes(sym));
    const p = profile(sym);
    if (asxListing(sym)) {
      return res.json({
        symbol: sym, available: true, quote: null, metrics: null, position: null, watchlisted: watch.includes(sym),
        profile: { ...p, industry: asxListing(sym).sector, country: null, currency: 'AUD', marketCap: null, weburl: null, ipo: null },
        news: [{ headline: `${p.name} reports its half-year result`, source: 'Example News', url: 'https://example.com/n3', datetime: new Date(Date.now() - 9 * 3600e3).toISOString() }],
      });
    }
    res.json({
      symbol: sym, available: true,
      profile: { ...p, industry: sym === 'BHP' ? 'Metals & Mining' : 'Technology', country: sym === 'BHP' ? 'AU' : 'US', currency: 'USD', marketCap: 137420, weburl: NAMES[sym] ? `https://www.${NAMES[sym][1]}/` : null, ipo: '1987-07-28' },
      quote: { symbol: sym, price: r.price, change: r.change, percent: r.changePercent, high: +(r.price * 1.012).toFixed(2), low: +(r.price * 0.986).toFixed(2), prevClose: +(r.price - r.change).toFixed(2) },
      metrics: { high52: +(r.price * 1.18).toFixed(2), low52: +(r.price * 0.71).toFixed(2), peTTM: 18.4, dividendYield: sym === 'BHP' ? 4.9 : 0.4, beta: 1.08 },
      news: [
        { headline: `${p.name} shares move after quarterly update`, source: 'Example Wire', url: 'https://example.com/n1', datetime: new Date(Date.now() - 5 * 3600e3).toISOString() },
        { headline: `What analysts are watching at ${p.name}`, source: 'Example Markets', url: 'https://example.com/n2', datetime: new Date(Date.now() - 30 * 3600e3).toISOString() },
      ],
      position: sym === 'BHP' ? mw.positionSummary([{ units: '120', value: '5480', cost_basis: '4920' }]) : null,
      watchlisted: watch.includes(sym),
    });
  });
  app.get('/api/v1/market-watch/holding/:symbol/history', (req, res) => {
    const range = mw.RANGES.includes(req.query.range) ? req.query.range : '1M';
    const n = { '1W': 5, '1M': 22, '3M': 64, '6M': 126, YTD: 230, '1Y': 252 }[range];
    const sym = String(req.params.symbol).toUpperCase();
    if (asxListing(sym)) return res.json({ symbol: sym, range, points: [], change: null, changePercent: null });
    const end = (PRICES[sym] || [100])[0];
    const series = walk(n, end * 0.9, 0.0008, sym.length * 13);
    const scale = end / series[series.length - 1];
    const points = series.map((c, i) => ({ date: mw.addDays(today(), i - n + 1), close: +(c * scale).toFixed(2) }));
    res.json({ symbol: sym, range, points, ...mw.seriesChange(points) });
  });
};
