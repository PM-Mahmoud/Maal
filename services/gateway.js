'use strict';
// services/gateway.js
// Role-based multi-model gateway — the single entry point for LLM calls.
// Callers ask for a ROLE, never a provider (specs/silvia-parity-tier1-2.md,
// decisions 2–4):
//
//   reasoner — synthesis/drafting. Anthropic Claude first when
//              ANTHROPIC_REASONER_MODEL is set, then Azure OpenAI (strong
//              deployment when LLM_MODEL_STRONG is set, else the base one).
//   cheap    — classification, extraction, titling, merging. Anthropic Claude
//              first (ANTHROPIC_CHEAP_MODEL || claude-haiku-5-5), then Azure's
//              cheap deployment.
//   verifier — verify-and-revise critique pass. Anthropic Claude first
//              (ANTHROPIC_API_KEY; model ANTHROPIC_MODEL || claude-sonnet-5),
//              then Azure's strong deployment, so answers are still checked
//              when Claude is down or out of credit. No provider → the verify
//              pass is skipped, never an error.
//   judge    — marks eval answers (evals/harness). Claude Opus only, on its
//              own key when ANTHROPIC_EVAL_API_KEY is set, with no failover.
//              No member request uses it.
//
// Spend limits: when Anthropic answers that the account's spend limit or
// credit balance is used up, every Claude candidate is skipped for
// ANTHROPIC_PAUSE_MS (default 10 minutes) so each request goes straight to
// the failover instead of paying a wasted round trip first.
//
// Counts and caps (HEL-300): every provider response's token usage is recorded
// by feature, role and model (services/ai-usage.js), and a feature with a daily
// cap in AI_DAILY_CAPS_USD stops starting new work once the cap is reached.
// Callers pass opts.feature (the names are in lib/ai-usage.js).
//
// Graduation path: when GATEWAY_BASE_URL + GATEWAY_API_KEY are set (e.g. a
// self-hosted LiteLLM proxy), every role routes there instead, with
// per-role models via GATEWAY_MODEL_REASONER / _CHEAP / _VERIFIER
// (fallback GATEWAY_MODEL).
//
// Privacy: the advisor's own model calls carry the member's data as is, so it
// can greet them by name and answer about account numbers in their documents.
// Pass opts.redact = true to strip identifiers (lib/pii.js) from a call that
// doesn't need them. Third-party tools that never need identifiers (Exa web
// search, Isaacus, embeddings) always strip them.

const { safeError } = require('../lib/safe-log');
const { redactMessages } = require('../lib/pii');
const aiUsage = require('./ai-usage');
const { estimateUsage, advisorCalls } = require('../lib/ai-usage');
const { containsCanary, REASON: CANARY_REASON } = require('../lib/prompt-canary');
const { createBatches } = require('./gateway-batches');
const { isOnlyTail } = require('../lib/advisor-whole-answer');
const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-5';
const DEFAULT_CHEAP_MODEL = 'claude-haiku-5-5';
const ANTHROPIC_VERSION = '2023-06-01';

// Injectable fetch so deterministic tests can stub the network.
let doFetch = (...args) => fetch(...args);
function _setFetchForTests(fn) { doFetch = fn || ((...args) => fetch(...args)); }

// ─── Anthropic spend-limit pause ─────────────────────────────────────────────

// A spend limit we set returns 400 "You have reached your specified ... API
// usage limits"; the tier cap returns 429 with error_code
// enforced_spend_limit_reached; an empty prepaid balance returns 400 "credit
// balance is too low". None of these clear by retrying.
const ANTHROPIC_BILLING_STOP = /reached your specified (workspace )?API usage limits|credit balance is too low|enforced_spend_limit_reached/i;
let anthropicPausedUntil = 0;
function anthropicPauseMs() {
  const n = Number(process.env.ANTHROPIC_PAUSE_MS);
  return Number.isFinite(n) && n >= 0 ? n : 10 * 60 * 1000;
}
function anthropicPaused(now = Date.now()) { return now < anthropicPausedUntil; }
function pauseAnthropic(reason) {
  const wasPaused = anthropicPaused();
  anthropicPausedUntil = Date.now() + anthropicPauseMs();
  if (!wasPaused) {
    console.error('[gateway] Anthropic spend limit or credit balance reached (' + reason + '). Using failover providers for ' + Math.round(anthropicPauseMs() / 60000) + ' min.');
  }
}
function _resetAnthropicPauseForTests() { anthropicPausedUntil = 0; }

// ─── Provider configs ─────────────────────────────────────────────────────────

// Azure OpenAI — classic *.openai.azure.com and Foundry v1 surfaces.
// tier: 'cheap' | 'strong' (strong falls back to the cheap deployment).
function azureConfig(tier) {
  const endpoint = (process.env.AZURE_OPENAI_ENDPOINT || '').replace(/\/+$/, '');
  const apiKey = (process.env.AZURE_OPENAI_API_KEY || '').trim();
  const baseDeployment = (process.env.AZURE_OPENAI_DEPLOYMENT || '').trim();
  if (!endpoint || !apiKey || !baseDeployment) return null;

  const cheapDeployment = (process.env.LLM_MODEL_CHEAP || baseDeployment).trim();
  const strongDeployment = (process.env.LLM_MODEL_STRONG || cheapDeployment).trim();
  const deployment = tier === 'strong' ? strongDeployment : cheapDeployment;

  const apiVersion = process.env.AZURE_OPENAI_API_VERSION || '2024-10-21';
  const useV1 = endpoint.includes('services.ai.azure.com') || endpoint.endsWith('/openai/v1');
  const v1Base = endpoint.endsWith('/openai/v1') ? endpoint : (endpoint.replace(/\/openai$/, '') + '/openai/v1');
  const url = useV1
    ? (v1Base + '/chat/completions')
    : (endpoint + '/openai/deployments/' + deployment + '/chat/completions?api-version=' + apiVersion);

  return { kind: 'azure', url, apiKey, model: deployment, useV1, label: 'azure/' + deployment };
}

function anthropicConfig() {
  const apiKey = (process.env.ANTHROPIC_API_KEY || '').trim();
  if (!apiKey) return null;
  const model = (process.env.ANTHROPIC_MODEL || DEFAULT_ANTHROPIC_MODEL).trim();
  return { kind: 'anthropic', apiKey, model, label: 'anthropic/' + model };
}

// Claude as the reasoner (HEL-306). Set ANTHROPIC_REASONER_MODEL (for example
// claude-haiku-5-5) to put Claude first for the reasoner role; Azure stays
// behind it as failover. Unset, the reasoner is Azure alone.
function anthropicReasonerConfig() {
  const apiKey = (process.env.ANTHROPIC_API_KEY || '').trim();
  const model = (process.env.ANTHROPIC_REASONER_MODEL || '').trim();
  if (!apiKey || !model) return null;
  const effort = (process.env.ANTHROPIC_REASONER_EFFORT || 'low').trim().toLowerCase();
  return { kind: 'anthropic', apiKey, model, effort, thinks: true, label: 'anthropic/' + model };
}

