'use strict';
// HEL-293: the static preview's vault upload mock enforces the same multipart
// part limits as the real vault route, so crafted bodies get a 400 instead of
// making the preview process buffer extra fields, sparse arrays or files.

const assert = require('assert');
const express = require('express');
const registerVaultMocks = require('../scripts/preview-mocks/vault');

(async () => {
  const app = express();
  registerVaultMocks(app);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/v1/vault`;
  const file = () => new Blob(['hello'], { type: 'text/plain' });
  const post = async (build) => {
    const form = new FormData();
    build(form);
    const res = await fetch(url, { method: 'POST', body: form });
    return { status: res.status, body: await res.json() };
  };

  try {
    let r = await post((f) => { f.append('folderId', '1'); f.append('file', file(), 'note.txt'); });
    assert.equal(r.status, 200, 'one file and folderId is accepted');
    assert.equal(r.body.ok, true);

    r = await post((f) => { f.append('folderId', '1'); f.append('extra', 'x'); f.append('file', file(), 'note.txt'); });
    assert.equal(r.status, 400, 'a second text field is refused');

    r = await post((f) => { f.append('a[99999999]', 'x'); f.append('file', file(), 'note.txt'); });
    assert.equal(r.status, 400, 'array-index field names are refused');

    r = await post((f) => { f.append('file', file(), 'a.txt'); f.append('file', file(), 'b.txt'); });
    assert.equal(r.status, 400, 'a second file is refused');
    assert.equal(r.body.error, 'Expected one file and an optional folderId.');
  } finally {
    server.close();
  }
  console.log('✓ preview vault uploads keep the real route’s multipart limits');
})().catch((error) => { console.error(error); process.exit(1); });
