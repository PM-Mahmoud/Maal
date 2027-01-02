'use strict';
// lib/advisor-whole-answer.js (HEL-466): tells a whole answer from its tail.
//
// An answer is sometimes written in more than one model call: again after a live
// search, after a calculator ran, or to fix what the fact-check found. On 1 Jan
// 2027 two answers reached the member as their closing paragraph alone, and one
// of them never said that a Bitcoin giveaway was a scam. A later text that is
// much shorter than the one it replaces is taken as the rest of it, not a new one.
//
// The ``` blocks for charts and follow-up buttons don't count. They are about as
// long as a closing paragraph, so they made one look like a whole short answer.

const MIN_WHOLE_CHARS = 300; // a shorter first text may be only a lead-in
const MIN_KEPT = 0.4;

/** The words the member sees, without the chart and follow-up blocks. */
const visibleText = (text) => String(text || '').replace(/```maal-[\s\S]*?(?:```|$)/g, '').trim();

/**
 * True when `later` is too short to stand in for the full answer in `earlier`.
 * `min` is lower where `earlier` is known to be an answer and not a lead-in.
 */
function isOnlyTail(earlier, later, min = MIN_WHOLE_CHARS) {
  const before = visibleText(earlier).length;
  return before >= min && visibleText(later).length < before * MIN_KEPT;
}

const FIGURE = /\$\d[\d,.]*\d|\$\d|\d[\d,.]*%/g;
/** True when `later` gives a dollar figure or rate that `earlier` didn't, so it is an answer of its own. */
const addsFigure = (earlier, later) => (visibleText(later).match(FIGURE) || []).some((f) => !String(earlier || '').includes(f));

module.exports = { isOnlyTail, addsFigure, visibleText };
