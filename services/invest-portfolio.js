'use strict';
// services/invest-portfolio.js — assembles the Invest overview, holdings and
// benchmark payloads (redesign session 3) from the database layer and market
// data. Dependencies are injected so test/invest-portfolio.test.js can run it
// deterministically without a database or network.

const R = require('../lib/invest-returns');
const H = require('../lib/invest-holdings');

function todayIso(now) {
  // Sydney calendar date: snapshots and ranges are AU days.
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return parts; // en-CA formats as YYYY-MM-DD
}

function createInvestService({ db, market, riskProfile, now = () => new Date() }) {
  async function loadInputs(userId, withMetrics) {
    const rows = await db.listHoldingRows(userId);
    const keys = rows.map((r) => ({ symbol: H.symbolOf(r), kind: R.assetClass(r.kind) }));
    const [quotes, metrics] = await Promise.all([
      market.getQuotesFor(keys).catch(() => ({})),
      withMetrics ? market.getMetricsFor(keys).catch(() => ({})) : Promise.resolve({}),
    ]);
    return { rows, quotes, metrics };
  }

  async function loadHoldings(userId, { live = false, withMetrics = false } = {}) {
    const { rows, quotes, metrics } = await loadInputs(userId, withMetrics);
    return H.buildHoldings(rows, { quotes, metrics, live });
  }

  /** Net-worth snapshot key of each investments row: { id: key }. */
  async function snapshotKeys(rows) {
    const { buildHomeAccounts } = await import('../shared/home-accounts.mjs');
    return Object.fromEntries(buildHomeAccounts({ investments: rows }).map((a) => [a.id.replace('investment:', ''), a.historyKey]));
  }

  /** Per-holding values by day for the range (see R.portfolioGrowth); {} when none are recorded. */
  async function holdingHistory(userId, keys, days) {
    if (!db.listInvestAccountSeries) return {};
    const references = Object.values(keys).filter((k) => !k.startsWith('investment:'));
    return db.listInvestAccountSeries(userId, references, days);
  }

  async function overview(userId, { range = '1M', live = false } = {}) {
    if (!R.RANGES.includes(range)) range = '1M';
    const at = now();
    const today = todayIso(at);
    const inputs = await loadInputs(userId, false);
    const holdings = H.buildHoldings(inputs.rows, { quotes: inputs.quotes, live });
    const sum = (list) => Math.round(list.reduce((a, h) => a + h.value, 0) * 100) / 100;
    const total = sum(holdings);
    const storedTotal = live ? sum(H.buildHoldings(inputs.rows, { quotes: inputs.quotes, live: false })) : total;
    const history = await db.listInvestSeries(userId, R.rangeDays(range, today));
    const series = R.sliceSeries(history, range, today);
    const keys = await snapshotKeys(inputs.rows);
    const byDate = await holdingHistory(userId, keys, R.rangeDays(range, today));
    // The last point is today's figure so the chart ends on the headline total.
    if (holdings.length) {
      if (Object.keys(byDate).length) {
        // Snapshots hold whole dollars, so compare them with whole dollars unless a live price is in use.
        const wholeValue = Object.fromEntries(inputs.rows.map((r) => [String(r.id), Number(r.value) || 0]));
        // Snapshots leave out holdings kept out of net worth, so leave them out today too.
        const inSnapshots = Object.fromEntries(inputs.rows.map((r) => [String(r.id), r.include_in_net_worth !== false]));
        byDate[today] = {};
        for (const h of holdings) {
          if (!inSnapshots[h.id]) continue;
          byDate[today][keys[h.id]] = (byDate[today][keys[h.id]] || 0) + (h.live ? h.value : wholeValue[h.id]);
        }
      }
      if (series.length && series[series.length - 1].date === today) series[series.length - 1] = { date: today, value: total };
      else series.push({ date: today, value: total });
    }
    const growth = R.portfolioGrowth(series, byDate);
    const purchased = Object.fromEntries(inputs.rows.map((r) => [String(r.id), r.manual_purchase_date || null]));
    // The daily record leaves out holdings kept out of net worth: without this they would look like money paid in today.
    const keptOut = new Set(inputs.rows.filter((r) => r.include_in_net_worth === false).map((r) => String(r.id)));
    const counted = holdings.filter((h) => !keptOut.has(h.id));
    const countedSeries = counted.length === holdings.length ? series
      : [...series.slice(0, -1), { date: today, value: sum(counted) }];
    const paidIn = R.paidIn(countedSeries, byDate, counted.map((h) => ({
      key: keys[h.id], value: h.value, cost: h.cost_basis, purchase_date: purchased[h.id],
    })), range);
    if (paidIn && range === 'ALL') paidIn.missing += holdings.length - counted.length;
    let risk = null;
    try {
      const saved = riskProfile ? await riskProfile(userId) : null;
      if (saved && saved.profile) risk = { profile: saved.profile, label: saved.label || null, summary: saved.summary || null, taken_at: saved.taken_at || null };
    } catch (_) { risk = null; }
    return {
      as_of: at.toISOString(),
      range,
      market: R.asxMarketStatus(at),
      us_market: R.usMarketStatus(at),
      connected: holdings.length > 0,
      accounts: H.summariseAccounts(holdings),
      total,
      stored_total: storedTotal,
      live: live && holdings.some((h) => h.live),
      series,
      // Growth only: holdings added or removed in the range are not a gain or a loss.
      change: { amount: growth.amount, pct: growth.pct, holdings_changed: growth.holdings_changed },
      // Balance against what went in (Portfolio chart, "Paid in").
      paid_in: paidIn,
      holdings: holdings.map(slim),
      top_movers: R.topMovers(holdings, 5).map(slim),
      largest: [...holdings].sort((a, b) => b.value - a.value).slice(0, 5).map(slim),
      allocation: R.allocationByClass(holdings),
      risk,
    };
  }

  async function holdingsList(userId, { live = false } = {}) {
    const holdings = await loadHoldings(userId, { live, withMetrics: true });
    const accounts = H.summariseAccounts(holdings).map((a) => ({ key: a.key, name: a.name, institution: a.institution, manual: a.manual }));
    const manualAccounts = db.listManualAccountNames ? await db.listManualAccountNames(userId) : [];
    return { as_of: now().toISOString(), accounts, manual_accounts: manualAccounts, holdings };
  }

  async function benchmarks(userId, { range = '1M' } = {}) {
    if (!R.RANGES.includes(range)) range = '1M';
    const today = todayIso(now());
    const history = R.sliceSeries(await db.listInvestSeries(userId, R.rangeDays(range, today)), range, today);
    // All time starts with the member's own first balance.
    const first = history.find((p) => Number(p.value) > 0);
    const start = range === 'ALL' ? (first ? first.date : R.rangeStartDate('1Y', today)) : R.rangeStartDate(range, today);
    const byDate = await holdingHistory(userId, await snapshotKeys(await db.listHoldingRows(userId)), R.rangeDays(range, today));
    const portfolio = R.portfolioGrowth(history, byDate).points;
    const out = [{
      key: 'portfolio', label: 'Your portfolio', tracks: null,
      points: portfolio, change_pct: portfolio.length > 1 ? portfolio[portfolio.length - 1].pct : null,
    }];
    for (const b of market.BENCHMARKS) {
      const points = R.rebaseSeries(await market.getDailyCloses(b.symbol, start));
      out.push({ key: b.key, label: b.label, tracks: b.tracks, points, change_pct: points.length > 1 ? points[points.length - 1].pct : null });
    }
    return { range, start, series: out };
  }

  async function addManualHolding(userId, body) {
    const today = todayIso(now());
    const checked = H.validateManualHolding(body, today);
    if (checked.errors) return { errors: checked.errors };
    const h = checked.value;
    let price = null;
    // An ASX price, or a US one in AUD when the listing picked was a US one.
    const us = H.isUsExchange(h.exchange);
    if ((us || H.listingCurrency(h.symbol) === 'AUD') && market.quotable(h.symbol, h.kind)) {
      const quotes = await market.getQuotesFor([{ symbol: h.symbol, kind: h.kind }]).catch(() => ({}));
      const q = quotes[h.symbol];
      if (q) price = q.currency === 'AUD' ? q.price : us ? q.price_aud ?? null : null;
    }
    const figures = H.manualHoldingFigures(h, price);
    const bad = H.figuresError(figures);
    if (bad) return { errors: bad };
    const id = await db.createManualHolding(userId, h, figures);
    return { id, symbol: h.symbol, value: figures.value };
  }

  /**
   * Edit a hand-entered holding (Holdings › Edit holdings): units, price paid,
   * purchase date and account. The listing itself (symbol, name, type) stays.
   * Holdings saved by the earlier manual asset forms are included; one without
   * a ticker keeps none. Value uses the stored market price, else the price paid (H.editFigures).
   */
  async function updateManualHolding(userId, id, body) {
    const rows = await db.listHoldingRows(userId);
    const row = rows.find((r) => String(r.id) === String(id) && H.isHandEntered(r));
    if (!row) return null;
    const b = body || {};
    const symbol = H.normaliseSymbol(H.symbolOf(row));
    const checked = H.validateManualHolding({
      symbol, name: row.name, kind: row.kind,
      units: b.units, unit_cost: b.unit_cost, purchase_date: b.purchase_date,
      account_name: b.account_name || row.manual_account,
    }, todayIso(now()), { requireSymbol: false });
    if (checked.errors) return { errors: checked.errors };
    const h = checked.value;
    const edit = H.editFigures(row, h.unit_cost, h.units);
    h.unit_cost = edit.unit_cost;
    const figures = H.manualHoldingFigures(h, edit.price);
    const bad = H.figuresError(figures);
    if (bad) return { errors: bad };
    const ok = await db.updateManualHolding(userId, id, h, figures);
    return ok ? { id: String(id), symbol: h.symbol, value: figures.value } : null;
  }

  return {
    overview, holdingsList, benchmarks, addManualHolding, updateManualHolding,
    deleteManualHolding: (userId, id) => db.deleteManualHolding(userId, id),
  };
}

function slim(h) {
  return {
    id: h.id, symbol: h.symbol, name: h.name, kind: h.kind, value: h.value, units: h.units, price: h.price,
    day_change_pct: h.day_change_pct, day_change: h.day_change, day_price_change: h.day_price_change,
    return_pct: h.return_pct, account_name: h.account_name, institution: h.institution,
  };
}

module.exports = { createInvestService, todayIso };