// Claude for the small background jobs. Low effort keeps its thinking short,
// and `thinks` adds the token headroom, because several jobs ask for only a few
// hundred tokens and thinking counts against them.
function anthropicCheapConfig() {
  const apiKey = (process.env.ANTHROPIC_API_KEY || '').trim();
  if (!apiKey) return null;
  const model = (process.env.ANTHROPIC_CHEAP_MODEL || DEFAULT_CHEAP_MODEL).trim();
  return { kind: 'anthropic', apiKey, model, effort: 'low', thinks: true, label: 'anthropic/' + model };
}

// The judge that marks eval answers (HEL-450, evals/harness/judge.js). It is a
// stronger model than the one it marks, and it has no failover: marks from a
// different judge can't be compared with the last run's.
// ANTHROPIC_EVAL_API_KEY keeps eval spend on its own key; without it the judge
// uses ANTHROPIC_API_KEY. ANTHROPIC_JUDGE_MODEL defaults to claude-opus-5-6.
// Nothing a member does reaches this role.
const DEFAULT_JUDGE_MODEL = 'claude-opus-5-6';
function anthropicJudgeConfig() {
  const evalKey = (process.env.ANTHROPIC_EVAL_API_KEY || '').trim();
  const apiKey = evalKey || (process.env.ANTHROPIC_API_KEY || '').trim();
  if (!apiKey) return null;
  const model = (process.env.ANTHROPIC_JUDGE_MODEL || DEFAULT_JUDGE_MODEL).trim();
  // ownKey: this key's spend limit is not the app's, so reaching it must not
  // send the answers being marked to the failover provider.
  return { kind: 'anthropic', apiKey, model, ownKey: !!evalKey, label: 'anthropic/' + model };
}

// A stronger Claude the reasoner may ask once, on a hard question, through
// Anthropic's advisor tool (HEL-412). The reasoner still writes the answer; the
// advice comes back encrypted, so nobody can read or show it. Off unless
// ANTHROPIC_ADVISOR_MODEL is set (for example claude-sonnet-5-6), and only for
// calls that pass opts.advisor. Its tokens are billed at the advisor's own rate
// and appear only in usage.iterations, never in the top-level counts.
const ADVISOR_BETA = 'advisor-tool-2026-03-01';
const ADVISOR_MIN_TOKENS = 1024; // the API's own minimum
const ADVISOR_TIMEOUT_MS = 90000; // a consultation can add tens of seconds
const ADVISOR_RESERVE_MS = 30000; // kept back from it for the next provider
// Text written before the advice is a lead-in ("Let me check that") unless it is this long.
const ADVISOR_LEAD_IN_CHARS = 400;
// The API won't take the advisor: a bad request, no access to it, or no such model.
const ADVISOR_REFUSED = [400, 403, 404];
function advisorTool() {
  const model = (process.env.ANTHROPIC_ADVISOR_MODEL || '').trim();
  if (!model) return null;
  const wanted = Number(process.env.ANTHROPIC_ADVISOR_MAX_TOKENS);
  const maxTokens = Number.isFinite(wanted) && wanted > 0 ? Math.max(ADVISOR_MIN_TOKENS, Math.floor(wanted)) : 2048;
  return { type: 'advisor_20260301', name: 'advisor', model, max_uses: 1, max_tokens: maxTokens };
}
// Will the next reasoner call have an advisor? Callers use it to add their
// instructions on when to ask. False while Claude is paused or not first.
function hasAdvisorModel() {
  return !!advisorTool() && !!resolveRole('reasoner')?.thinks;
}

// Claude for batched background work (gateway.batches, HEL-413): the same model
// as the cheap role. Batches exist only on Anthropic's own API, so there is none
// behind the proxy or while Claude is paused.
function anthropicBatchConfig() {
  return gatewayProxyEnabled() || anthropicPaused() ? null : anthropicCheapConfig();
}

// Proxy mode. If GATEWAY_BASE_URL + GATEWAY_API_KEY are set, the proxy is the
// intended route for every role — we must NOT silently fall back to a direct
// provider (that would bypass the operator's routing/budgets). If the role has
// no model AND there is no GATEWAY_MODEL default, that is a misconfiguration:
// we return a config carrying an empty model so completeAs throws a clear
// error rather than quietly using Claude or Azure.
function gatewayProxyEnabled() {
  return !!((process.env.GATEWAY_BASE_URL || '').trim() && (process.env.GATEWAY_API_KEY || '').trim());
}
function gatewayOverride(role) {
  if (!gatewayProxyEnabled()) return null;
  const baseURL = process.env.GATEWAY_BASE_URL.trim().replace(/\/+$/, '');
  const apiKey = process.env.GATEWAY_API_KEY.trim();
  const model = (process.env['GATEWAY_MODEL_' + role.toUpperCase()] || process.env.GATEWAY_MODEL || '').trim();
  return { kind: 'openai', baseURL, apiKey, model, label: 'gateway/' + (model || '(no model configured)') };
}

// Ordered list of provider candidates for a role, best first. completeAs tries
// each in turn on retryable failures (see specs decision 2/3: fallback chains).
function resolveRoleCandidates(role) {
  if (role === 'judge') {
    // A model tried behind the proxy is still marked by the direct judge,
    // unless the proxy names a judge of its own (GATEWAY_MODEL_JUDGE).
    if (gatewayProxyEnabled() && (process.env.GATEWAY_MODEL_JUDGE || '').trim()) return [gatewayOverride(role)];
    const judge = anthropicJudgeConfig();
    return judge && (judge.ownKey || !anthropicPaused()) ? [judge] : [];
  }
  if (gatewayProxyEnabled()) return [gatewayOverride(role)]; // proxy owns routing; no direct fallback
  const claude = (cfg) => (cfg && !anthropicPaused() ? cfg : null);
  if (role === 'verifier') return [claude(anthropicConfig()), azureConfig('strong')].filter(Boolean);
  if (role === 'reasoner') return [claude(anthropicReasonerConfig()), azureConfig('strong')].filter(Boolean);
  if (role === 'cheap') return [claude(anthropicCheapConfig()), azureConfig('cheap')].filter(Boolean);
  throw new Error('gateway: unknown role "' + role + '"');
}

// The primary provider for a role (or null). Kept for health checks + callers
// that only need to know a role is serviceable.
function resolveRole(role) {
  return resolveRoleCandidates(role)[0] || null;
}

function hasRole(role) { return !!resolveRole(role); }
function hasAnyProvider() { return hasRole('reasoner'); }

