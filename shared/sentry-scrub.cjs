// GENERATED from shared/sentry-scrub.mjs by scripts/build-shared-cjs.js. Do not edit:
// change the .mjs file and run `node scripts/build-shared-cjs.js`.
'use strict';
// shared/sentry-scrub.mjs — what HelloMaal lets out to the error monitor.
// Used by the server (through the generated shared/sentry-scrub.cjs) and by
// the browser app, so both strip the same things. Pure, no I/O.
//
// Rule: an error report carries code facts (error type, stack frames, route
// pattern, release), never member data. So it drops request bodies, headers,
// cookies, query strings, user details, local variables, console breadcrumbs
// and any extra field whose name suggests money or a person, and it rewrites
// what text is left: emails, dollar amounts, decimals, any run of 4+ digits
// (account, card, BSB, TFN, phone, balance), quoted values and Postgres
// "Key (x)=(value)" details. Long text is removed, because a long string in an error is
// usually someone's words (an advisor message or a document).
//
// Best effort: a regex cannot find people's names, which is why bodies and
// named fields are dropped instead of cleaned. Covered by
// test/sentry-scrub.test.js.

// What the SDK may collect on its own (Sentry SDK v11 `dataCollection`,
// which replaced `sendDefaultPii`). Everything is off, source lines included:
// a stack frame still names the file and line. test/sentry-scrub.test.js
// fails when an SDK update adds a key that is not listed here.
const SENTRY_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: { request: false, response: false },
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 0,
};

const SCRUB_MAX_TEXT = 300;

