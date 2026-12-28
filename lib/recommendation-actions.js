// Ranking for Financial health steps (lib/health-steps.js builds them).
const RANKING_VERSION = 'action-ranking-v1';
const RANKING_FORMULA = '((impact × 0.4) + (urgency × 0.3) + ((6 − effort) × 0.3)) × confidence ÷ 5 × 20';
const clampRating = (value) => Math.max(1, Math.min(5, Math.round(Number(value) || 1)));

function rankActions(actions) {
  return (actions || []).map((action, index) => {
    const impact = clampRating(action.impact);
    const urgency = clampRating(action.urgency);
    const confidence = clampRating(action.confidence);
    const effort = clampRating(action.effort);
    const score = Math.round(((impact * 0.4) + (urgency * 0.3) + ((6 - effort) * 0.3)) * (confidence / 5) * 20 * 10) / 10;
    return { ...action, impact, urgency, confidence, effort, rank_score: score, ranking: { methodology_version: RANKING_VERSION, formula: RANKING_FORMULA }, _index: index };
  }).sort((a, b) => b.rank_score - a.rank_score || String(a.key || '').localeCompare(String(b.key || '')) || a._index - b._index)
    .map(({ _index, ...action }, index) => ({ ...action, rank: index + 1 }));
}

module.exports = { rankActions, RANKING_VERSION, RANKING_FORMULA };