// ─── Transports ───────────────────────────────────────────────────────────────

const DEFAULT_TIMEOUT_MS = Number(process.env.GATEWAY_TIMEOUT_MS) || 60000;

// fetch with a bounded abort timeout, so a hung provider socket can never wedge
// a request forever (and lets completeAs move on to the next candidate).
// `consume`, when given, reads the response inside the same time budget, so a
// streamed body that stalls is cut off too, not only a slow first byte.
async function fetchWithTimeout(url, init, timeoutMs, signal, consume) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs || DEFAULT_TIMEOUT_MS);
  try {
    signal?.throwIfAborted();
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const res = await doFetch(url, Object.assign({}, init, { signal: combined }));
    return consume ? await consume(res) : res;
  } finally {
    clearTimeout(timer);
  }
}

// ─── Streaming (HEL-309) ──────────────────────────────────────────────────────
// opts.onText(delta) asks for the answer text as it is written, so the web
// chat can show the draft while the fact-check runs. The full result is still
// returned at the end, shaped exactly like the non-streamed one. A provider
// that answers with plain JSON instead of an event stream still works.

function isEventStream(res) {
  return /text\/event-stream/i.test(String(res.headers?.get?.('content-type') || ''));
}

// Calls onEvent(eventName, data) for each server-sent event in the body.
async function readServerEvents(res, onEvent) {
  const decoder = new TextDecoder();
  let buffer = '';
  const handle = (block) => {
    let name = '';
    const data = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) name = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    if (data.length) onEvent(name, data.join('\n'));
  };
  for await (const chunk of res.body) {
    buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    let sep;
    while ((sep = /\r?\n\r?\n/.exec(buffer))) {
      const block = buffer.slice(0, sep.index);
      buffer = buffer.slice(sep.index + sep[0].length);
      handle(block);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) handle(buffer);
}

// Rebuilds a Chat Completions response from its stream chunks.
async function readOpenAIStream(res, onText, onUsage) {
  let content = '';
  let finishReason = null;
  let done = false;
  const calls = [];
  await readServerEvents(res, (_name, data) => {
    if (data.trim() === '[DONE]') { done = true; return; }
    const chunk = JSON.parse(data);
    if (chunk.error) throw new Error('LLM provider stream error: ' + String(chunk.error.message || chunk.error.type || '').slice(0, 200));
    // Token counts come in a last, choice-less chunk.
    if (chunk.usage) onUsage?.(chunk.usage);
    const choice = chunk.choices?.[0];
    if (!choice) return; // Azure sends filter results in a choice-less chunk
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const delta = choice.delta || {};
    if (typeof delta.content === 'string' && delta.content) {
      content += delta.content;
      onText(delta.content);
    }
    for (const part of delta.tool_calls || []) {
      // Pieces normally carry their call's index. Without one, a piece with a
      // new id starts a call and any other piece continues the last one.
      let i = part.index;
      if (!Number.isInteger(i)) {
        const last = calls.length - 1;
        i = last < 0 || (part.id && calls[last].id && part.id !== calls[last].id) ? calls.length : last;
      }
      const call = calls[i] || (calls[i] = { id: '', type: 'function', function: { name: '', arguments: '' } });
      if (part.id) call.id = part.id;
      if (part.function?.name) call.function.name += part.function.name;
      if (part.function?.arguments) call.function.arguments += part.function.arguments;
    }
  });
  // A stream that just stops, with no finish reason and no [DONE], was cut
  // off: fail so the next provider answers, rather than ship half an answer.
  if (!done && !finishReason) throw new Error('LLM provider stream ended before the answer was complete');
  const message = { content };
  const toolCalls = calls.filter(Boolean);
  if (toolCalls.length) message.tool_calls = toolCalls;
  return { choices: [{ message, finish_reason: finishReason }] };
}

// Rebuilds a Messages API response from its stream events.
async function readAnthropicStream(res, onText, onUsage, onBlock) {
  const blocks = [];
  let stopReason = null;
  let stopped = false;
  await readServerEvents(res, (_name, data) => {
    const event = JSON.parse(data);
    if (event.type === 'error') {
      const err = new Error('Anthropic stream error');
      err.providerErrorType = String(event.error?.type || 'error').slice(0, 60);
      throw err;
    }
    // The prompt's count comes first and the answer's running total later.
    const usage = event.type === 'message_start' ? event.message?.usage : event.usage;
    if (usage) onUsage?.(usage);
    if (event.type === 'content_block_start') {
      blocks[event.index] = Object.assign({}, event.content_block, { partialJson: '' });
      onBlock?.(event.content_block);
    } else if (event.type === 'content_block_delta') {
      const block = blocks[event.index];
      if (!block) return;
      if (event.delta?.type === 'text_delta') {
        block.text = (block.text || '') + event.delta.text;
        if (event.delta.text) onText(event.delta.text);
      } else if (event.delta?.type === 'input_json_delta') {
        block.partialJson += event.delta.partial_json || '';
      } else if (event.delta?.type === 'thinking_delta') {
        block.thinking = (block.thinking || '') + event.delta.thinking;
      } else if (event.delta?.type === 'signature_delta') {
        block.signature = (block.signature || '') + event.delta.signature;
      }
    } else if (event.type === 'content_block_stop') {
      const block = blocks[event.index];
      if (block && /^(server_)?tool_use$/.test(block.type) && block.partialJson) {
        try { block.input = JSON.parse(block.partialJson); } catch { block.input = {}; }
      }
    } else if (event.type === 'message_delta') {
      if (event.delta?.stop_reason) stopReason = event.delta.stop_reason;
    } else if (event.type === 'message_stop') {
      stopped = true;
    }
  });
  // Cut off before message_stop: fail over rather than ship half an answer.
  if (!stopped) throw new Error('Anthropic stream ended before the answer was complete');
  return { content: blocks.filter(Boolean).map(({ partialJson, ...block }) => block), stop_reason: stopReason };
}

// Reads a successful response: the event stream when one was asked for and
// sent, the JSON body otherwise. An error response is handed back unread.
// Token counts are reported here, before anything judges the answer, because a
// refused, empty or cut-off answer is still paid for.
function readBody({ onText, onUsage }, readStream) {
  return async (res) => {
    if (!res.ok) return { res };
    let usage = null;
    let json;
    try {
      if (onText && isEventStream(res)) {
        json = await readStream(res, onText, (u) => { usage = { ...usage, ...u }; });
      } else {
        json = await res.json();
        usage = json?.usage || null;
      }
      return { res, json };
    } finally {
      onUsage?.(usage, json !== undefined);
    }
  };
}

