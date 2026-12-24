const pool = require('./pool');

async function enqueueImportRun(userId, {
  provider,
  requestKey,
  maxAttempts = 3,
  jobType = `${provider}_import`,
  // True when an import already under way isn't enough, because it may have read
  // the provider before the change this one is for.
  startAfterNow = false,
}) {
  if (!provider) throw new Error('Import run requires provider');
  if (!requestKey) throw new Error('Import run requires requestKey');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended('import:' || $1::text || ':' || $2::text, 0))`,
      [userId, provider]
    );
    const active = await client.query(
      `SELECT run.*, job.id AS active_job_id
         FROM import_runs run
         JOIN background_jobs job ON job.id = run.background_job_id AND job.user_id = run.user_id
        WHERE run.user_id=$1 AND run.provider=$2
          AND run.status IN ('queued','running','retrying')
          AND job.status IN ('queued','running')
        ORDER BY (run.status = 'queued') DESC, run.created_at LIMIT 1`,
      [userId, provider]
    );
    if (active.rows[0] && (!startAfterNow || active.rows[0].status === 'queued')) {
      const job = (await client.query('SELECT * FROM background_jobs WHERE id = $1 AND user_id = $2', [active.rows[0].background_job_id, userId])).rows[0];
      await client.query('COMMIT');
      return { run: active.rows[0], job };
    }
    const runResult = await client.query(
      `INSERT INTO import_runs (user_id, provider, request_key)
       VALUES ($1,$2,$3)
       ON CONFLICT (user_id, provider, request_key)
       DO UPDATE SET request_key = EXCLUDED.request_key
       RETURNING *`,
      [userId, provider, requestKey]
    );
    const run = runResult.rows[0];
    if (run.background_job_id) {
      const existingJob = await client.query(
        'SELECT * FROM background_jobs WHERE id = $1 AND user_id = $2',
        [run.background_job_id, userId]
      );
      await client.query('COMMIT');
      return { run, job: existingJob.rows[0] };
    }
    const jobResult = await client.query(
      `INSERT INTO background_jobs
         (user_id, queue, job_type, payload, idempotency_key, max_attempts)
       VALUES ($1, 'imports', $5, $2::jsonb, $3, $4)
       RETURNING *`,
      [
        userId,
        JSON.stringify({ import_run_id: run.id, user_id: userId }),
        `import-run:${run.id}`,
        Math.max(1, Number(maxAttempts) || 3),
        jobType,
      ]
    );
    const job = jobResult.rows[0];
    const linked = await client.query(
      `UPDATE import_runs SET background_job_id = $2, updated_at = NOW()
        WHERE id = $1 AND user_id = $3 RETURNING *`,
      [run.id, job.id, userId]
    );
    await client.query('COMMIT');
    return { run: linked.rows[0], job };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

class ImportAttemptLostError extends Error {
  constructor() {
    super('Import run is no longer owned by this job attempt');
    this.code = 'JOB_LEASE_LOST';
  }
}

// Runs `mutation` only while `attempt` still owns the job, one import write at a
// time per member and provider. The mutation runs on its own connections, so
// this transaction must not lock the background_jobs row: the worker's heartbeat
// updates that row, and a blocked heartbeat lets the lease expire mid-import. The
// advisory lock keeps a later attempt or run waiting until this write has ended.
class ImportSupersededError extends Error {
  constructor() {
    super('A newer import has taken over');
    this.code = 'IMPORT_SUPERSEDED';
  }
}

async function withImportFence(runId, userId, attempt, mutation) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Fail and retry later rather than hold up the worker's queue for good
    // behind a write that has hung.
    await client.query(`SET LOCAL lock_timeout = '2min'`);
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended('import-write:' || user_id::text || ':' || provider, 0))
         FROM import_runs WHERE id = $1 AND user_id = $2`,
      [runId, userId]
    );
    // A separate statement, so ownership is read after any wait for the lock.
    // clock_timestamp() because NOW() is fixed at BEGIN, before that wait.
    const fence = await client.query(
      `SELECT 1
         FROM import_runs run
         JOIN background_jobs job ON job.id = run.background_job_id AND job.user_id = run.user_id
        WHERE run.id = $1 AND run.user_id = $2 AND run.status = 'running'
          AND run.active_attempt_token = $3
          AND job.status = 'running' AND job.locked_by = run.active_worker_id
          AND job.attempts = run.active_job_attempt
          AND job.lease_expires_at > clock_timestamp()`,
      [runId, userId, attempt.token]
    );
    if (!fence.rows[0]) throw new ImportAttemptLostError();
    // An import queued after a new consent can start on another server while this
    // one still runs. What this one read is older, so it must not write last.
    const newer = await client.query(
      `SELECT 1 FROM import_runs mine
         JOIN import_runs later ON later.user_id = mine.user_id AND later.provider = mine.provider AND later.id > mine.id
        WHERE mine.id = $1 AND mine.user_id = $2 AND later.status <> 'queued' LIMIT 1`,
      [runId, userId]
    );
    if (newer.rows[0]) throw new ImportSupersededError();
    const result = await mutation();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function startImportRun(runId, userId, attempt) {
  const existing = await pool.query(
    'SELECT * FROM import_runs WHERE id = $1 AND user_id = $2',
    [runId, userId]
  );
  if (!existing.rows[0]) throw new Error('Import run does not exist for this user');
  if (existing.rows[0].status === 'succeeded') return existing.rows[0];
  const { rows } = await pool.query(
    `UPDATE import_runs
        SET status = 'running', attempt_count = attempt_count + 1,
            active_attempt_token = $3, active_worker_id = $5,
            active_job_attempt = $6,
            started_at = COALESCE(started_at, NOW()), completed_at = NULL,
            last_error = NULL, updated_at = NOW()
      WHERE id = $1 AND user_id = $2
        AND status IN ('queued','running','retrying','dead')
        AND background_job_id = $4
        AND EXISTS (
          SELECT 1 FROM background_jobs job
           WHERE job.id = $4 AND job.user_id = $2 AND job.status = 'running'
             AND job.locked_by = $5 AND job.attempts = $6
             AND job.lease_expires_at > NOW()
        )
      RETURNING *`,
    [runId, userId, attempt.token, attempt.jobId, attempt.workerId, attempt.attempts]
  );
  if (!rows[0]) throw new ImportAttemptLostError();
  return rows[0];
}

