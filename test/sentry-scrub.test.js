'use strict';
// shared/sentry-scrub.mjs: what an error report may contain. Member data
// (amounts, account numbers, names, emails, advisor chat text, request
// bodies) must never leave in a report.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  SENTRY_DATA_COLLECTION, scrubText, scrubUrl, scrubEvent, scrubBreadcrumb, scrubValue,
} = require('../shared/sentry-scrub.cjs');

const CHAT = 'Hi Maal, I am Fatima Rahman and my salary is 128,000. Should I put 15000 into super before June? My partner Omar earns less.';

function sampleEvent() {
  return {
    event_id: 'abc',
    level: 'error',
    release: 'd97a21b',
    environment: 'production',
    server_name: 'web-1',
    user: { id: 42, email: 'fatima@example.com', username: 'Fatima Rahman', ip_address: '203.0.113.9' },
    request: {
      method: 'POST',
      url: 'https://hellomaal.com/api/v1/advisor/message?thread=7&email=fatima%40example.com',
      query_string: 'thread=7&email=fatima%40example.com',
      data: { message: CHAT, amount: 15000 },
      cookies: { 'hm.sid': 's%3Asecret' },
      headers: { cookie: 'hm.sid=s%3Asecret', authorization: 'Bearer abc', 'user-agent': 'Mozilla' },
      env: { REMOTE_ADDR: '203.0.113.9' },
    },
    transaction: 'POST /api/v1/goals/123456?x=1',
    message: 'Balance $12,345.67 for fatima@example.com',
    exception: {
      values: [{
        type: 'error',
        value: 'duplicate key value violates unique constraint "users_email_key" Key (email)=(fatima@example.com) already exists',
        stacktrace: {
          frames: [{
            filename: '/app/routes/api.js', function: 'handler', lineno: 120, colno: 5,
            context_line: "const note = 'Fatima Rahman';",
            vars: { password: 'hunter2', balance: 98765.43, body: CHAT },
          }],
        },
      }, {
        type: 'Error',
        value: `Gateway failed for prompt: ${CHAT} ${CHAT} ${CHAT}`,
      }],
    },
    breadcrumbs: [
      { category: 'console', level: 'log', message: 'Net worth 412000 for Omar' },
      { category: 'http', type: 'http', data: { method: 'GET', url: 'https://api.stripe.com/v1/customers?email=a@b.co', status_code: 500, body: 'x' } },
      { category: 'navigation', data: { from: '/app/goals?amount=5000', to: '/app/spending' } },
      { category: 'ui.click', message: 'button#pay-1234' },
    ],
    extra: { accountNumber: '062000 12345678', note: CHAT, attempt: 2, count: 1500000, nested: { bsb: '062-000', retries: 3 } },
    contexts: {
      os: { name: 'Linux', version: '6.1' },
      runtime: { name: 'node', version: 'v24.1.0' },
      response: { status_code: 500, headers: { 'set-cookie': 'x' } },
      state: { state: { value: { balance: 5000 } } },
      trace: { trace_id: 'abcd', span_id: 'ef01', data: { 'http.query': 'email=a@b.co' } },
    },
    tags: { service: 'web', phase: 'running', ref: 'acct 12345678' },
  };
}

test('every SDK collection switch is off', () => {
  assert.equal(SENTRY_DATA_COLLECTION.userInfo, false);
  assert.equal(SENTRY_DATA_COLLECTION.cookies, false);
  assert.deepEqual(SENTRY_DATA_COLLECTION.httpHeaders, { request: false, response: false });
  assert.deepEqual(SENTRY_DATA_COLLECTION.httpBodies, []);
  assert.equal(SENTRY_DATA_COLLECTION.urlQueryParams, false);
  assert.equal(SENTRY_DATA_COLLECTION.databaseQueryData, false);
  assert.equal(SENTRY_DATA_COLLECTION.stackFrameVariables, false);
  assert.deepEqual(SENTRY_DATA_COLLECTION.genAI, { inputs: false, outputs: false });
  assert.equal(SENTRY_DATA_COLLECTION.frameContextLines, 0);
});

test('the collection list names every option the installed SDK has', () => {
  // When a Sentry update adds a new kind of data collection, this fails, so
  // someone decides whether it is off before it ships.
  const dts = fs.readFileSync(
    path.join(__dirname, '..', 'node_modules', '@sentry', 'core', 'build', 'types', 'types', 'datacollection.d.ts'), 'utf8');
  const body = dts.slice(dts.indexOf('export interface DataCollection {'));
  const block = body.slice(0, body.indexOf('\n}\n'));
  const keys = [...block.matchAll(/^ {4}(\w+)\?:/gm)].map((m) => m[1]).sort();
  assert.ok(keys.length >= 10, 'could not read the SDK option list');
  assert.deepEqual(Object.keys(SENTRY_DATA_COLLECTION).sort(), keys);
});

test('scrubText removes emails, amounts, account-like numbers and Postgres values', () => {
  const out = scrubText('fatima@example.com paid $1,250.50 (AUD 300) from BSB 062-000 acct 1234 5678, TFN 123456782, phone 0412 345 678; Key (email)=(x@y.co)');
  for (const leak of ['fatima', '1,250', '1250', '062-000', '1234', '5678', '123456782', '0412', 'x@y.co', 'AUD 300']) {
    assert.ok(!out.includes(leak), `leaked ${leak}: ${out}`);
  }
  assert.match(out, /\[email\]/);
  assert.match(out, /\[amount\]/);
  assert.match(out, /=\(\[redacted\]\)/);
});