// A streamed Chat Completions reply only includes its token counts when asked.
// An endpoint that refuses the option answers with a 400 or 422 naming it: that
// endpoint is asked again without it, and not sent it again, so counting can
// never cost a member their answer.
const noStreamUsage = new Set();
async function postChat(cfg, url, headers, body, opts) {
  const deadline = Date.now() + opts.timeoutMs;
  const send = (extra) => fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ ...body, ...extra }),
  }, Math.max(1, deadline - Date.now()), opts.signal, readBody(opts, readOpenAIStream));
  if (!opts.onText) return send();
  if (noStreamUsage.has(cfg.label)) return send({ stream: true });
  const first = await send({ stream: true, stream_options: { include_usage: true } });
  if (first.res.status !== 400 && first.res.status !== 422) return first;
  const detail = await first.res.text().catch(() => '');
  if (!/stream_options|include_usage/i.test(detail)) return { res: new Response(detail, { status: first.res.status }) };
  noStreamUsage.add(cfg.label);
  console.warn('[gateway] ' + cfg.label + ' does not report token counts for streamed replies');
  return send({ stream: true });
}

function openAITools(definitions) {
  if (!definitions?.length) return {};
  return {
    tools: definitions.map(definition => ({ type: 'function', function: definition })),
    tool_choice: 'auto',
  };
}

function openAIResult(json, tools) {
  const message = json.choices?.[0]?.message;
  const text = message?.content || '';
  if (!tools?.length) return text;
  return { text, toolCalls: Array.isArray(message?.tool_calls) ? message.tool_calls : [] };
}

// Reasoning deployments (gpt-5 family, o-series) reject temperature and
// max_tokens. They take max_completion_tokens, which also counts hidden
// reasoning tokens, and a reasoning_effort. AZURE_OPENAI_REASONING_EFFORT
// forces reasoning mode for a deployment whose name doesn't show its model;
// otherwise the deployment name decides: gpt-5*, gpt-6* and o-series are
// reasoning models; gpt-5-chat is not.
const REASONING_HEADROOM_TOKENS = 2048;
function azureReasoningEffort(deployment) {
  const configured = (process.env.AZURE_OPENAI_REASONING_EFFORT || '').trim().toLowerCase();
  if (configured === 'off') return null;
  if (configured) return configured;
  const name = String(deployment || '').toLowerCase();
  if (/^(gpt-[56]|o\d)/.test(name) && !name.includes('chat')) return 'low';
  return null;
}

// The most output tokens a provider may be asked for, thinking included. Sent
// as the limit, and used to estimate a call whose reply was never counted.
function outputAllowance(cfg, maxTokens) {
  const thinks = cfg.thinks || (cfg.kind === 'azure' && azureReasoningEffort(cfg.model));
  return maxTokens + (thinks ? REASONING_HEADROOM_TOKENS : 0);
}

function azureBody(cfg, messages, opts) {
  const effort = azureReasoningEffort(cfg.model);
  if (!effort) return { messages, max_tokens: opts.maxTokens, temperature: opts.temperature, ...openAITools(opts.tools) };
  return {
    messages,
    max_completion_tokens: outputAllowance({ ...cfg, kind: 'azure' }, opts.maxTokens),
    reasoning_effort: effort,
    ...openAITools(opts.tools),
  };
}

async function azureComplete(cfg, messages, opts) {
  const body = azureBody(cfg, messages, opts);
  const reasoningEnabled = !!body.reasoning_effort;
  if (cfg.useV1) body.model = cfg.model; // v1 routes by model name
  const { res, json } = await postChat(cfg, cfg.url, { 'api-key': cfg.apiKey }, body, opts);
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    const err = new Error('Azure OpenAI ' + res.status + ' (' + cfg.label + '): ' + detail.slice(0, 200));
    if (res.status === 400 && CONTENT_FILTER_DETAIL.test(detail)) err.code = 'content_filter';
    throw err;
  }
  if (json.choices?.[0]?.finish_reason === 'content_filter' && !json.choices[0].message?.content) {
    throw contentFilterError(cfg.label);
  }
  // A reasoning deployment can spend its whole allowance thinking and stop
  // with no text and no tool call. Treat that as a failure so completeAs tries
  // the next provider instead of handing back an empty answer.
  const choice = json.choices?.[0];
  if (reasoningEnabled && choice?.finish_reason === 'length'
      && !String(choice.message?.content || '').trim() && !choice.message?.tool_calls?.length) {
    throw new Error('Azure OpenAI (' + cfg.label + '): reasoning used the whole token allowance with no answer');
  }
  return openAIResult(json, opts.tools);
}

// Azure's content filter blocks some prompts (jailbreak attempts, for
// example) with a 400 or an empty `content_filter` completion. It is a
// refusal, not an outage (HEL-305): callers get an error with
// code 'content_filter', and completeAs does not retry it on another provider.
const CONTENT_FILTER_DETAIL = /content_filter|content management policy/i;

function contentFilterError(label) {
  const err = new Error('Provider safety filter (' + label + ')');
  err.code = 'content_filter';
  return err;
}

async function openaiCompatComplete(cfg, messages, opts) {
  if (!cfg.model) throw new Error('gateway proxy (GATEWAY_BASE_URL) is configured but no model is set for this role — set GATEWAY_MODEL or GATEWAY_MODEL_<ROLE>');
  const { res, json } = await postChat(cfg, cfg.baseURL + '/chat/completions', { Authorization: 'Bearer ' + cfg.apiKey },
    { model: cfg.model, messages, max_tokens: opts.maxTokens, temperature: opts.temperature, ...openAITools(opts.tools) }, opts);
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error('LLM provider ' + res.status + ' (' + cfg.label + '): ' + detail.slice(0, 200));
  }
  return openAIResult(json, opts.tools);
}

function anthropicTools(definitions) {
  if (!definitions?.length) return {};
  return {
    tools: definitions.map(d => ({ name: d.name, description: d.description, input_schema: d.parameters })),
    tool_choice: { type: 'auto' },
  };
}

