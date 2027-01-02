'use strict';
// lib/ai-usage.js: the pure half of AI token counting and the daily spend cap
// (HEL-300). Reads the providers' usage numbers, prices them and reads the
// settings. No database, no network, and never any message text or member
// details. services/ai-usage.js stores the counts and enforces the cap.
// Covered by test/ai-usage.test.js.

// Every model call names what it was for. A call without a name, or with one
// that isn't here, is counted as 'other', so nothing goes uncounted.
const FEATURES = Object.freeze([
  'advisor', // Ask HelloMaal: draft, calculator turn, fact-check and rewrite
  'advisor_memory', // choosing and merging what the advisor remembers
  'research', // research answers and research reports
  'radar', // setting up a watch, and the scheduled checks
  'market_brief',
  'document_figures', // reading figures out of an uploaded document
  'budget_wording',
  'forecast_summary',
  'will_wording',
  'constants_check',
  'weekly_recap', // the words of the weekly recap
  'evals', // the eval harness's judge (evals/harness), never a member's request
  'other',
]);
const featureName = (name) => (FEATURES.includes(name) ? name : 'other');

const count = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : 0);

/**
 * One provider's usage object → { input, cached, output } token counts, or null
 * when it reported nothing. `input` is the whole prompt including the part read
 * from the provider's prompt cache; `cached` is that part. Reasoning tokens are
 * inside `output` for both kinds of provider.
 */
function readUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  // Chat Completions (Azure, a proxy): prompt_tokens includes cached.
  if (usage.prompt_tokens != null || usage.completion_tokens != null) {
    return {
      input: count(usage.prompt_tokens),
      cached: Math.min(count(usage.prompt_tokens_details?.cached_tokens), count(usage.prompt_tokens)),
      output: count(usage.completion_tokens),
    };
  }
  // Anthropic Messages: input_tokens leaves out what the cache read or wrote.
  if (usage.input_tokens != null || usage.output_tokens != null) {
    const cached = count(usage.cache_read_input_tokens);
    return {
      input: count(usage.input_tokens) + cached + count(usage.cache_creation_input_tokens),
      cached,
      output: count(usage.output_tokens),
    };
  }
  return null;
}

/**
 * The consultations inside one Anthropic response (HEL-412). Each is billed at
 * the advisor model's own rate and left out of the response's top-level counts.
 */
const advisorCalls = (usage) => (Array.isArray(usage?.iterations) ? usage.iterations : []).filter((i) => i?.type === 'advisor_message');

/**
 * A cautious count for a call that was sent but not (fully) counted: the reply
 * was stopped, timed out or cut off, or the provider reports nothing. It is
 * still billed, so it must not count as free. Three characters a token is more
 * tokens than English really takes, and the answer counts at its full allowance.
 */
function estimateUsage(messages, maxTokens) {
  return { input: Math.ceil(JSON.stringify(messages || []).length / 3), cached: 0, output: count(maxTokens) };
}

/** What to record: the provider's counts, or the estimate where they are missing or stop part way. */
function settleUsage(raw, { complete = true, estimate = null } = {}) {
  const usage = readUsage(raw);
  if (!usage) return { usage: estimate, estimated: Boolean(estimate) };
  if (complete || !estimate) return { usage, estimated: false };
  return { usage: { ...usage, output: Math.max(usage.output, estimate.output) }, estimated: true };
}

// US dollars per million tokens: https://platform.claude.com/docs/en/about-claude/pricing
// (read 29 Dec 2026). Haiku 5.5 charges more for the whole call once its prompt
// is over 100,000 tokens. Azure and other models have no price here,
// because a deployment name doesn't say what it costs: set AI_PRICES_USD.
const DEFAULT_PRICES = Object.freeze({
  'claude-haiku-5-5': { input: 0.1, cached: 0.01, output: 0.5, over: { tokens: 100000, input: 0.5, cached: 0.05, output: 2.5 } },
  'claude-sonnet-5': { input: 2, cached: 0.2, output: 10 },
  'claude-sonnet-5-5': { input: 2, cached: 0.1, output: 10 },
  'claude-sonnet-5-6': { input: 2, cached: 0.1, output: 10 },
  // The eval judge (evals/harness). Read 3 Jan 2027.
  'claude-opus-5-6': { input: 4, cached: 0.2, output: 20 },
});

