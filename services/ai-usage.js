'use strict';
// services/ai-usage.js: counts the tokens of every model call and enforces the
// daily spend cap per feature (HEL-300). services/gateway.js calls record()
// after each provider response and assertUnderCap() before new work.
//
// - Counts go to the log (one line per call) and to ai_usage_daily (totals).
//   Never message text, and never which member it was for.
// - Caps come from AI_DAILY_CAPS_USD. Unset = no cap, and no query before a call.
// - The cap is soft: calls already running when it is reached still finish and
//   are paid for, so a day can end slightly over.
// - At 80% and at 100% an operational alert opens (Admin > App health, and the
//   alert webhook when one is set). It closes on the next day's first call, or
//   on the next call after the cap is raised or removed.
// - Counting never breaks an answer: if the database is down, calls go ahead
//   and the failure is logged.
// - A call that was sent but not counted (stopped, timed out, cut off, or the
//   provider reports nothing) is counted by a cautious estimate, because it is
//   still billed. ai_usage_daily.uncounted_calls says how many those were.

const { safeError } = require('../lib/safe-log');
const { featureName, settleUsage, capsFromEnv, pricesFromEnv, costUsd, capLevel, CAP_REACHED } = require('../lib/ai-usage');

// An alert still true is opened again this often. That retries a webhook that
// failed; one that was delivered isn't sent again for 6 hours (claimAlertDelivery).
const REOPEN_MS = 30 * 60 * 1000;

function createAiUsage(options = {}) {
  const env = options.env || process.env;
  const log = options.log || console;
  // Scripts, evals and unit tests run without a database: they only log.
  const store = () => options.store || (env.DATABASE_URL ? require('../db/ai-usage') : null);
  const alerts = () => options.alerts || {
    open: (alert) => require('./operational-resilience').openAndDeliverAlert(alert),
    resolve: (fingerprint) => require('../db/operational-resilience').resolveAlert(fingerprint),
  };
  const pending = new Set();
  const now = options.now || Date.now;
  const lastLevel = new Map(); // feature → { key: "day:level", at } last acted on by this process
  const lastPriced = new Map(); // "feature:model" → whether its last call had a price
  let reported = ''; // settings problems already logged

  function settings() {
    const caps = capsFromEnv(env);
    const prices = pricesFromEnv(env);
    const problems = [...caps.problems.map((p) => `AI_DAILY_CAPS_USD "${p}"`), ...prices.problems.map((p) => `AI_PRICES_USD "${p}"`)].join('; ');
    if (problems !== reported) {
      reported = problems;
      if (problems) log.error('[ai-usage] these settings could not be read and are ignored: ' + problems);
    }
    return { caps: caps.caps, prices: prices.prices };
  }

  async function updateAlerts(feature, cap, db) {
    const { day, usd } = await db.spentToday(feature);
    const level = capLevel(usd, cap);
    const key = `${day}:${level}`;
    const last = lastLevel.get(feature);
    if (last?.key === key && (level === 0 || now() - last.at < REOPEN_MS)) return;
    if (level === 0) {
      await alerts().resolve(`ai-spend:${feature}:80`);
      await alerts().resolve(`ai-spend:${feature}:100`);
    } else {
      if (level === 80) await alerts().resolve(`ai-spend:${feature}:100`); // the cap was raised
      const summary = level === 100
        ? `AI spend for ${feature} has reached its daily cap of US$${cap}; new ${feature} calls stop until midnight in Sydney`
        : `AI spend for ${feature} is over 80% of its daily cap of US$${cap}`;
      log.warn('[ai-usage] ' + summary);
      await alerts().open({
        fingerprint: `ai-spend:${feature}:${level}`,
        severity: level === 100 ? 'critical' : 'warning',
        category: 'ai_spend',
        summary,
        details: { feature, day, spent_usd: Math.round(usd * 100) / 100, cap_usd: cap },
      });
    }
    lastLevel.set(feature, { key, at: now() }); // only once it worked, so a failed alert is tried again
  }

  // Alerts left open from when this feature had a cap. Once per process is
  // enough: a changed setting restarts the app.
  async function closeUncapped({ feature, model }) {
    for (const [seen, key, fingerprints] of [
      [lastLevel, feature, [`ai-spend:${feature}:80`, `ai-spend:${feature}:100`]],
      [lastPriced, `${feature}:${model}`, [`ai-spend:unpriced:${feature}:${model}`]],
    ]) {
      if (seen.get(key) === 'no cap') continue;
      for (const fingerprint of fingerprints) await alerts().resolve(fingerprint);
      seen.set(key, 'no cap');
    }
  }

  // A capped feature that uses a model with no price can't be held to its cap.
  async function updatePriceAlert(feature, model, priced) {
    const key = `${feature}:${model}`;
    if (lastPriced.get(key) === priced) return;
    const fingerprint = `ai-spend:unpriced:${key}`;
    if (priced) await alerts().resolve(fingerprint);
    else {
      const summary = `AI spend cap for ${feature} can't count ${model}: add its price to AI_PRICES_USD`;
      log.error('[ai-usage] ' + summary);
      await alerts().open({ fingerprint, severity: 'warning', category: 'ai_spend', summary, details: { feature, model } });
    }
    lastPriced.set(key, priced);
  }

  async function save(call, cap) {
    const db = store();
    if (!db) return;
    await db.addCall(call);
    if (cap === undefined) return closeUncapped(call);
    if (call.usage) await updatePriceAlert(call.feature, call.model, call.cost !== null);
    await updateAlerts(call.feature, cap, db);
  }

  /**
   * Count one provider call. Returns at once and never throws. `usage` is the
   * provider's own usage object; `estimate` stands in when it is missing, or for
   * the answer's length when `complete` is false (the reply was cut off).
   */
  function record({ feature, role, model, usage: raw, complete, estimate }) {
    try {
      const name = featureName(feature);
      const { caps, prices } = settings();
      const { usage, estimated } = settleUsage(raw, { complete, estimate });
      const cost = costUsd(model, usage, prices);
      log.log('[ai-usage]', JSON.stringify({ feature: name, role, model, ...usage, ...(usage && !estimated ? {} : { counted: false }) }));
      const task = save({ feature: name, role, model, usage, estimated, cost }, caps.get(name))
        .catch((e) => log.error('[ai-usage] could not save a token count:', safeError(e)))
        .finally(() => pending.delete(task));
      pending.add(task);
    } catch (e) {
      log.error('[ai-usage] could not count a call:', safeError(e));
    }
  }

  /** Throws an error with code CAP_REACHED when today's spend is at the feature's cap. */
  async function assertUnderCap(feature) {
    const name = featureName(feature);
    const cap = settings().caps.get(name);
    if (cap === undefined) return;
    let spent = 0;
    if (cap > 0) {
      const db = store();
      if (!db) return;
      try {
        spent = (await db.spentToday(name)).usd;
      } catch (e) {
        log.error('[ai-usage] could not read today\'s spend, so the call goes ahead:', safeError(e));
        return;
      }
    }
    if (spent < cap) return;
    const err = new Error(`gateway: daily AI spend cap reached for "${name}"`);
    err.code = CAP_REACHED;
    throw err;
  }

  /** Wait for the counts still being saved (tests, scripts). */
  const flush = async () => { while (pending.size) await Promise.all([...pending]); };

  return { record, assertUnderCap, flush };
}

module.exports = { createAiUsage, ...createAiUsage() };