// OpenAI-style turns (assistant tool_calls, role 'tool' results) → Messages API.
// The tool turn goes back without its thinking blocks: the advisor adds the
// calculator results to the system prompt before the follow-up request, and a
// thinking block is rejected once the conversation before it has changed.
function anthropicTurns(messages) {
  const turns = [];
  for (const m of messages) {
    if (m.role === 'system') continue;
    if (m.role === 'tool') {
      const block = { type: 'tool_result', tool_use_id: m.tool_call_id, content: String(m.content ?? '') };
      const last = turns[turns.length - 1];
      if (last && last.role === 'user' && Array.isArray(last.content) && last.content.every(b => b.type === 'tool_result')) last.content.push(block);
      else turns.push({ role: 'user', content: [block] });
      continue;
    }
    if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      const content = [...(m[ADVICE] || [])];
      if (m.content) content.push({ type: 'text', text: String(m.content) });
      for (const c of m.tool_calls) {
        let input = {};
        try { input = JSON.parse(c.function.arguments || '{}'); } catch { /* keep empty */ }
        content.push({ type: 'tool_use', id: c.id, name: c.function.name, input });
      }
      turns.push({ role: 'assistant', content });
      continue;
    }
    turns.push({ role: m.role, content: String(m.content ?? '') });
  }
  // Every tool_use needs a tool_result in the next turn. The advisor runs at
  // most two calls and skips invalid ones, so answer any it left out.
  for (let i = 0; i < turns.length; i++) {
    const t = turns[i];
    if (t.role !== 'assistant' || !Array.isArray(t.content)) continue;
    const ids = t.content.filter(b => b && b.type === 'tool_use').map(b => b.id);
    if (!ids.length) continue;
    let next = turns[i + 1];
    if (!next || next.role !== 'user' || !Array.isArray(next.content)) {
      next = { role: 'user', content: [] };
      turns.splice(i + 1, 0, next);
    }
    const answered = new Set(next.content.filter(b => b.type === 'tool_result').map(b => b.tool_use_id));
    for (const id of ids) {
      if (!answered.has(id)) next.content.push({ type: 'tool_result', tool_use_id: id, content: 'Not run: only two calculations run per answer.', is_error: true });
    }
  }
  if (!turns.length) turns.push({ role: 'user', content: '(no input)' });
  return turns;
}

// Pause Claude when a response says the spend limit or credit is used up.
// A key of its own (the eval judge's) has its own limit, so it pauses nothing.
function noteBillingStop(status, detail, err, ownKey) {
  if ((status !== 400 && status !== 429) || !ANTHROPIC_BILLING_STOP.test(detail)) return;
  err.billingStop = true;
  if (!ownKey) pauseAnthropic(err.providerErrorCode || err.providerErrorType || String(status));
}

async function anthropicRequest(cfg, body, { advisor, timeoutMs, signal, onText, onUsage, onBlock }) {
  const { res, json } = await fetchWithTimeout('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': cfg.apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
      ...(advisor ? { 'anthropic-beta': ADVISOR_BETA } : {}),
    },
    body: JSON.stringify(body),
  }, timeoutMs, signal, readBody({ onText, onUsage }, (r, text, use) => readAnthropicStream(r, text, use, onBlock)));
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    const err = new Error('Anthropic ' + res.status + ' (' + cfg.label + '): ' + detail.slice(0, 200));
    err.status = res.status;
    // Anthropic's error type (e.g. not_found_error) names the cause without request data.
    try {
      const e = JSON.parse(detail).error;
      err.providerErrorType = String(e.type).slice(0, 60);
      if (e.details && e.details.error_code) err.providerErrorCode = String(e.details.error_code).slice(0, 60);
    } catch { /* not JSON */ }
    noteBillingStop(res.status, detail, err, cfg.ownKey);
    throw err;
  }
  return json;
}

// Advice given just before a calculator call has to go back with the
// calculator's result, or the answer never sees it. It travels on the assistant
// message under a symbol, so other providers and JSON never carry it.
const ADVICE = Symbol('advice');
const adviceOf = (out) => (out?.[ADVICE] ? { [ADVICE]: out[ADVICE] } : {});

const isAdvisorCall = (b) => b?.type === 'server_tool_use' && b.name === 'advisor';
const isAdvice = (b) => b?.type === 'advisor_tool_result';
const isText = (b) => b?.type === 'text' && typeof b.text === 'string';
const joinText = (blocks) => blocks.filter(isText).map(b => b.text).join('');

// The answer in a list of blocks: the joined text, without a short lead-in
// written before the advisor was asked.
function answerText(blocks) {
  const at = blocks.findLastIndex(isAdvice);
  if (at < 0) return joinText(blocks);
  const before = joinText(blocks.slice(0, at));
  const after = joinText(blocks.slice(at));
  return after.trim() && before.length < ADVISOR_LEAD_IN_CHARS ? after : before + after;
}

async function anthropicComplete(cfg, messages, opts) {
  // Anthropic Messages API: system prompt is a top-level field.
  const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
  const effort = cfg.thinks ? cfg.effort : opts.effort;
  let advisor = opts.advisor ? advisorTool() : null;
  const deadline = Date.now() + (opts.timeoutMs || DEFAULT_TIMEOUT_MS);
  let turns = anthropicTurns(messages);
  let advised = !!cfg.thinks && messages.some(m => m[ADVICE]);
  const body = () => {
    const tools = cfg.thinks ? anthropicTools(opts.tools) : {};
    return {
      model: cfg.model,
      // Thinking is on by default and counts against max_tokens, so the
      // reasoner gets the same headroom as Azure reasoning deployments.
      max_tokens: outputAllowance(cfg, opts.maxTokens),
      // No temperature: Claude Sonnet 5 and later reject sampling parameters
      // with a 400. Thinking is on by default; effort keeps it short.
      ...(effort ? { output_config: { effort } } : {}),
      ...(system ? { system } : {}),
      ...tools,
      ...(advisor ? { tools: [...(tools.tools || []), advisor] } : {}),
      // The caller chose this question for advice, so the first request asks for
      // it. Offered only, Haiku asked on 1 of 8 hard questions (30 Dec 2026).
      ...(advisor && !blocks.length ? { tool_choice: { type: 'tool', name: advisor.name } } : {}),
      messages: turns,
      ...(opts.onText ? { stream: true } : {}),
    };
  };

  // Streaming with an advisor: the lead-in is on screen before the advice
  // arrives, so it is cleared when the answer proper starts.
  let shown = '';
  let clearLeadIn = false;
  const onText = opts.onText && ((delta) => {
    if (clearLeadIn && delta.trim()) {
      clearLeadIn = false;
      if (shown && shown.length < ADVISOR_LEAD_IN_CHARS) opts.onTextReset?.();
    }
    shown += delta;
    opts.onText(delta);
  });
  let asking = false;
  const seen = new Set(); // a streamed block is met again in the finished message
  const onBlock = (block) => {
    const key = isAdvisorCall(block) ? block.id : isAdvice(block) ? 'r:' + block.tool_use_id : null;
    if (!key || seen.has(key)) return;
    seen.add(key);
    if (isAdvisorCall(block) && !asking) { asking = true; opts.onAdvisor?.('start'); }
    if (isAdvice(block) && asking) { asking = false; clearLeadIn = true; opts.onAdvisor?.('end'); }
  };
  const send = () => anthropicRequest(cfg, body(), { advisor: advisor || advised, timeoutMs: Math.max(1, deadline - Date.now()), signal: opts.signal, onText, onUsage: opts.onUsage, onBlock });

  const blocks = [];
  let json;
  for (let round = 0; ; round++) {
    try {
      json = await send();
    } catch (e) {
      // The advisor is an extra: if the API refuses the request that offers it,
      // answer without it rather than move to a dearer provider.
      if (!(advisor || advised) || round || !ADVISOR_REFUSED.includes(e.status) || e.billingStop) throw e;
      console.warn('[gateway] advisor tool refused; answering without it.', { status: e.status, type: e.providerErrorType });
      advisor = null;
      if (advised) turns = anthropicTurns(messages.map(m => ({ ...m, [ADVICE]: undefined })));
      advised = false;
      json = await send();
    }
    const part = Array.isArray(json.content) ? json.content : [];
    part.forEach(onBlock);
    blocks.push(...part);
    // The turn stopped on an unfinished consultation, or right after the advice:
    // send it back unchanged to go on.
    const adviceOnly = json.stop_reason === 'end_turn' && isAdvice(part.at(-1));
    if (json.stop_reason !== 'pause_turn' && !adviceOnly) break;
    if (round >= 2 || !part.length) throw new Error('Anthropic (' + cfg.label + '): the turn was paused and never finished');
    turns.push({ role: 'assistant', content: part });
  }
  if (asking) opts.onAdvisor?.('end');
  const advice = blocks.filter(isAdvice);
  if (advice.length) {
    // Reason code only: neither the question nor the advice is logged.
    const failed = advice.find(b => b.content?.type === 'advisor_tool_result_error');
    console.log('[gateway] advisor asked:', { model: advisor?.model, ok: !failed, ...(failed ? { error: String(failed.content.error_code || '').slice(0, 60) } : {}) });
  }
  // A safety decline is a refusal, not an outage: same handling as Azure's filter.
  if (json.stop_reason === 'refusal') throw contentFilterError(cfg.label);
  // Join the `text` blocks — with thinking on, the first block can be a
  // `thinking` block, so content[0].text would be undefined.
  const text = answerText(blocks);
  const onlyLeadIn = advice.length > 0 && text.length < ADVISOR_LEAD_IN_CHARS && !joinText(blocks.slice(blocks.findLastIndex(isAdvice))).trim();
  if (cfg.thinks && json.stop_reason === 'max_tokens' && (!text.trim() || onlyLeadIn) && !blocks.some(b => b?.type === 'tool_use')) {
    throw new Error('Anthropic (' + cfg.label + '): thinking used the whole token allowance with no answer');
  }
  if (!cfg.thinks || !opts.tools?.length) return text;
  const toolCalls = blocks.filter(b => b && b.type === 'tool_use').map(b => ({
    id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
  }));
  const given = toolCalls.length ? blocks.filter(b => isAdvisorCall(b) || isAdvice(b)) : [];
  return { text, toolCalls, ...(given.some(isAdvice) ? { [ADVICE]: given } : {}) };
}

