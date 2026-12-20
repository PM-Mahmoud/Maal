'use strict';
// services/au-library.js — fetch the official pages on the AU library's
// reading list, keep their text as searchable chunks, and skip pages that
// have not changed (advisor plan step 3). Run by scripts/refresh-au-library.js.
//
// Only *.gov.au addresses are fetched, before and after redirects. Nothing
// about any member is sent anywhere: the requests carry no cookies or
// identifiers, and the embedding calls carry only public page text.

const L = require('../lib/au-library');
const sources = require('../lib/au-library-sources');
const { safeError } = require('../lib/safe-log');

const USER_AGENT = 'HelloMaalLibrary/1.0 (+https://www.hellomaal.com/help)';
const MIN_TEXT = 200;

async function fetchPage(url, { fetchImpl = fetch, timeoutMs = 20000 } = {}) {
  const res = await fetchImpl(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  });
  const finalUrl = res.url || url;
  if (!L.isOfficialUrl(finalUrl)) return { status: 'failed', error: 'Redirected off an official site' };
  if (res.status === 404 || res.status === 410) return { status: 'gone', error: `HTTP ${res.status}` };
  if (!res.ok) return { status: 'failed', error: `HTTP ${res.status}` };
  const type = res.headers.get('content-type') || '';
  if (!type.includes('html')) return { status: 'failed', error: `Not a web page (${type.split(';')[0] || 'unknown'})` };
  const html = await res.text();
  return { status: 'ok', html: html.slice(0, 3_000_000), finalUrl };
}

// A fetched page reduced to what the refresh needs.
function digest(page) {
  if (page.status !== 'ok' || !page.html) return page;
  return { status: 'ok', text: L.htmlToText(page.html), title: L.pageTitle(page.html), finalUrl: page.finalUrl };
}

// The reading list: single pages, then each hub and the pages it links to
// under its prefixes (breadth first, `depth` levels, `max` per hub), capped
// at MAX_PAGES overall. Hub pages are fetched here once and reused.
async function readingList({ fetchImpl, log = () => {}, maxPages = sources.MAX_PAGES } = {}) {
  const list = new Map();
  const fetched = new Map();
  const add = (url, publisher, topic) => {
    const key = L.normaliseUrl(url);
    if (list.size >= maxPages || list.has(key) || !L.isOfficialUrl(key)) return false;
    list.set(key, { url: key, publisher, topic });
    return true;
  };
  for (const p of sources.pages) add(p.url, p.publisher, p.topic);
  for (const hub of sources.hubs) {
    let frontier = [L.normaliseUrl(hub.url)];
    let count = 0;
    add(hub.url, hub.publisher, hub.topic);
    for (let level = 0; level < hub.depth && frontier.length; level++) {
      const next = [];
      for (const url of frontier) {
        let page = fetched.get(url);
        if (!page) {
          try { page = await fetchPage(url, { fetchImpl }); } catch (e) { page = { status: 'failed', error: safeError(e) }; }
          fetched.set(url, page);
        }
        if (page.status !== 'ok') { log(`hub page unavailable: ${url} (${page.error})`); continue; }
        if (page.html) {
          for (const link of L.linksUnder(page.html, page.finalUrl || url, hub.prefixes)) {
            if (count >= hub.max) break;
            if (add(link, hub.publisher, hub.topic)) { count++; next.push(link); }
          }
          // Keep only the text and title, so hundreds of pages don't sit in memory as HTML.
          fetched.set(url, digest(page));
        }
      }
      frontier = next;
    }
  }
  return { list: [...list.values()], fetched };
}

/**
 * Refresh the library. Unchanged pages cost one fetch and no embeddings.
 * opts: { dryRun, limit, fetchImpl, embed(texts) → vectors, db, log, delayMs }
 * Returns counts: { pages, changed, unchanged, failed, gone, chunks }.
 */
async function refresh(opts = {}) {
  const log = opts.log || (() => {});
  const fetchImpl = opts.fetchImpl || fetch;
  const db = opts.db || require('../db/au-library');
  const embed = opts.embed || ((texts) => require('./embeddings').embedBatch(texts, { batchSize: 16 }));
  const delayMs = opts.delayMs ?? 300;
  const { list, fetched } = await readingList({ fetchImpl, log, maxPages: opts.maxPages });
  const todo = opts.limit ? list.slice(0, opts.limit) : list;
  const counts = { pages: todo.length, changed: 0, unchanged: 0, failed: 0, gone: 0, chunks: 0, changedUrls: [] };
  log(`${list.length} pages on the reading list; checking ${todo.length}`);
  for (const item of todo) {
    let result = fetched.get(item.url);
    fetched.delete(item.url);
    if (!result) {
      try { result = digest(await fetchPage(item.url, { fetchImpl })); } catch (e) { result = { status: 'failed', error: safeError(e) }; }
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    }
    const text = result.status === 'ok' ? result.text : '';
    if (result.status === 'ok' && text.length < MIN_TEXT) result = { status: 'failed', error: 'No readable text on the page' };
    if (opts.dryRun) {
      counts[result.status === 'ok' ? 'changed' : result.status]++;
      log(`${result.status === 'ok' ? 'ok  ' : result.status}  ${item.url}${result.error ? ' (' + result.error + ')' : ''}`);
      continue;
    }
    const page = await db.ensurePage({ ...item, slug: L.slugFor(item.url) });
    if (result.status !== 'ok') {
      await db.markProblem(page, result.status, result.error);
      counts[result.status]++;
      log(`${result.status}  ${item.url} (${result.error})`);
      continue;
    }
    const hash = L.hashText(text);
    if (page.status === 'ok' && page.content_hash === hash) {
      await db.markChecked(page.id);
      counts.unchanged++;
      continue;
    }
    const title = result.title || item.url;
    const chunks = L.chunkText(text).slice(0, 60).map((c) => `${item.publisher}: ${title}\n${c}`);
    const embeddings = await embed(chunks);
    await db.replaceChunks(page, { title, hash, chunks, embeddings, topic: item.topic });
    counts.changed++;
    counts.chunks += chunks.length;
    counts.changedUrls.push(item.url);
    log(`changed  ${item.url} (${chunks.length} chunks)`);
  }
  return counts;
}

module.exports = { refresh, readingList, fetchPage, USER_AGENT };
