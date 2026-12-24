'use strict';
// HEL-182: a send must settle when the provider drops the connection mid-answer.
// A promise left pending would hold the daily sweep's lock until a restart.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');

test('sendEmail rejects when the connection drops halfway through the answer', async (t) => {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => { res.writeHead(200, { 'Content-Length': 100 }); res.write('{"id":'); setTimeout(() => res.destroy(), 20); });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const { request } = https;
  const saved = { key: process.env.RESEND_API_KEY, catcher: process.env.EMAIL_CATCHER_URL };
  https.request = (o, cb) => http.request({ ...o, hostname: '127.0.0.1', port: server.address().port }, cb);
  process.env.RESEND_API_KEY = 'test-only';
  delete process.env.EMAIL_CATCHER_URL;
  t.after(() => {
    https.request = request;
    if (saved.key === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = saved.key;
    if (saved.catcher !== undefined) process.env.EMAIL_CATCHER_URL = saved.catcher;
    server.close();
  });
  const send = require('../services/email').sendEmail({ to: 'a@example.com', subject: 's', html: 'h', text: 't' });
  const outcome = await Promise.race([send.then(() => 'sent', () => 'rejected'), new Promise((r) => { setTimeout(r, 2000, 'still pending'); })]);
  assert.equal(outcome, 'rejected');
});