// ─── Public API ───────────────────────────────────────────────────────────────

function runProvider(cfg, messages, o) {
  if (cfg.kind === 'azure') return azureComplete(cfg, messages, o);
  if (cfg.kind === 'anthropic') return anthropicComplete(cfg, messages, o);
  return openaiCompatComplete(cfg, messages, o);
}

// HEL-315: does a provider result (text, or { text, toolCalls }) contain the canary?
function replyHasCanary(out, token) {
  if (typeof out === 'string') return containsCanary(out, token);
  if (!out || typeof out !== 'object') return false;
  return containsCanary(out.text, token) || containsCanary(JSON.stringify(out.toolCalls || []), token);
}

// Complete `messages` using `role`. Tries each configured provider for the role
// in order, falling through to the next on failure (network error, timeout,
// 5xx). opts.timeoutMs (default DEFAULT_TIMEOUT_MS) is the TOTAL budget across
// ALL failover attempts — each attempt gets the time remaining until the shared
// deadline, so total latency stays bounded regardless of candidate count.
// Returns assistant text; throws the last error only if every candidate fails.
// opts.feature names what the call is for: tokens are counted against it, and
// when its daily cap is reached this throws an error with code 'ai_spend_cap'
// before any provider is called. opts.continues marks a later step of work that
// already started (the fact-check of a draft, say): it is counted but never
// stopped, so an answer already paid for is still finished and checked.
async function completeAs(role, messages, opts) {
  opts?.signal?.throwIfAborted();
  const candidates = resolveRoleCandidates(role);
  if (!candidates.length) throw new Error('gateway: no provider configured for role "' + role + '"');
  if (!opts?.continues) await aiUsage.assertUnderCap(opts?.feature);
  opts?.signal?.throwIfAborted();
  if (opts && opts.redact) messages = redactMessages(messages);
  const advising = !!opts?.advisor && role === 'reasoner' && hasAdvisorModel();
  const totalBudget = (opts && opts.timeoutMs) || (advising ? Math.max(ADVISOR_TIMEOUT_MS, DEFAULT_TIMEOUT_MS) : DEFAULT_TIMEOUT_MS);
  const deadline = Date.now() + totalBudget;
  let asked = false; // a consultation is running
  const base = {
    maxTokens: (opts && opts.maxTokens) || 600,
    signal: opts?.signal,
    tools: opts?.tools,
    effort: opts?.effort,
    advisor: advising,
    onAdvisor: (phase) => { asked = phase === 'start'; opts?.onAdvisor?.(phase); },
    temperature: opts && opts.temperature != null ? opts.temperature : 0.6,
  };
  // Streaming: when a provider fails part way, opts.onTextReset() tells the
  // caller to drop what it was sent before the next provider starts again.
  let streamed = false;
  if (typeof opts?.onText === 'function') {
    base.onText = (delta) => { streamed = true; opts.onText(delta); };
  }
  const resetStream = () => {
    if (!streamed) return;
    streamed = false;
    opts?.onTextReset?.();
  };
  base.onTextReset = resetStream;
  let lastErr;
  for (let i = 0; i < candidates.length; i++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) { lastErr = lastErr || new Error('gateway: overall timeout budget exhausted for role "' + role + '"'); break; }
    // A stalled consultation must leave the next provider time to answer.
    const reserve = advising && i < candidates.length - 1 && remaining > 2 * ADVISOR_RESERVE_MS ? ADVISOR_RESERVE_MS : 0;
    let counted = false;
    const record = (model, usage, complete, estimate) => {
      aiUsage.record({ feature: opts?.feature, role, model, usage, complete, estimate });
      opts?.onUsage?.({ model, usage });
    };
    const count = (usage, complete) => {
      counted = true;
      record(candidates[i].label, usage, complete, estimateUsage([messages, base.tools], outputAllowance(candidates[i], base.maxTokens)));
      // The advisor is billed at its own model's rate, apart from the totals above.
      const advice = advisorCalls(usage);
      for (const call of advice) record('anthropic/' + (call.model || advisorTool()?.model), call, true);
      // A reply cut off part way may hide a consultation, which is billed too.
      if (!complete && !advice.length && advising && candidates[i].thinks && (asked || !base.onText)) {
        opts?.onAdvisor?.('unseen'); // tells the caller it may have been paid for
        record('anthropic/' + advisorTool().model, null, false, estimateUsage([messages], advisorTool().max_tokens));
      }
    };
    try {
      const out = await runProvider(candidates[i], messages, Object.assign({}, base, {
        timeoutMs: remaining - reserve,
        onUsage: count,
      }));
      // HEL-315: the reply repeats the canary planted in untrusted text, so the
      // model echoed or obeyed that text. Fail closed: withhold the reply, log
      // a reason code only, and do not retry on another provider.
      if (opts?.canary && replyHasCanary(out, opts.canary)) {
        resetStream();
        console.warn('[gateway] reply withheld:', { reason: CANARY_REASON, role, provider: candidates[i].label });
        const err = new Error('gateway: reply withheld (' + CANARY_REASON + ')');
        err.code = CANARY_REASON;
        throw err;
      }
      // Which provider answered (label only, e.g. anthropic/claude-haiku-5-5):
      // training pairs record it so a later export can filter by model terms.
      try { opts?.onProvider?.(candidates[i].label); } catch { /* never fail a reply over this */ }
      return out;
    } catch (e) {
      // Stopped or timed out before any reply came back, or refused by the
      // provider's filter: the prompt was still processed, so it is billed.
      if (!counted && (opts?.signal?.aborted || e?.name === 'AbortError' || e?.name === 'TimeoutError' || e?.code === 'content_filter')) count(null, false);
      opts?.signal?.throwIfAborted();
      resetStream();
      if (e && (e.code === 'content_filter' || e.code === CANARY_REASON)) throw e; // a refusal or a tripped canary: another provider must not bypass it
      lastErr = e;
      if (i < candidates.length - 1) {
        console.warn(`[gateway] ${role} provider ${candidates[i].label} failed. Trying ${candidates[i + 1].label}.`, safeError(e));
      }
    }
  }
  throw lastErr || new Error('gateway: all providers failed for role "' + role + '"');
}

