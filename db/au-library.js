'use strict';
// db/au-library.js — the AU library's page list and its chunks. Shared,
// public reference data: no per-user rows, so no user_id filter applies.

const pool = require('./pool');

async function getPage(url) {
  const { rows } = await pool.query('SELECT * FROM au_library_pages WHERE url = $1', [url]);
  return rows[0] || null;
}

async function ensurePage({ url, slug, publisher, topic }) {
  const { rows } = await pool.query(`
    INSERT INTO au_library_pages (url, slug, publisher, topic)
    VALUES ($1, $2, $3, $4)
    ON CONFLICT (url) DO UPDATE SET publisher = EXCLUDED.publisher, topic = EXCLUDED.topic, updated_at = NOW()
    RETURNING *`, [url, slug, publisher, topic]);
  return rows[0];
}

// Unchanged page: only the check time moves.
async function markChecked(id) {
  await pool.query("UPDATE au_library_pages SET status = 'ok', last_error = NULL, fetched_at = NOW(), updated_at = NOW() WHERE id = $1", [id]);
}

// A failed or gone page. A gone page also loses its chunks, so the advisor
// never quotes a page that no longer exists.
async function markProblem(page, status, error) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'UPDATE au_library_pages SET status = $2, last_error = $3, fetched_at = NOW(), updated_at = NOW(), chunk_count = CASE WHEN $2 = \'gone\' THEN 0 ELSE chunk_count END WHERE id = $1',
      [page.id, status, String(error || '').slice(0, 300)]);
    if (status === 'gone') await client.query("DELETE FROM knowledge_chunks WHERE source = 'au-library' AND article_slug = $1", [page.slug]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}

// Changed page: replace all its chunks in one transaction.
async function replaceChunks(page, { title, hash, chunks, embeddings, topic }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("DELETE FROM knowledge_chunks WHERE source = 'au-library' AND article_slug = $1", [page.slug]);
    for (let i = 0; i < chunks.length; i++) {
      await client.query(`
        INSERT INTO knowledge_chunks (article_slug, article_title, chunk_index, content, embedding, source, category, region, tags, updated_at)
        VALUES ($1, $2, $3, $4, $5::vector, 'au-library', $6, 'au', $7, NOW())
        ON CONFLICT (article_slug, chunk_index) DO UPDATE SET
          article_title = EXCLUDED.article_title, content = EXCLUDED.content, embedding = EXCLUDED.embedding,
          source = EXCLUDED.source, category = EXCLUDED.category, region = EXCLUDED.region, tags = EXCLUDED.tags, updated_at = NOW()`,
      [page.slug, title, i, chunks[i], '[' + embeddings[i].join(',') + ']', topic, [page.publisher]]);
    }
    await client.query(`
      UPDATE au_library_pages SET status = 'ok', title = $2, content_hash = $3, chunk_count = $4, last_error = NULL,
        fetched_at = NOW(), changed_at = NOW(), updated_at = NOW() WHERE id = $1`,
    [page.id, title, hash, chunks.length]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}

async function report() {
  const { rows } = await pool.query(`
    SELECT status, publisher, COUNT(*)::int AS pages, COALESCE(SUM(chunk_count), 0)::int AS chunks, MIN(fetched_at) AS oldest_check
    FROM au_library_pages GROUP BY status, publisher ORDER BY status, publisher`);
  const { rows: problems } = await pool.query(`
    SELECT url, status, last_error FROM au_library_pages WHERE status IN ('failed', 'gone') ORDER BY status, url LIMIT 100`);
  return { summary: rows, problems };
}

module.exports = { getPage, ensurePage, markChecked, markProblem, replaceChunks, report };