const EMAIL = /[A-Z0-9._%+-]{1,64}@[A-Z0-9.-]{1,253}\.[A-Z]{2,63}/gi;
const PG_DETAIL = /=\([^)]*\)/g;
// Quoted text in an error is often a value from the request ("invalid input
// syntax for type uuid: "Fatima Khan"", a JSON parse error quoting the body).
// Double-quoted and backtick text always goes. Single-quoted text stays only
// when it looks like a code name ("reading 'balance'"); a single word that is
// someone's name in single quotes cannot be told apart and stays.
// Greedy within a line: quotes inside quotes (a JSON body) go as one.
const DOUBLE_QUOTED = /"[^\n]{0,2000}"|`[^\n]{0,2000}`/g;
const SINGLE_QUOTED = /'([^'\n]{1,2000})'/g;
const CODE_NAME = /^[A-Za-z_$][\w$.\-/]{0,60}$/;
const URL_QUERY = /(\bhttps?:\/\/[^\s?#"'<>]*|(?:^|\s)\/[^\s?#"'<>]*)\?[^\s#"'<>]*/g;
const MONEY = /(?:A?\$|AUD\s?)\s?-?\d[\d,]*(?:\.\d+)?/gi;
const DECIMAL = /\b\d+[.,]\d+(?:[.,]\d+)*\b/g;
// 4+ digits, single spaces, hyphens, dots or commas allowed between them.
const DIGIT_RUN = /\d(?:[ \u00A0.,-]?\d){3,}/g;

// Field names whose values are dropped wherever they appear in extra data,
// contexts or breadcrumb data.
const SENSITIVE_KEY = /amount|balance|value|price|cost|salary|income|wage|total|sum|net.?worth|super|debt|loan|mortgage|name|email|phone|mobile|address|postcode|dob|birth|account|bsb|tfn|abn|card|iban|password|passw|secret|token|auth|cookie|session|body|content|message|prompt|reply|answer|question|text|description|memo|note|transaction|payee|merchant|query|search|data|ip/i;

// Contexts that describe the platform, not the person.
const SAFE_CONTEXTS = new Set(['os', 'runtime', 'app', 'device', 'browser', 'culture', 'trace', 'cloud_resource', 'react', 'monitoring']);
const PLATFORM_KEY = /^(?:name|version|type|family|model|arch|kernel_version|build|app_start_time|app_memory|timezone|locale|trace_id|span_id|parent_span_id|op|status|origin)$/;
const SAFE_BREADCRUMBS = new Set(['navigation', 'http', 'fetch', 'xhr']);

function quotedLiteral(match, inner) {
  return CODE_NAME.test(inner) && !/\d{4}/.test(inner) ? match : "'[text]'";
}

/** Error text with identifiers, amounts and long runs of digits replaced. */
function scrubText(text) {
  if (typeof text !== 'string' || !text) return text;
  let out = text.length > SCRUB_MAX_TEXT * 4 ? text.slice(0, SCRUB_MAX_TEXT * 4) : text;
  out = out
    .replace(EMAIL, '[email]')
    .replace(PG_DETAIL, '=([redacted])')
    .replace(DOUBLE_QUOTED, '"[text]"')
    .replace(SINGLE_QUOTED, quotedLiteral)
    .replace(URL_QUERY, '$1?[query]')
    .replace(MONEY, '[amount]')
    .replace(DECIMAL, '[number]')
    .replace(DIGIT_RUN, '[number]');
  if (out.length > SCRUB_MAX_TEXT) {
    // Code errors are short. Long text is usually someone's words (an
    // advisor message, a document), and names cannot be found by pattern, so
    // keep only a short label before the first colon, if there is one.
    const label = /^([^:\d]{1,60}):\s/.exec(out);
    return `${label ? `${label[1]}: ` : ''}[long text removed]`;
  }
  return out;
}

/** A URL or path with its query string and fragment removed, then scrubbed. */
function scrubUrl(url) {
  if (typeof url !== 'string' || !url) return url;
  return scrubText(url.replace(/[?#].*$/s, ''));
}

/** Extra data, tags or contexts: sensitive keys dropped, strings scrubbed. */
function scrubValue(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return scrubText(value);
  if (typeof value === 'number') return Number.isInteger(value) && Math.abs(value) < 1000 ? value : '[number]';
  if (typeof value === 'boolean') return value;
  if (depth >= 4) return '[Filtered]';
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => scrubValue(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).slice(0, 50)) {
      out[key] = SENSITIVE_KEY.test(key) ? '[Filtered]' : scrubValue(value[key], depth + 1);
    }
    return out;
  }
  return '[Filtered]';
}

/** A breadcrumb that may be sent, or null to drop it. */
function scrubBreadcrumb(crumb) {
  if (!crumb || !SAFE_BREADCRUMBS.has(crumb.category)) return null;
  const data = crumb.data || {};
  const kept = {};
  if (typeof data.method === 'string') kept.method = data.method;
  if (Number.isInteger(data.status_code)) kept.status_code = data.status_code;
  if (typeof data.url === 'string') kept.url = scrubUrl(data.url);
  if (typeof data.from === 'string') kept.from = scrubUrl(data.from);
  if (typeof data.to === 'string') kept.to = scrubUrl(data.to);
  return {
    type: crumb.type,
    category: crumb.category,
    level: crumb.level,
    timestamp: crumb.timestamp,
    data: kept,
  };
}

function scrubException(ex) {
  const out = { ...ex, value: scrubText(ex.value) };
  if (ex.stacktrace && Array.isArray(ex.stacktrace.frames)) {
    out.stacktrace = {
      ...ex.stacktrace,
      frames: ex.stacktrace.frames.map((frame) => {
        // Never variables or source lines, whatever the SDK settings say.
        const { vars, pre_context, context_line, post_context, ...rest } = frame;
        return rest;
      }),
    };
  }
  if (ex.mechanism && ex.mechanism.data) out.mechanism = { ...ex.mechanism, data: scrubValue(ex.mechanism.data) };
  return out;
}

/** The event to send (a new object), with member data removed. */
function scrubEvent(event) {
  if (!event || typeof event !== 'object') return event;
  const out = { ...event };
  delete out.user;
  delete out.extra;
  if (event.extra) out.extra = scrubValue(event.extra);

  if (event.request) {
    const req = {};
    if (typeof event.request.method === 'string') req.method = event.request.method;
    if (typeof event.request.url === 'string') req.url = scrubUrl(event.request.url);
    out.request = req;
  }
  if (typeof event.transaction === 'string') out.transaction = scrubUrl(event.transaction);
  if (typeof event.message === 'string') out.message = scrubText(event.message);
  if (event.logentry) {
    out.logentry = { message: scrubText(event.logentry.message || event.logentry.formatted || '') };
  }
  if (event.exception && Array.isArray(event.exception.values)) {
    out.exception = { ...event.exception, values: event.exception.values.map(scrubException) };
  }
  if (Array.isArray(event.breadcrumbs)) {
    out.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb).filter(Boolean);
  }
  if (event.contexts) {
    const contexts = {};
    for (const key of Object.keys(event.contexts)) {
      if (SAFE_CONTEXTS.has(key)) contexts[key] = scrubContext(event.contexts[key]);
    }
    out.contexts = contexts;
  }
  if (event.tags) {
    const tags = {};
    for (const key of Object.keys(event.tags)) {
      const v = event.tags[key];
      tags[key] = typeof v === 'string' ? scrubText(v) : v;
    }
    out.tags = tags;
  }
  return out;
}

// Platform contexts keep their shape; only strings are scrubbed, and any
// field whose name suggests member data is dropped.
function scrubContext(ctx) {
  if (!ctx || typeof ctx !== 'object') return ctx;
  const out = {};
  for (const key of Object.keys(ctx)) {
    const v = ctx[key];
    if (key === 'componentStack' && typeof v === 'string') out[key] = v.slice(0, 2000);
    // Platform facts (OS, runtime and browser names and versions, trace ids)
    // are kept as they are: scrubbing would turn "v24.1.0" into a number.
    else if (PLATFORM_KEY.test(key)) out[key] = typeof v === 'string' ? v.slice(0, 200) : (typeof v === 'object' ? '[Filtered]' : v);
    else if (SENSITIVE_KEY.test(key)) continue;
    else out[key] = typeof v === 'object' ? '[Filtered]' : (typeof v === 'string' ? scrubText(v) : v);
  }
  return out;
}

module.exports = { SENTRY_DATA_COLLECTION, SCRUB_MAX_TEXT, scrubText, scrubUrl, scrubValue, scrubBreadcrumb, scrubEvent };