// The verifier sees the advisor's whole system prompt, Vault documents
// included (up to 60,000 characters since HEL-307), so it can confirm a figure
// taken from a document rather than flag it as unsupported. The rules and figures
// alone are about 126,000 characters, and live search results come last, so the
// limit leaves room for both after a full set of documents (HEL-396).
const VERIFIER_GROUNDING_CHARS = 230000;

const VERIFIER_SYSTEM = [
  'You are a strict fact-checker for an Australian financial education assistant.',
  'You are given grounding context (authoritative FY constants and the user\'s actual financial data) and a draft answer.',
  'Check ONLY these three things:',
  '1. Numeric/math consistency inside the draft (calculations, percentages, totals).',
  '2. Every Australian figure (tax brackets, SG rate, HECS thresholds, super caps, CGT discount, key dates) matches the AUTHORITATIVE constants in the grounding. The constants ALWAYS win over any other knowledge.',
  '3. Claims about the user\'s situation match what the user said in <question> or <said_earlier>, and otherwise the user data in the grounding.',
  // HEL-375: without this the checker "corrects" an answer back to the saved profile.
  'What the user says about themselves or the person they ask for (age, family, home, work, income, balances) beats the saved user data, which can be out of date. Never flag an answer for following it, or for leaving out saved data the question does not need. If they said different things, the latest one counts. Flag a draft that uses a saved fact against what the user said, asks them to confirm something they already said, or tells them it differs from their profile or from what they said before. One exception: when the user asks what a recorded figure or saved detail of theirs is, or whether what they remember is right, the saved data is the answer, not their guess, and the draft may say that the two differ. Australian figures still come only from the constants, whatever the user says.',
  'Do NOT comment on style, tone, structure, or completeness.',
  // HEL-342: on 21 Dec 2026 a "translate into Arabic" follow-up got a member-facing
  // "correction" to $21,304, because the checker redid the tax on $95,000 of
  // wages without the standard deduction ($20,984 was right).
  'Income tax: from 2026-27, wages and salary get the standard deduction in the constants, subtracted before the tax brackets (for example $95,000 of wages is taxed on $94,000). Interest, dividends and rent do not get it. Never flag a tax figure because it applied the standard deduction to wages.',
  'When the question asks to translate, reword, shorten or repeat the previous answer, its figures come from that answer, which HelloMaal worked out with its calculators. Do not recalculate them: check only that the draft keeps the same figures as <previous_answer>.',
  'Respond with ONLY a JSON object, no prose: {"pass": true} if the draft is correct, or {"pass": false, "issues": ["specific issue with the correct value", ...]} (max 5 issues).',
].join('\n');

