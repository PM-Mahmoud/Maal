// GENERATED from shared/pdf-text.mjs by scripts/build-shared-cjs.js. Do not edit:
// change the .mjs file and run `node scripts/build-shared-cjs.js`.
'use strict';
// shared/pdf-text.mjs: what the standard PDF fonts can draw. The will PDFs
// (lib/estate-will-pdf.js) print through pdfText; the will builder and the
// server use unprintable() to ask for English letters instead of letting words
// disappear from a will. Tested in test/pdf-text.test.js.

// WinAnsi (the standard PDF fonts) covers Latin-1 plus curly quotes and dashes.
const AS_IS = "‘’“”–—…•€";
const SWAPS = {
  "Ł": "L", "ł": "l", "Đ": "D", "đ": "d", "ı": "i", "Ħ": "H", "ħ": "h", "Œ": "OE", "œ": "oe",
  "−": "-", "‐": "-", "‑": "-", "‒": "-", "⅓": "1/3", "′": "'", "″": '"', "ʼ": "’", "ʻ": "‘", "ʾ": "’", "ʿ": "‘", "\t": " ",
};
// Nothing is lost when these go: control and invisible characters, and emoji.
const DROPPED = /^[\p{Cc}\p{Cf}\p{Variation_Selector}\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u20e3]$/u;

/** One character as the PDF fonts can draw it, "" to drop it, or null when it can't be drawn. */
function drawn(ch) {
  const code = ch.codePointAt(0);
  if (SWAPS[ch] !== undefined) return SWAPS[ch];
  if ((code >= 0x20 && code < 0x7f) || (code >= 0xa0 && code <= 0xff && code !== 0xad) || AS_IS.includes(ch)) return ch;
  if (DROPPED.test(ch)) return "";
  const base = ch.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  return /^[\x20-\x7e]+$/.test(base) ? base : null;
}

/** Text as it prints: anything the fonts can't draw is left out. */
function pdfText(s) {
  return Array.from(String(s == null ? "" : s).normalize("NFC")).map((ch) => drawn(ch) ?? "").join("");
}

/** The first word that would lose letters in a PDF, or "" when all of it prints. */
function unprintable(s) {
  return String(s == null ? "" : s).normalize("NFC").split(/\s+/).find((word) => Array.from(word).some((ch) => drawn(ch) === null)) || "";
}

module.exports = { pdfText, unprintable };
