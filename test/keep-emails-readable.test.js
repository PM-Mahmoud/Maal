const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const express = require('express');
const { keepEmailsReadable, keepEmailsInViews } = require('../lib/keep-emails-readable');

test('wraps the body once and leaves other text alone', () => {
  assert.equal(
    keepEmailsReadable('<head></head><body class="x"><a>a@b.co</a></body></html>'),
    '<head></head><body class="x"><!--email_off--><a>a@b.co</a><!--/email_off--></body></html>'
  );
  // İ gets longer in lower case, which once put the closing comment in the wrong place.
  assert.equal(keepEmailsReadable('<body>İ a@b.co</body>'), '<body><!--email_off-->İ a@b.co<!--/email_off--></body>');
  assert.equal(keepEmailsReadable('no page here'), 'no page here');
});

test('rendered pages are wrapped, and errors and callbacks still work', async (t) => {
  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views'));
  app.use(require('express-ejs-layouts'));
  app.use(keepEmailsInViews);
  app.get('/ok', (_req, res) => res.status(201).render('not-found', { layout: false }));
  app.get('/bad', (_req, res) => res.render('no-such-view', { layout: false }));
  app.get('/own', (_req, res) => res.render('not-found', { layout: false }, (_e, html) => res.send(`own:${html}`)));
  app.use((_err, _req, res, _next) => res.status(500).send('error handler'));
  const server = app.listen(0);
  t.after(() => server.close());
  const get = async (p) => { const r = await fetch(`http://127.0.0.1:${server.address().port}${p}`); return [r.status, await r.text(), r.headers.get('content-type')]; };

  const [status, html, type] = await get('/ok');
  assert.equal(status, 201);
  assert.match(type, /text\/html/);
  assert.match(html, /<body[^>]*><!--email_off-->[\s\S]*<!--\/email_off--><\/body>/);
  assert.deepEqual((await get('/bad')).slice(0, 2), [500, 'error handler']);
  assert.doesNotMatch((await get('/own'))[1], /email_off/);
});
