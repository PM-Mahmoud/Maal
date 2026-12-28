// db/research.js — persisted Research reports.

const { pool } = require('./auth');

async function createReport(userId, question) {
  const r = await pool.query(
    `INSERT INTO research_reports (user_id, question, status) VALUES ($1, $2, 'pending') RETURNING id`,
    [userId, question]
  );
  return r.rows[0].id;
}

async function completeReport(id, userId, report, sources) {
  await pool.query(
    `UPDATE research_reports
        SET status = 'complete', report = $2, sources = $3, completed_at = NOW()
      WHERE id = $1 AND user_id = $4`,
    [id, report, JSON.stringify(sources || []), userId]
  );
}

async function failReport(id, userId, message) {
  await pool.query(
    `UPDATE research_reports SET status = 'error', report = $2, completed_at = NOW() WHERE id = $1 AND user_id = $3`,
    [id, message || 'Research failed.', userId]
  );
}

// Pure: turn the Markdown-ish report string (produced by services/research.js)
// into the structured body the React report view renders. Splits on markdown
// headings (#/##/###) into sections; text before the first heading becomes the
// summary; sources are listed under considerations. Kept pure + testable.
function researchBodyFromReport(question, reportText, sources) {
  const text = String(reportText || '').trim();
  const rawSources = typeof sources === 'string' ? safeParse(sources) : (sources || []);
  const sections = [];
  let summary = '';
  let cur = null;
  for (const line of text.split('\n')) {
    const h = line.match(/^\s{0,3}#{1,3}\s+(.*)$/);
    if (h) {
      if (cur) sections.push(cur);
      cur = { heading: h[1].trim(), body: '' };
    } else if (cur) {
      cur.body += (cur.body ? '\n' : '') + line;
    } else {
      summary += (summary ? '\n' : '') + line;
    }
  }
  if (cur) sections.push(cur);
  for (const s of sections) s.body = s.body.trim();
  if (!sections.length && text) {
    sections.push({ heading: 'Report', body: text });
    summary = '';
  }
  // Sources are deliberately NOT surfaced to the user — they asked not to receive a
  // sources/resources report. (rawSources stays available server-side if ever needed.)
  void rawSources;
  return { title: question, summary: summary.trim(), sections, key_facts: [], risks: [], considerations: '' };
}

function safeParse(s) { try { return JSON.parse(s); } catch { return []; } }

// ─── Deep research jobs (PR 8) — async pipeline tracking ────────────────────
// A job row tracks the phase/status of a background research run; the finished
// report still lands in research_reports (report_id links them). Member writes
// are scoped by user_id (ownership = IDOR guard).

async function setJobPhase(id, userId, phase) {
  await pool.query(
    `UPDATE research_jobs SET phase = $2, updated_at = NOW() WHERE id = $1 AND user_id = $3`,
    [id, phase, userId]
  );
}

async function completeJob(id, userId, reportId, result) {
  await pool.query(
    `UPDATE research_jobs
        SET status = 'complete', phase = 'done', report_id = $2,
            result = $3, updated_at = NOW(), completed_at = NOW()
      WHERE id = $1 AND user_id = $4
        AND ($2 IS NULL OR EXISTS (SELECT 1 FROM research_reports WHERE id = $2 AND user_id = $4))`,
    [id, reportId || null, result ? JSON.stringify(result) : null, userId]
  );
}

async function failJob(id, userId, message) {
  await pool.query(
    `UPDATE research_jobs
        SET status = 'error', error = $2, updated_at = NOW(), completed_at = NOW()
      WHERE id = $1 AND user_id = $3`,
    [id, String(message || 'Research failed.').slice(0, 500), userId]
  );
}

// On server boot, a job left 'running' can only be an orphan from a killed
// process (the pipeline runs in-process). Mark them errored so the client can
// offer a retry instead of polling forever. Returns the count reaped.
async function markOrphanJobsFailed() {
  const r = await pool.query(
    `UPDATE research_jobs
        SET status = 'error', error = 'Interrupted — please run this research again.',
            updated_at = NOW(), completed_at = NOW()
      WHERE status = 'running'`
  );
  return r.rowCount || 0;
}

module.exports = {
  createReport, completeReport, failReport,
  researchBodyFromReport,
  setJobPhase, completeJob, failJob, markOrphanJobsFailed,
};