// "name=value, name=value" → [[name, value]], plus the entries that don't read.
function readList(raw) {
  const entries = [];
  const bad = [];
  for (const part of String(raw || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const at = part.lastIndexOf('=');
    const name = at > 0 ? part.slice(0, at).trim() : '';
    const value = at > 0 ? part.slice(at + 1).trim() : '';
    if (name && value) entries.push([name, value]); else bad.push(part);
  }
  return { entries, bad };
}

const amount = (s) => (/^\d+(?:\.\d+)?$/.test(s) ? Number(s) : null);

/**
 * AI_DAILY_CAPS_USD, e.g. "advisor=10, research=5". Returns { caps, problems }.
 * A feature that isn't listed has no cap, and 0 switches a feature off. An entry
 * that doesn't read is reported in `problems`, so a typo is not silently "no cap".
 */
function capsFromEnv(env = process.env) {
  const { entries, bad } = readList(env.AI_DAILY_CAPS_USD);
  const caps = new Map();
  for (const [name, value] of entries) {
    const usd = amount(value);
    if (!FEATURES.includes(name) || usd === null) bad.push(`${name}=${value}`);
    else caps.set(name, usd);
  }
  return { caps, problems: bad };
}

/**
 * AI_PRICES_USD, e.g. "gpt-6-sol=1.25/10, my-model=1/4/0.1": US dollars per
 * million input / output / (optional) cached input tokens. Adds to and
 * overrides DEFAULT_PRICES. Without a cached price, cached input costs the same
 * as other input, so the estimate is never too low.
 */
function pricesFromEnv(env = process.env) {
  const { entries, bad } = readList(env.AI_PRICES_USD);
  const prices = { ...DEFAULT_PRICES };
  for (const [name, value] of entries) {
    const parts = value.split('/').map((s) => amount(s.trim()));
    if (parts.length < 2 || parts.length > 3 || parts.includes(null)) { bad.push(`${name}=${value}`); continue; }
    prices[name] = { input: parts[0], output: parts[1], cached: parts[2] ?? parts[0] };
  }
  return { prices, problems: bad };
}

/**
 * What one call cost in US dollars, or null when the model has no price. `label`
 * is "provider/model", with ":batch" on the end for a call in a batch, which
 * Anthropic charges at half price.
 */
function costUsd(label, usage, prices) {
  if (String(label || '').endsWith(':batch')) {
    const full = costUsd(String(label).slice(0, -':batch'.length), usage, prices);
    return full === null ? null : full / 2;
  }
  const model = String(label || '');
  const bare = model.slice(model.indexOf('/') + 1);
  const listed = Object.hasOwn(prices, model) ? prices[model] : (Object.hasOwn(prices, bare) ? prices[bare] : null);
  if (!listed || !usage) return null;
  const p = listed.over && usage.input > listed.over.tokens ? listed.over : listed;
  return ((usage.input - usage.cached) * p.input + usage.cached * p.cached + usage.output * p.output) / 1e6;
}

/** 0 below 80% of the cap, 80 from there, 100 at or over it. */
function capLevel(spent, cap) {
  if (spent >= cap) return 100;
  return spent >= cap * 0.8 ? 80 : 0;
}

const CAP_REACHED = 'ai_spend_cap';
// PLACEHOLDER until Mahmoud chooses the wording (HEL-300). Nobody can see it
// while no cap is set.
const CAP_REPLY = 'HelloMaal AI has reached its limit for today. Please try again tomorrow.';

module.exports = { FEATURES, featureName, readUsage, advisorCalls, estimateUsage, settleUsage, DEFAULT_PRICES, capsFromEnv, pricesFromEnv, costUsd, capLevel, CAP_REACHED, CAP_REPLY };
