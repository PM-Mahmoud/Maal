// services/extract.js — pull plain text out of uploaded documents so Maal can
// actually read them (Ask Maal context + figure extraction).
//
// Text-based formats only: PDFs that have a text layer, Word (.docx), and
// CSV/TXT. Scanned PDFs and photos of statements have no text layer and need
// OCR (Azure Document Intelligence) — that's a later pass; they return ''.
//
// Heavy parsers (pdf-parse, mammoth) are lazy-required inside try/catch so a
// missing dependency or a malformed file can never crash an upload — we just
// store the file with no extracted text and the doc simply isn't readable yet.

const { safeError } = require('../lib/safe-log');
const { execFile } = require('node:child_process');
const TEXT_LIKE = /^(text\/|application\/(csv|json|xml))/i;
// Allow only one parser per web process and keep no queue of upload buffers.
let docxBusy = false;

async function extractDocx(buffer) {
  if (docxBusy) return '';
  docxBusy = true;
  try {
    return await new Promise((resolve, reject) => {
      // Linux RLIMIT_DATA also covers writable anonymous mappings (e.g. Buffers).
      // If prlimit is unavailable, extraction fails closed.
      const child = execFile('prlimit', [
        '--data=268435456:268435456', '--core=0:0', '--',
        process.execPath, '--jitless', '--max-old-space-size=96', __filename,
      ], {
        env: { MALLOC_ARENA_MAX: '2' },
        timeout: 5000,
        killSignal: 'SIGKILL',
        maxBuffer: 400000, // Up to four UTF-8 bytes per output character.
      }, (error, stdout) => {
        if (error) reject(new Error('DOCX parser failed or exceeded its limits'));
        else resolve(stdout);
      });
      // The child may exit before reading the full upload.
      child.stdin.on('error', () => {});
      child.stdin.end(buffer);
    });
  } finally {
    docxBusy = false;
  }
}

async function extractText(buffer, mime, filename) {
  if (!buffer || !buffer.length) return '';
  const name = String(filename || '').toLowerCase();
  const type = String(mime || '').toLowerCase();
  try {
    if (type === 'application/pdf' || name.endsWith('.pdf')) {
      const pdfParse = require('pdf-parse');
      // A plain Uint8Array: the parser misreads a small Buffer, which shares its
      // memory with other data, and small PDFs came back as unreadable.
      const data = await pdfParse(new Uint8Array(buffer));
      return clean(data && data.text);
    }
    if (type.indexOf('wordprocessingml') !== -1 || name.endsWith('.docx')) {
      return await extractDocx(buffer);
    }
    if (TEXT_LIKE.test(type) || name.endsWith('.csv') || name.endsWith('.txt')) {
      return clean(buffer.toString('utf8'));
    }
  } catch (e) {
    console.error('Text extraction failed:', safeError(e));
  }
  return ''; // unsupported type (xlsx, images, scans) — no readable text yet
}

function clean(s) {
  return String(s || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    // Consume the whole run even without a newline, so matching never retries its suffixes.
    .replace(/[ \t]+\n?/g, (run) => (run.endsWith('\n') ? '\n' : run))
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 100000); // hard cap so one giant doc can't bloat the row
}

module.exports = { extractText };

// Only the resource-limited child runs the DOCX parser.
if (require.main === module) {
  (async () => {
    const buffer = require('node:fs').readFileSync(0);
    const { openBoundedDocx } = require('./docx-archive');
    const mammoth = require('mammoth');
    const file = await openBoundedDocx(buffer);
    const result = await mammoth.extractRawText({ file });
    process.stdout.write(clean(result && result.value));
  })().catch(() => {
    process.exitCode = 1;
  });
}
