const JSZip = require('jszip');

const MiB = 1024 * 1024;

// Mammoth 1.13 accepts an already opened ZIP as input.file. All of its
// entry reads use this adapter, including parts selected by relationships.
async function openBoundedDocx(buffer, entryLimit = 8 * MiB, totalLimit = 16 * MiB) {
  const zip = await JSZip.loadAsync(buffer);
  let total = 0;
  const limitError = new Error('DOCX expanded byte limit exceeded');

  return {
    exists: (name) => zip.file(name) !== null,
    async read(name, encoding) {
      const entry = zip.file(name);
      if (!entry) throw new Error('Missing DOCX archive entry');
      // Count bytes from the inflater before keeping each chunk. ZIP size
      // headers are not a security boundary. Count repeated reads as well.
      const bytes = await new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        const stream = entry.internalStream('nodebuffer');
        stream.on('data', (chunk) => {
          size += chunk.length;
          total += chunk.length;
          if (size > entryLimit || total > totalLimit) {
            stream.pause();
            chunks.length = 0;
            reject(limitError);
          } else {
            chunks.push(chunk);
          }
        }).on('error', reject).on('end', () => {
          if (size <= entryLimit && total <= totalLimit) resolve(Buffer.concat(chunks, size));
          else reject(limitError);
        }).resume();
      });
      if (encoding === 'base64') return bytes.toString('base64');
      return encoding ? new TextDecoder(encoding).decode(bytes) : bytes;
    },
  };
}

module.exports = { openBoundedDocx };
