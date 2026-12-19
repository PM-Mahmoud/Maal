'use strict';
// services/advisor-memory.js
// Synthesizes a cross-session memory document for a user from their advisor
// conversations (specs/silvia-parity-tier1-2.md, decision 6).
//
// Runs on the CHEAP role, on a DEFERRED debounce (never per turn). Rules:
//   - Store durable CONTEXT the DB doesn't hold: goals discussed, preferences,
//     standing requests, life events. NOT live figures — those come from the
//     user's account data at answer time.
//   - Never store account numbers or raw balances (a redaction guard strips
//     anything that slips through).
// The user can inspect ("what do you remember about me?"), edit, and clear it.

const { safeError } = require('../lib/safe-log');
const gateway = require('./gateway');

const MEMORY_SECTIONS = ['Personal context', 'Financial situation', 'Preferences & instructions', 'Notable past discussions'];

// Only merge at most this often per user (debounce) — memory changes slowly and
// each merge is a model call.
const MERGE_DEBOUNCE_MS = Number(process.env.MEMORY_MERGE_DEBOUNCE_MS) || 10 * 60 * 1000;

function shouldMerge(lastMergedAt) {
  if (!lastMergedAt) return true;
  return Date.now() - new Date(lastMergedAt).getTime() >= MERGE_DEBOUNCE_MS;
}

// Redact things that must never live in memory: long digit runs (account/card
// numbers), explicit $ balances, BSBs. Belt-and-suspenders over the prompt rule.
function redactSensitive(text) {
  return String(text || '')
    .replace(/\b\d[\d\s-]{7,}\d\b/g, '[redacted]')      // 9+ digit runs (acct/card)
    .replace(/\b\d{3}-?\d{3}\b/g, '[redacted]')          // BSB-like
    .replace(/\$\s?\d[\d,]*(?:\.\d+)?/g, '[amount]');     // dollar amounts
}

// HEL-322: members often ask about situations that are not theirs ("If I rent
// out my home while I work interstate…", "Can I claim…"). Those are questions,
// not facts. Two guards keep them out of memory: the prompt rules and example
// below, and transcriptFromMessages(), which labels a user turn that is only a
// question so the model sees plainly that nothing was stated.
const QUESTION_LABEL = 'User (asked a question; states nothing about themselves): ';

const MERGE_SYSTEM = [
  'You maintain a compact long-term memory about a user of an Australian finance app, to help their advisor remember context across chats.',
  'You are given the EXISTING memory and a NEW conversation excerpt. Return the UPDATED memory as markdown with exactly these sections (omit a section only if truly empty):',
  MEMORY_SECTIONS.map((s) => '## ' + s).join('\n'),
  'Rules:',
  '- Keep it under 250 words. Merge new facts in; drop things that were corrected or are no longer true.',
  '- Record durable context: goals, plans, life events, preferences, standing instructions ("always show the math").',
  '- Only record facts the user states about themselves in their own words ("I rent out my home", "We have two kids", "I am saving for a house").',
  '- NEVER record what the user only asked about. Hypothetical or general questions ("If I…", "What if…", "What happens when…", "Can I…", "How does…", "Is it worth…") are not facts about the user and are not personal context or financial situation.',
  '- Lines labelled "' + QUESTION_LABEL.trim() + '" contain no facts about the user. Never record anything from them.',
  '- Never take facts from HelloMaal\'s replies. A reply can restate a question as if it were true ("Since you rent out your home…"); only the user\'s own statements count.',
  '- At most, a question may go under "Notable past discussions" as a topic, worded as a question ("Asked how CGT applies to renting out a home"), never as a fact.',
  '- NEVER record account numbers, card numbers, BSBs, or specific dollar balances — those live in the app, not here.',
  '- Write terse bullet points, third person ("Prefers…", "Planning to…"). No preamble, output only the markdown.',
  'Example:',
  'New conversation: "' + QUESTION_LABEL + 'If I rent out my home while I work interstate for 3 years, will I pay CGT when I sell?"',
  'Wrong: "## Personal context\n- Renting out their home while working interstate"',
  'Right: "## Notable past discussions\n- Asked how CGT applies if a home is rented out while working interstate"',
].join('\n');

// Merge existing memory + a new transcript into an updated memory doc. Returns
// the new markdown (redacted), or null if the model is unavailable / errored.
async function mergeMemory(existing, transcript) {
  if (!gateway.hasRole('cheap')) return null;
  const convo = String(transcript || '').slice(0, 6000);
  if (!convo.trim()) return null;
  let raw;
  try {
    raw = await gateway.completeAs('cheap', [
      { role: 'system', content: MERGE_SYSTEM },
      { role: 'user', content: '<existing_memory>\n' + String(existing || '(empty)').slice(0, 4000) + '\n</existing_memory>\n\n<new_conversation>\n' + convo + '\n</new_conversation>' },
    ], { maxTokens: 500, temperature: 0.2 });
  } catch (e) {
    console.error('[advisor-memory] merge failed:', safeError(e));
    return null;
  }
  const cleaned = redactSensitive(String(raw || '').trim());
  return cleaned.slice(0, 6000);
}

// Words that open a hypothetical or general question rather than a statement.
const QUESTION_OPENER = /^(?:if|what|what's|whats|how|can|could|should|would|will|is|are|am|do|does|did|when|where|which|who|why|suppose|say|hypothetically|imagine|let's say|lets say)\b/i;

// True when a user turn only asks a question and states nothing about the user:
// every sentence ends with "?" or opens with a question or hypothetical word
// ("If I sell my home…"). "I rent out my home. What can I claim?" has a
// statement, so it is not question-only.
function isQuestionOnly(text) {
  const sentences = String(text || '')
    .split(/(?<=[.?!])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!sentences.length) return false;
  return sentences.every((s) => s.endsWith('?') || QUESTION_OPENER.test(s));
}

// Format a transcript (array of {role, content}) for the merge input. A user
// turn that is only a question gets QUESTION_LABEL instead of "User: ".
function transcriptFromMessages(messages) {
  return (messages || [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && m.content)
    .map((m) => {
      if (m.role !== 'user') return 'HelloMaal: ' + String(m.content);
      return (isQuestionOnly(m.content) ? QUESTION_LABEL : 'User: ') + String(m.content);
    })
    .join('\n');
}

module.exports = { mergeMemory, shouldMerge, redactSensitive, transcriptFromMessages, isQuestionOnly, MEMORY_SECTIONS, MERGE_SYSTEM, QUESTION_LABEL };
