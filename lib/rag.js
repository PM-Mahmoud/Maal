'use strict';

// lib/rag.js
// Retrieval-Augmented Generation — semantic search over the knowledge_chunks table.
// retrieveAndFormat() is called from services/advisor.js chat().
//
// retrieve(query, opts) → array of chunk objects for prompt injection
// buildKnowledgeSection(chunks) → formatted string ready to append to a system prompt

const { safeError } = require('./safe-log');
const { embedText, hasEmbeddings } = require('../services/embeddings');
const db = require('../db/pool');

// Retrieve the most semantically relevant knowledge chunks for a query.
// @param {string} query — the user's question or a summary of the request
// @param {object} opts
// @param {number} [opts.topK=5]       — number of chunks to return
// @param {number} [opts.minScore=0.3] — minimum cosine similarity (0–1)
// @param {string} [opts.category]     — filter to a specific category
// @param {string} [opts.region]       — filter to a specific region ('au', 'global', 'us', etc.)
// @param {number} [opts.perArticle=2] — most chunks from any one page or article
// @returns {Promise<Array<{id, article_title, article_slug, content, category, region, score}>>}
async function retrieve(query, { topK = 5, minScore = 0.30, category = null, region = null, perArticle = 2, signal } = {}) {
  if (!hasEmbeddings()) return [];
  if (!query || !query.trim()) return [];

  let embedding;
  try {
    embedding = await embedText(query.trim().slice(0, 1000), { signal });
  } catch (e) {
    signal?.throwIfAborted();
    console.error('[rag] embed error:', safeError(e));
    return [];
  }

  signal?.throwIfAborted();
  const vectorLiteral = '[' + embedding.join(',') + ']';

  // Build WHERE clause for optional filters
  const conditions = [`1 - (k.embedding <=> $1::vector) >= $2`];
  const params = [vectorLiteral, minScore];
  if (category) { conditions.push(`k.category = $${params.length + 1}`); params.push(category); }
  if (region)   { conditions.push(`k.region = $${params.length + 1}`);   params.push(region); }
  // Library chunks count while their page exists: a page that failed its
  // last check keeps the text it last had, a page that 404s ('gone') loses
  // its chunks, and this also hides any left over or without a page row.
  conditions.push(`(k.source <> 'au-library' OR p.status IN ('ok', 'failed'))`);

  const sql = `
    SELECT
      k.id,
      k.article_title,
      k.article_slug,
      k.content,
      k.category,
      k.region,
      k.source,
      p.url,
      p.publisher,
      1 - (k.embedding <=> $1::vector) AS score
    FROM knowledge_chunks k
    LEFT JOIN au_library_pages p ON k.source = 'au-library' AND p.slug = k.article_slug
    WHERE ${conditions.join(' AND ')}
    ORDER BY k.embedding <=> $1::vector
    LIMIT $${params.length + 1}
  `;
  // Fetch extra candidates so one long page can't fill every slot.
  params.push(Math.min(topK * 4, 40));

  try {
    const { rows } = await db.query(sql, params);
    return diversify(rows, topK, perArticle);
  } catch (e) {
    console.error('[rag] query error:', safeError(e));
    return [];
  }
}

// Best matches first, at most `perArticle` from any one page, so a two-part
// question gets passages (and source chips) for both parts.
function diversify(rows, topK, perArticle = 2) {
  const out = [];
  const used = new Map();
  for (const r of rows || []) {
    const n = used.get(r.article_slug) || 0;
    if (n >= perArticle) continue;
    used.set(r.article_slug, n + 1);
    out.push(r);
    if (out.length >= topK) break;
  }
  return out;
}

// The page text of the retrieved chunks, without the rules around it.
// Deduplicates by article — if multiple chunks from same article, groups them.
function knowledgeExcerpts(chunks) {
  if (!chunks || !chunks.length) return '';

  // Group by article
  const byArticle = new Map();
  for (const chunk of chunks) {
    const key = chunk.article_slug;
    if (!byArticle.has(key)) {
      const official = chunk.source === 'au-library' && chunk.url;
      byArticle.set(key, {
        title: official ? `${chunk.publisher}: ${chunk.article_title} (${chunk.url})` : chunk.article_title,
        excerpts: [],
      });
    }
    byArticle.get(key).excerpts.push(chunk.content);
  }

  const parts = [];
  for (const [, article] of byArticle) {
    parts.push(`### ${article.title}\n${article.excerpts.join('\n\n')}`);
  }
  return parts.join('\n\n');
}

