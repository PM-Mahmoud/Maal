const assert = require('node:assert/strict');
const { test } = require('node:test');
const JSZip = require('jszip');
const { openBoundedDocx } = require('../services/docx-archive');
const { extractText } = require('../services/extract');

async function zipFiles(files) {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files)) zip.file(name, content);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

test('expanded bytes are limited per read and across reads, including concurrent parts', async () => {
  const buffer = await zipFiles({ 'one.xml': 'éé', 'two.xml': '1234' });
  const smallEntry = await openBoundedDocx(buffer, 3, 10);
  await assert.rejects(smallEntry.read('one.xml', 'utf8'), /expanded byte limit/);

  const smallTotal = await openBoundedDocx(buffer, 4, 7);
  assert.equal(await smallTotal.read('one.xml', 'utf8'), 'éé');
  await assert.rejects(smallTotal.read('one.xml', 'utf8'), /expanded byte limit/);

  const parallel = await openBoundedDocx(buffer, 4, 7);
  await assert.rejects(Promise.all([parallel.read('one.xml'), parallel.read('two.xml')]),
    /expanded byte limit/);
});

test('DOCX extraction works in the limited child and skips overlapping work', async () => {
  const buffer = await zipFiles({
    'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Vault example</w:t></w:r></w:p></w:body></w:document>',
  });
  const result = extractText(buffer, 'application/octet-stream', 'Example.DOCX');
  assert.equal(await extractText(buffer, 'application/octet-stream', 'Example.DOCX'), '');
  assert.equal(await result, 'Vault example');
});

test('a failed DOCX child returns no text and does not hold the parser slot', async (t) => {
  t.mock.method(console, 'error', () => {});
  assert.equal(await extractText(Buffer.from('not a ZIP'), '', 'example.docx'), '');
  const buffer = await zipFiles({
    'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Readable</w:t></w:r></w:p></w:body></w:document>',
  });
  assert.equal(await extractText(buffer, '', 'example.docx'), 'Readable');
});
