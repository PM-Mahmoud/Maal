const pool = require('./pool');

// Financial health steps (lib/health-steps.js). One transaction:
//  1. upsert every current step, detail refreshed. Its status stays, except
//     that a done step comes back when its ask has changed (a new savings
//     milestone, a will still to sign) or when it closed itself and the
//     problem is back, and so does one that had stopped applying,
//  2. close open steps whose condition has cleared as done, with an event
//     and, where the step tracks a score rule, a measured outcome,
//  3. close open steps that no longer apply to the member (`cleared`),
//  4. retire open steps from the old one-per-part generator ("health:*").
async function syncSteps(userId, steps, resolved, measuredAt, outcomes = {}, cleared = []) {
  const client = await pool.connect();
  const rows = [];
  try {
    await client.query('BEGIN');
    const { rows: closed } = await client.query(
      `SELECT id,source_key,detail,status,dismiss_reason FROM recommendations
        WHERE user_id=$1 AND source_key = ANY($2::text[]) AND (status='completed' OR dismiss_reason='cleared') FOR UPDATE`,
      [userId, steps.map((s) => s.source_key)]);
    for (const old of closed) {
      const step = steps.find((s) => s.source_key === old.source_key);
      const was = old.detail || {};
      const newAsk = !!was.ask && !!step.ask && was.ask !== step.ask;
      if (old.dismiss_reason !== 'cleared' && !was.closed_itself && !newAsk) continue;
      await client.query("UPDATE recommendations SET status='pending',dismiss_reason=NULL,implemented_at=NULL WHERE id=$1 AND user_id=$2", [old.id, userId]);
      await client.query('INSERT INTO recommendation_events(recommendation_id,user_id,from_status,to_status,occurred_at) VALUES($1,$2,$3,$4,$5)',
        [old.id, userId, old.status, 'pending', measuredAt]);
    }
    for (const step of steps) {
      const detail = {
        ask: step.ask || null, part: step.part, lift: step.lift, due: step.due, about: step.about || null, rows: step.rows || [], note: step.note || null,
        considerations: step.considerations || [], link: step.link || null, source: step.source || null, metric: step.metric || null,
      };
      const result = await client.query(`
      INSERT INTO recommendations
        (user_id,category,title,description,priority,impact,source_key,impact_score,urgency_score,confidence_score,effort_score,rank_score,ranking,baseline,target,detail)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
      ON CONFLICT (user_id,source_key) WHERE source_key IS NOT NULL DO UPDATE SET
        category=EXCLUDED.category,title=EXCLUDED.title,description=EXCLUDED.description,
        impact=EXCLUDED.impact,impact_score=EXCLUDED.impact_score,urgency_score=EXCLUDED.urgency_score,
        confidence_score=EXCLUDED.confidence_score,effort_score=EXCLUDED.effort_score,
        rank_score=EXCLUDED.rank_score,ranking=EXCLUDED.ranking,target=EXCLUDED.target,detail=EXCLUDED.detail,
        baseline=CASE WHEN recommendations.status IN ('pending','dismissed') THEN EXCLUDED.baseline ELSE recommendations.baseline END,
        updated_at=NOW()
      RETURNING *`, [userId, step.category, step.title, step.description, step.rank <= 2 ? 'high' : 'medium', step.impact, step.source_key,
        step.impact, step.urgency, step.confidence, step.effort, step.rank_score, step.ranking, step.baseline || {}, step.target || null, detail]);
      rows.push(result.rows[0]);
    }
    for (const sourceKey of resolved || []) {
      const done = (await client.query(`
        WITH candidate AS (
          SELECT id,status AS previous_status FROM recommendations
          WHERE user_id=$1 AND source_key=$2 AND status IN ('pending','in_progress') FOR UPDATE
        ), updated AS (
          UPDATE recommendations r SET status='completed',implemented_at=$3,updated_at=$3,
            detail=COALESCE(r.detail,'{}'::jsonb) || '{"closed_itself":true}'::jsonb
          FROM candidate c WHERE r.id=c.id AND r.user_id=$1
          RETURNING r.*,c.previous_status
        )
        SELECT * FROM updated`, [userId, sourceKey, measuredAt])).rows[0];
      if (!done) continue;
      await client.query('INSERT INTO recommendation_events(recommendation_id,user_id,from_status,to_status,occurred_at) VALUES($1,$2,$3,$4,$5)',
        [done.id, userId, done.previous_status, 'completed', measuredAt]);
      const o = outcomes[sourceKey];
      if (o) {
        await client.query(`INSERT INTO recommendation_outcomes(recommendation_id,user_id,metric,value,unit,baseline_value,delta,target,target_met,outcome_status,measured_at,note) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [done.id, userId, o.metric, o.value, o.unit, o.baseline_value, o.delta, o.target, o.target_met, o.outcome_status, measuredAt, 'Closed automatically because your latest figures meet this step.']);
      }
    }
    await client.query(`UPDATE recommendations SET status='dismissed',dismiss_reason='cleared',updated_at=$2
      WHERE user_id=$1 AND source_key = ANY($3::text[]) AND status IN ('pending','in_progress')`, [userId, measuredAt, cleared]);
    await client.query(`UPDATE recommendations SET status='dismissed',dismiss_reason='replaced',updated_at=$2
      WHERE user_id=$1 AND source_key LIKE 'health:%' AND status IN ('pending','in_progress')`, [userId, measuredAt]);
    await client.query('COMMIT'); return rows;
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}

async function listRecommendations(userId) {
  return (await pool.query(`
    SELECT r.*,
      COALESCE((SELECT json_agg(e ORDER BY e.occurred_at) FROM recommendation_events e WHERE e.recommendation_id=r.id AND e.user_id=$1),'[]') events,
      COALESCE((SELECT json_agg(o ORDER BY o.measured_at) FROM recommendation_outcomes o WHERE o.recommendation_id=r.id AND o.user_id=$1),'[]') outcomes
    FROM recommendations r WHERE r.user_id=$1 AND COALESCE(r.dismiss_reason,'') NOT IN ('replaced','cleared')
    ORDER BY r.rank_score DESC NULLS LAST, r.created_at DESC`, [userId])).rows;
}
async function getRecommendation(userId, id) { return (await pool.query('SELECT * FROM recommendations WHERE id=$1 AND user_id=$2', [id, userId])).rows[0] || null; }

async function recordTransition(userId, id, event, outcome) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const updated = (await client.query(`UPDATE recommendations SET status=$3::text,
        implemented_at=CASE WHEN $3::text='completed' THEN $4::timestamptz WHEN $3::text='pending' THEN NULL ELSE implemented_at END,
        dismiss_reason=CASE WHEN $3::text='dismissed' THEN $6::text ELSE NULL END,updated_at=$4::timestamptz
      WHERE id=$1 AND user_id=$2 AND status=$5 RETURNING *`, [id, userId, event.to_status, event.occurred_at, event.from_status, event.reason || null])).rows[0];
    if (!updated) throw Object.assign(new Error('Recommendation changed; reload and try again.'), { status: 409 });
    await client.query(`INSERT INTO recommendation_events(recommendation_id,user_id,from_status,to_status,occurred_at) VALUES($1,$2,$3,$4,$5)`, [id, userId, event.from_status, event.to_status, event.occurred_at]);
    if (outcome) await client.query(`INSERT INTO recommendation_outcomes(recommendation_id,user_id,metric,value,unit,baseline_value,delta,target,target_met,outcome_status,measured_at,note) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [id, userId, outcome.metric, outcome.value, outcome.unit, outcome.baseline_value, outcome.delta, outcome.target, outcome.target_met, outcome.outcome_status, outcome.measured_at, outcome.note || null]);
    await client.query('COMMIT'); return updated;
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}

async function addOutcome(userId, id, outcome) {
  return (await pool.query(`INSERT INTO recommendation_outcomes(recommendation_id,user_id,metric,value,unit,baseline_value,delta,target,target_met,outcome_status,measured_at,note)
    SELECT r.id,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12 FROM recommendations r WHERE r.id=$1 AND r.user_id=$2 RETURNING *`, [id, userId, outcome.metric, outcome.value, outcome.unit, outcome.baseline_value, outcome.delta, outcome.target, outcome.target_met, outcome.outcome_status, outcome.measured_at, outcome.note || null])).rows[0] || null;
}
async function setContext(userId, id, text) {
  return (await pool.query(`UPDATE recommendations SET user_context=$3,updated_at=NOW() WHERE id=$1 AND user_id=$2 RETURNING *`, [id, userId, text || null])).rows[0] || null;
}
module.exports = { syncSteps, listRecommendations, getRecommendation, recordTransition, addOutcome, setContext };
