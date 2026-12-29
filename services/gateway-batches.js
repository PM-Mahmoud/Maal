'use strict';
// services/gateway-batches.js: half-price background calls through Anthropic's
// Message Batches (HEL-413). Reached as `gateway.batches`; the gateway passes in
// its own fetch, model choice and request body, so both paths stay the same.
//
// A batch is a list of requests answered together, usually within an hour and
// always within 24, at half the normal price. Only for work nobody is waiting on.
// There is no failover: the caller needs its own answer for a request that comes
// back with no text.
//
// Privacy: Anthropic keeps a batch's requests and answers for up to 29 days, and
// batches are not covered by zero data retention. So callers send no names,
// account details or transaction text, ids are random, and every batch is
// deleted with remove() once it has been read.

const { safeError } = require('../lib/safe-log');

const MESSAGES_URL = 'https://api.anthropic.com/v1/messages';
const URL_BASE = MESSAGES_URL + '/batches';
const TIMEOUT_MS = 60000;
const BATCH_ID = /^msgbatch_[A-Za-z0-9_-]{1,100}$/;
const SAVE_EVERY = 20;

function createBatches({ config, request, buildBody, outputAllowance, aiUsage, estimateUsage, billingStop }) {
  /** True when batches can be used: a direct Claude key that isn't paused. */
  const available = () => Boolean(config());

  async function call(path, { method = 'GET', base = URL_BASE, body, read, okStatuses = [] } = {}) {
    const cfg = config();
    if (!cfg) throw new Error('gateway: batches need a direct Anthropic key');
    return request(base + path, {
      method,
      headers: { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }, TIMEOUT_MS, undefined, async (res) => {
      if (okStatuses.includes(res.status)) return { status: res.status };
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        const err = new Error(`Anthropic batches ${res.status}`);
        err.status = res.status;
        try { err.providerErrorType = String(JSON.parse(detail).error.type).slice(0, 60); } catch { /* not JSON */ }
        billingStop(res.status, detail, err);
        throw err;
      }
      return { status: res.status, data: read === 'text' ? await res.text() : await res.json() };
    });
  }

  const pathFor = (batchId) => {
    if (!BATCH_ID.test(String(batchId))) throw new Error('gateway: not a batch id');
    return '/' + batchId;
  };

  /** Send [{ id, messages }] as one batch and return its id. Throws CAP_REACHED like completeAs. */
  async function send(items, { feature, maxTokens = 600 } = {}) {
    const cfg = config();
    if (!cfg) throw new Error('gateway: batches need a direct Anthropic key');
    if (!items.length) throw new Error('gateway: an empty batch');
    await aiUsage.assertUnderCap(feature);
    const { data } = await call('', {
      method: 'POST',
      body: { requests: items.map(({ id, messages }) => ({ custom_id: id, params: buildBody(cfg, messages, { maxTokens }) })) },
    });
    if (!BATCH_ID.test(String(data?.id))) throw new Error('gateway: Anthropic returned no batch id');
    return data.id;
  }

  /**
   * The same request as a normal call at full price, for when batches may not be
   * used. Same model, no other provider behind it. Null when there is no whole answer.
   */
  async function single(messages, { feature, maxTokens = 600 } = {}) {
    const cfg = config();
    if (!cfg) throw new Error('gateway: no direct Anthropic key');
    await aiUsage.assertUnderCap(feature);
    const { data } = await call('', { base: MESSAGES_URL, method: 'POST', body: buildBody(cfg, messages, { maxTokens }) });
    aiUsage.record({
      feature, role: 'cheap', model: `anthropic/${data.model || cfg.model}`, usage: data.usage, complete: true,
      estimate: estimateUsage(messages, outputAllowance(cfg, maxTokens)),
    });
    return data.stop_reason === 'end_turn' ? textOf(data) : null;
  }

  /** 'running', 'ended', or 'gone' when Anthropic no longer has the batch. */
  async function status(batchId) {
    const { status: code, data } = await call(pathFor(batchId), { okStatuses: [404] });
    if (code === 404) return 'gone';
    return data.processing_status === 'ended' ? 'ended' : 'running';
  }

  /**
   * Read an ended batch: Map of request id → answer text, or null when that
   * request failed, expired, was refused or was cut off. Counts the tokens, so
   * read each batch once.
   */
  async function results(batchId, { feature, maxTokens = 600 } = {}) {
    const { data } = await call(pathFor(batchId) + '/results', { read: 'text' });
    const out = new Map();
    let counted = 0;
    for (const line of data.split('\n')) {
      if (!line.trim()) continue;
      let row;
      try { row = JSON.parse(line); } catch (e) { console.error('[gateway] unreadable batch line:', safeError(e)); continue; }
      const message = row.result?.type === 'succeeded' ? row.result.message : null;
      out.set(row.custom_id, message?.stop_reason === 'end_turn' ? textOf(message) : null);
      if (!message) continue; // failed and expired requests are not billed
      aiUsage.record({
        // The ":batch" ending is what prices it at half (lib/ai-usage.js).
        feature, role: 'cheap', model: `anthropic/${message.model || config()?.model}:batch`, usage: message.usage, complete: true,
        estimate: estimateUsage([], outputAllowance(config() || {}, maxTokens)),
      });
      counted += 1;
      if (counted % SAVE_EVERY === 0) await aiUsage.flush(); // never a thousand saves at once
    }
    await aiUsage.flush();
    return out;
  }

  /** Delete a batch and its contents at Anthropic. One that is already gone counts as deleted. */
  async function remove(batchId) {
    await call(pathFor(batchId), { method: 'DELETE', okStatuses: [404] });
  }

  return { available, send, single, status, results, remove };
}

function textOf(message) {
  const text = (Array.isArray(message.content) ? message.content : [])
    .filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('');
  return text.trim() ? text : null;
}

module.exports = { createBatches };