test('scrubText removes quoted values that came from a request', () => {
  assert.equal(scrubText('invalid input syntax for type uuid: "Fatima Khan"'), 'invalid input syntax for type uuid: "[text]"');
  const json = scrubText('Unexpected token \'F\', "{"balance": Fatima 12" is not valid JSON');
  for (const leak of ['Fatima', 'balance', '12']) assert.ok(!json.includes(leak), `leaked ${leak}: ${json}`);
  assert.equal(scrubText("value 'Omar Rahman' is too long"), "value '[text]' is too long");
  assert.equal(scrubText('template `hi Fatima`'), 'template "[text]"');
});

test('scrubText keeps the code facts that make an error useful', () => {
  assert.equal(scrubText("Cannot read properties of undefined (reading 'balance')"), "Cannot read properties of undefined (reading 'balance')");
  assert.equal(scrubText('Request failed with status code 502'), 'Request failed with status code 502');
  assert.equal(scrubText('require() of ES Module /app/shared/x.mjs not supported'), 'require() of ES Module /app/shared/x.mjs not supported');
});

test('scrubText removes long text, which is usually someone\'s words', () => {
  assert.equal(scrubText(CHAT.repeat(3)), '[long text removed]');
  assert.equal(scrubText(`Gateway failed for prompt: ${CHAT.repeat(3)}`), 'Gateway failed for prompt: [long text removed]');
});

test('scrubText leaves non-strings alone', () => {
  assert.equal(scrubText(undefined), undefined);
  assert.equal(scrubText(''), '');
});

test('scrubUrl drops query strings and fragments', () => {
  assert.equal(scrubUrl('https://hellomaal.com/reset-password?token=abc#x'), 'https://hellomaal.com/reset-password');
  assert.equal(scrubUrl('/app/goals/123456'), '/app/goals/[number]');
});

test('scrubEvent removes user, request data, variables and chat text', () => {
  const out = scrubEvent(sampleEvent());
  const json = JSON.stringify(out);
  for (const leak of [
    'fatima', 'Fatima', 'Rahman', 'Omar', 'salary', 'hunter2', '98765', '12,345', '12345', '15000', '128,000',
    '203.0.113', 'hm.sid', 'Bearer', 'secret', '062000', '12345678', '062-000', '412000', 'set-cookie',
    'thread=7', 'a@b.co', 'pay-1234', '1500000', '5000',
  ]) {
    assert.ok(!json.includes(leak), `leaked ${leak}`);
  }
  assert.equal(out.user, undefined);
  assert.deepEqual(out.request, { method: 'POST', url: 'https://hellomaal.com/api/v1/advisor/message' });
  assert.equal(out.transaction, 'POST /api/v1/goals/[number]');
  assert.equal(out.exception.values[0].stacktrace.frames[0].vars, undefined);
  assert.equal(out.exception.values[0].stacktrace.frames[0].context_line, undefined);
  assert.equal(out.exception.values[0].stacktrace.frames[0].lineno, 120);
  assert.equal(out.exception.values[0].stacktrace.frames[0].filename, '/app/routes/api.js');
});

test('scrubEvent keeps breadcrumbs only for navigation and network calls, without queries', () => {
  const out = scrubEvent(sampleEvent());
  assert.deepEqual(out.breadcrumbs.map((b) => b.category), ['http', 'navigation']);
  assert.deepEqual(out.breadcrumbs[0].data, { method: 'GET', status_code: 500, url: 'https://api.stripe.com/v1/customers' });
  assert.deepEqual(out.breadcrumbs[1].data, { from: '/app/goals', to: '/app/spending' });
  assert.equal(scrubBreadcrumb({ category: 'console', message: 'x' }), null);
  assert.equal(scrubBreadcrumb(null), null);
});

test('scrubEvent keeps platform contexts and drops the rest', () => {
  const out = scrubEvent(sampleEvent());
  assert.deepEqual(Object.keys(out.contexts).sort(), ['os', 'runtime', 'trace']);
  assert.deepEqual(out.contexts.os, { name: 'Linux', version: '6.1' });
  assert.equal(out.contexts.trace.data, undefined);
  assert.equal(out.tags.service, 'web');
  assert.equal(out.tags.ref, 'acct [number]');
});

test('scrubEvent filters extra data by field name and size', () => {
  const out = scrubEvent(sampleEvent());
  assert.equal(out.extra.accountNumber, '[Filtered]');
  assert.equal(out.extra.note, '[Filtered]');
  assert.equal(out.extra.attempt, 2);
  assert.equal(out.extra.count, '[number]');
  assert.deepEqual(out.extra.nested, { bsb: '[Filtered]', retries: 3 });
});

test('scrubValue stops at a fixed depth', () => {
  assert.deepEqual(scrubValue({ a: { b: { c: { d: { e: 1 } } } } }), { a: { b: { c: { d: '[Filtered]' } } } });
});

test('scrubEvent does not change the event it was given', () => {
  const event = sampleEvent();
  const before = JSON.stringify(event);
  scrubEvent(event);
  assert.equal(JSON.stringify(event), before);
});