// A rewrite must still be the same answer with its mistakes corrected. On 20 Dec
// 2026 a member-facing one read "I don't have a new question from you, so I'll
// leave the will answer as it stands". Plain checks, no model call:
//  - it opens by talking about the review or the conversation;
//  - it is much shorter than the draft it should repeat (lib/advisor-whole-answer.js);
//  - too few of its words come from the draft or the question. Numbers don't
//    count, because they are what a correction changes. Short drafts skip this.
const REWRITE_META = /\bI (?:do not|don['’]t|did not|didn['’]t) (?:have|see|get) (?:a |any )?(?:new )?(?:question|message)|\byou (?:have not|haven['’]t|did not|didn['’]t) ask(?:ed)? (?:me )?(?:anything|a) new\b|\bno new question\b|\banswer\b.{0,80}\b(?:stands|as (?:it stands|is)|(?:is|remains) unchanged)\b|\bno changes? (?:is|are) needed\b|\bfact[- ]checker\b|\b(?:here(?:['’]s| is)|this is|below is) (?:the |my |your |a )?(?:corrected|revised|rewritten|updated) (?:answer|version|draft)\b/i;
const MIN_REWRITE_OVERLAP = 0.35;
const MIN_DRAFT_CHARS = 120; // of text the member sees
const MIN_DRAFT_WORDS = 40;
const COMMON_WORDS = new Set('about also and are because been before both but can could does doesn don each for from generally has have how into isn its just like may might more most much need not only other over same should some still such than that the their them then there these they this those through under until very was were want what when where which while will with would you your'.split(' '));
// \p{L}: members also get answers in other languages, such as Arabic.
const contentWords = (text) => new Set((String(text || '').toLowerCase().match(/\p{L}{3,}/gu) || []).filter((w) => !COMMON_WORDS.has(w)));

function isFaithfulRewrite(draft, rewrite, question) {
  const from = String(draft || '').trim();
  const to = String(rewrite || '').trim();
  if (!to) return false;
  const meta = to.slice(0, 400).match(REWRITE_META);
  if (meta && !from.toLowerCase().includes(meta[0].toLowerCase())) return false;
  if (isOnlyTail(from, to, MIN_DRAFT_CHARS)) return false;
  const before = contentWords(from);
  if (before.size < MIN_DRAFT_WORDS) return true;
  const asked = contentWords(question);
  const after = [...contentWords(to)];
  return after.length > 0 && after.filter((w) => before.has(w) || asked.has(w)).length / after.length >= MIN_REWRITE_OVERLAP;
}

// Verify a draft answer against its grounding; when issues are found, give the
// reasoner ONE revision round with the critique (a second try if the rewrite is
// not faithful). A rewrite that fails twice is dropped and `accepted` stays
// false: callers that require verification withhold the answer, others ship the
// draft. Never blocks on verifier failure — any error returns the original draft.
// Returns { text, verified, revised, issues }.
async function verifyAndRevise({ messages, draft, opts, onStep, verification }) {
  const result = { text: draft, verified: false, revised: false, issues: [], accepted: false, checker: null };
  if (!hasRole('verifier')) {
    console.log('[gateway] verifier not configured (no Anthropic or Azure key) — skipping verify pass');
    return result;
  }
  try {
    const grounding = verification?.grounding ?? messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
    const lastUserIndex = messages.map(m => m.role).lastIndexOf('user');
    const lastUser = messages[lastUserIndex];
    // The answer the question follows up on, so a translated or reworded answer
    // is checked against it rather than recalculated (HEL-342).
    const previous = [...messages.slice(0, Math.max(lastUserIndex, 0))].reverse().find(m => m.role === 'assistant' && typeof m.content === 'string' && m.content.trim());
    // What the member said in earlier turns, so a fact stated there counts too (HEL-375).
    const saidEarlier = verification ? '' : messages.slice(0, Math.max(lastUserIndex, 0))
      .filter(m => m.role === 'user' && typeof m.content === 'string' && m.content.trim())
      .map(m => m.content.trim().slice(0, 1500)).join('\n\n');
    onStep?.('verifying', 'start');
    const raw = await completeAs('verifier', [
      { role: 'system', content: verification?.instructions || VERIFIER_SYSTEM },
      {
        role: 'user',
        content:
          '<grounding>\n' + grounding.slice(0, VERIFIER_GROUNDING_CHARS) + '\n</grounding>\n\n' +
          (saidEarlier ? '<said_earlier>\n' + saidEarlier + '\n</said_earlier>\n\n' : '') +
          (previous ? '<previous_answer>\n' + previous.content.slice(0, 6000) + '\n</previous_answer>\n\n' : '') +
          '<question>\n' + String(lastUser ? lastUser.content : '').slice(0, 4000) + '\n</question>\n\n' +
          '<draft>\n' + String(draft).slice(0, 12000) + '\n</draft>',
      },
    ], { maxTokens: 4000, temperature: 0, effort: 'low', signal: opts?.signal, feature: opts?.feature, continues: true, onProvider: (label) => { result.checker = label; } }); // room for thinking before the JSON verdict
    onStep?.('verifying', 'end');

    const m = String(raw || '').match(/\{[\s\S]*\}/);
    const verdict = m ? JSON.parse(m[0]) : null;
    if (!verdict || typeof verdict.pass !== 'boolean') return result; // unparseable → ship draft
    result.verified = true;
    if (verdict.pass) {
      result.accepted = true;
      return result;
    }

    result.issues = Array.isArray(verdict.issues) ? verdict.issues.slice(0, 5).map(String) : [];
    if (opts?.verifyOnly || !result.issues.length) return result;

    onStep?.('revising', 'start');
    // Repeated only when it is a question on its own: deep research puts its web
    // evidence in the same message, which must not read as the thing to answer.
    const asked = verification ? '' : String(lastUser ? lastUser.content : '').trim();
    const question = asked.length <= 1500 ? asked : '';
    const rewriteMessages = [
      ...messages,
      { role: 'assistant', content: draft },
      {
        role: 'user',
        content:
          'This is an automatic correction step, not a new question.\n\n' +
          (question ? 'The question your answer must still answer in full:\n<question>\n' + question + '\n</question>\n\n' : '') +
          (verification
            ? 'A fact-checker found these issues with the draft compared with the provided source data:\n- '
            : 'A fact-checker reviewed your answer against the authoritative FY constants, what I told you and my saved data, and found these specific issues:\n- ') +
          result.issues.join('\n- ') +
          '\n\nWrite your whole answer again, correcting ONLY these issues. Keep everything else (length, tone, structure) the same. If an issue needs no change, keep that part as it was, but still write the whole answer. Reply with the corrected answer only — do not mention the review or this step.',
      },
    ];
    let revised = '';
    for (let attempt = 1; attempt <= 2; attempt++) {
      const text = await completeAs('reasoner', rewriteMessages, { ...opts, continues: true });
      if (isFaithfulRewrite(draft, text, question)) { revised = text; break; }
      console.warn('[gateway] dropped a rewrite that was not the same answer (attempt ' + attempt + ' of 2)');
    }
    onStep?.('revising', 'end');
    if (revised) {
      result.text = revised;
      result.revised = true;
      result.accepted = true;
    }
  } catch (e) {
    opts?.signal?.throwIfAborted();
    if (e && e.code === CANARY_REASON) throw e; // a revision that obeyed untrusted text: withhold, never ship
    const why = { ...safeError(e), ...(e && e.providerErrorType ? { type: e.providerErrorType } : {}) };
    if (opts?.requireVerification) {
      console.error('[gateway] verify pass failed (answer withheld):', why);
      throw new Error('Advisor verification failed');
    }
    console.error('[gateway] verify pass failed (shipping draft):', why);
  }
  return result;
}

// A Messages API request without tools, streaming or the advisor, for gateway.batches.
// As in anthropicComplete: headroom for thinking, and no temperature.
function plainAnthropicBody(cfg, messages, opts) {
  const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
  return {
    model: cfg.model,
    max_tokens: outputAllowance(cfg, opts.maxTokens),
    output_config: { effort: cfg.effort },
    ...(system ? { system } : {}),
    messages: anthropicTurns(messages),
  };
}

const batches = createBatches({
  config: anthropicBatchConfig, request: fetchWithTimeout, buildBody: plainAnthropicBody, outputAllowance,
  aiUsage, estimateUsage, billingStop: noteBillingStop,
});

module.exports = {
  completeAs,
  batches,
  verifyAndRevise,
  isFaithfulRewrite,
  hasRole,
  hasAdvisorModel,
  adviceOf,
  hasAnyProvider,
  resolveRole,
  resolveRoleCandidates,
  anthropicPaused,
  _setFetchForTests,
  _resetAnthropicPauseForTests,
  _azureBodyForTests: azureBody,
};