async function updateImportProgress(
  runId, userId, attempt, stage, details = {}, checkpoint = {}
) {
  const { rows } = await pool.query(
    `UPDATE import_runs
        SET current_stage = $3,
            progress = progress || jsonb_build_object($3::text, $4::jsonb),
            checkpoints = CASE WHEN $5::jsonb IS NULL THEN checkpoints
              ELSE checkpoints || jsonb_build_object($3::text, $5::jsonb) END,
            updated_at = NOW()
      WHERE id = $1 AND user_id = $2 AND status = 'running'
        AND active_attempt_token = $6
        AND EXISTS (
          SELECT 1 FROM background_jobs job
           WHERE job.id = background_job_id AND job.user_id = $2 AND job.status = 'running'
             AND job.locked_by = active_worker_id
             AND job.attempts = active_job_attempt
             AND job.lease_expires_at > NOW()
        )
      RETURNING *`,
    [
      runId, userId, stage, JSON.stringify(details),
      checkpoint === null ? null : JSON.stringify(checkpoint), attempt.token,
    ]
  );
  if (!rows[0]) throw new ImportAttemptLostError();
  return rows[0];
}

async function completeImportRun(runId, userId, attempt, summary) {
  const { rows } = await pool.query(
    `UPDATE import_runs
        SET status = 'succeeded', current_stage = 'complete',
            summary = $4::jsonb, completed_at = NOW(),
            active_attempt_token = NULL, active_worker_id = NULL,
            active_job_attempt = NULL, updated_at = NOW()
      WHERE id = $1 AND user_id = $2 AND status = 'running'
        AND active_attempt_token = $3
        AND EXISTS (
          SELECT 1 FROM background_jobs job
           WHERE job.id = background_job_id AND job.user_id = $2 AND job.status = 'running'
             AND job.locked_by = active_worker_id
             AND job.attempts = active_job_attempt
             AND job.lease_expires_at > NOW()
        )
      RETURNING *`,
    [runId, userId, attempt.token, JSON.stringify(summary)]
  );
  if (!rows[0]) throw new ImportAttemptLostError();
  return rows[0];
}

async function failImportRun(runId, userId, attempt, error, willRetry) {
  const { rows } = await pool.query(
    `UPDATE import_runs
        SET status = $5, last_error = $4, active_attempt_token = NULL,
            active_worker_id = NULL, active_job_attempt = NULL,
            updated_at = NOW(),
            completed_at = CASE WHEN $5 = 'dead' THEN NOW() ELSE NULL END
      WHERE id = $1 AND user_id = $2 AND status = 'running'
        AND active_attempt_token = $3
        AND EXISTS (
          SELECT 1 FROM background_jobs job
           WHERE job.id = background_job_id AND job.user_id = $2 AND job.status = 'running'
             AND job.locked_by = active_worker_id
             AND job.attempts = active_job_attempt
             AND job.lease_expires_at > NOW()
        )
      RETURNING *`,
    [
      runId, userId, attempt.token,
      String(error?.message || error || 'Import failed').slice(0, 2000),
      willRetry ? 'retrying' : 'dead',
    ]
  );
  if (!rows[0]) throw new ImportAttemptLostError();
  return rows[0];
}

async function getImportRunForUser(runId, userId) {
  const { rows } = await pool.query(
    `SELECT run.id, run.provider, run.request_key, run.background_job_id,
            run.status, run.current_stage, run.attempt_count, run.progress,
            run.summary, run.last_error, run.started_at, run.completed_at,
            run.created_at, run.updated_at,
            job.status AS job_status, job.attempts AS job_attempts,
            job.max_attempts AS job_max_attempts, job.run_at AS next_retry_at
       FROM import_runs run
       LEFT JOIN background_jobs job ON job.id = run.background_job_id AND job.user_id = run.user_id
      WHERE run.id = $1 AND run.user_id = $2`,
    [runId, userId]
  );
  return rows[0] || null;
}

module.exports = {
  ImportAttemptLostError,
  withImportFence,
  ImportSupersededError,
  enqueueImportRun,
  startImportRun,
  updateImportProgress,
  completeImportRun,
  failImportRun,
  getImportRunForUser,
};
