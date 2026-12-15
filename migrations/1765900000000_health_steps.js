/**
 * Migration: health_steps (Financial health page, Stage 3)
 *
 * Additive only, on the existing `recommendations` table (not a protected
 * table): the step's detail for the step panel, the member's own context
 * from "Personalise this step", and why a step was dismissed.
 */
module.exports = {
  name: 'health_steps',
  up: async (client) => client.query(`
    ALTER TABLE recommendations
      ADD COLUMN IF NOT EXISTS detail JSONB NOT NULL DEFAULT '{}'::jsonb,
      ADD COLUMN IF NOT EXISTS user_context TEXT,
      ADD COLUMN IF NOT EXISTS dismiss_reason TEXT;
  `),
};