// Format retrieved chunks into a prompt-ready string.
function buildKnowledgeSection(chunks) {
  if (!chunks || !chunks.length) return '';

  return (
    '\n\n--- KNOWLEDGE BASE (use these facts to ground your answer) ---\n' +
    'The following excerpts are from HelloMaal\'s verified knowledge base. Excerpts whose title names a publisher and an address are from that official page (the HelloMaal AU library, refreshed from the source). ' +
    'Prefer these over your training data when answering. When you use a fact from an official page, name the publisher and page in your answer (for example "the ATO\'s page on the CGT discount").\n\n' +
    knowledgeExcerpts(chunks) +
    '\n--- END KNOWLEDGE BASE ---'
  );
}

// Site names as they appear at the end of a page's own <title>, by publisher.
const SITE_NAMES = {
  'ATO': ['australian taxation office', 'ato'],
  'Services Australia': ['services australia'],
  'Moneysmart': ['moneysmart', 'moneysmart.gov.au'],
};

// A page title without the trailing site name, which the chip already says as
// its publisher: "Payments from super | Australian Taxation Office" becomes
// "Payments from super". Services Australia titles also carry the section
// before the site name ("Page - Age Pension - Services Australia"); that goes too.
function cleanTitle(publisher, title) {
  const text = String(title || '').trim();
  const parts = text.split(/ ([|–—-]) /); // text, separator, text, separator, text
  const names = SITE_NAMES[publisher] || [String(publisher || '').toLowerCase()];
  if (parts.length < 3 || !names.includes(parts[parts.length - 1].trim().toLowerCase())) return text;
  parts.splice(-2);
  if (publisher === 'Services Australia' && parts.length >= 3) parts.splice(-2);
  // Rejoin with the page's own separators, so a dash inside the title stays.
  return parts.map((p, i) => (i % 2 ? ` ${p} ` : p)).join('').trim() || text;
}

// A chip tells the member "this answer is based on that page", so it needs a
// closer match than background context does (retrieval keeps chunks from 0.35).
// The floor drops weak matches; the margin drops a page that trails well behind
// the best chunk. Both are cosine similarity, and are first settings: they have
// not been tuned against logged scores.
const CHIP_MIN_SCORE = 0.45;
const CHIP_MAX_GAP = 0.12;

// The chunks close enough to the question to be shown as a source.
function chipChunks(chunks) {
  const scored = (chunks || []).filter((c) => Number.isFinite(c.score));
  const top = Math.max(...scored.map((c) => c.score));
  return scored.filter((c) => c.score >= CHIP_MIN_SCORE && top - c.score <= CHIP_MAX_GAP);
}

// The official pages behind a set of chunks, for the answer's source chips:
// one entry per page, best match first, at most `max`.
function officialSources(chunks, max = 3) {
  const out = [];
  const seen = new Set();
  for (const c of chunks || []) {
    if (c.source !== 'au-library' || !c.url || seen.has(c.url)) continue;
    seen.add(c.url);
    out.push({ label: `${c.publisher}: ${cleanTitle(c.publisher, c.article_title)}`, url: c.url });
    if (out.length >= max) break;
  }
  return out;
}

// Convenience: retrieve then format in one call. `sources` are the chips to
// show; `hasOfficialPage` says whether any official page is in the context,
// even one too weak for a chip.
async function retrieveAndFormat(query, opts) {
  const chunks = await retrieve(query, opts);
  return {
    chunks,
    section: buildKnowledgeSection(chunks),
    excerpts: knowledgeExcerpts(chunks),
    sources: officialSources(chipChunks(chunks)),
    hasOfficialPage: officialSources(chunks, 1).length > 0,
  };
}

module.exports = { retrieve, buildKnowledgeSection, knowledgeExcerpts, retrieveAndFormat, officialSources, chipChunks, cleanTitle, diversify };
