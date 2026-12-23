/**
 * Migration: estate_will_versions
 *
 * estate_wills.created_data keeps the answers a will was created from, so its
 * documents stay as they were until the member creates the will again.
 *
 * Additive: one new column on estate_wills. None of the protected tables
 * (users, linked_accounts, transactions, session) are touched.
 *
 * Existing rows:
 *   - A created will with no later edits gets its current answers as the
 *     created version. One that was edited since has no record of the answers
 *     it was created from, so the column stays NULL and the member is asked to
 *     create it again.
 *   - signed_copies uploaded before the will was last created belong to the
 *     earlier version and made the new one show as signed. Those references are
 *     dropped. The files stay in the member's Vault.
 */
module.exports = {
  name: 'estate_will_versions',
  up: async (client) => {
    await client.query('ALTER TABLE estate_wills ADD COLUMN IF NOT EXISTS created_data JSONB');
    await client.query(`
      UPDATE estate_wills SET created_data = data || jsonb_build_object('willType', will_type)
       WHERE status <> 'draft' AND NOT changed_since_created AND created_data IS NULL
    `);
    await client.query(`
      UPDATE estate_wills w
         SET signed_copies = COALESCE((
               SELECT jsonb_object_agg(c.key, c.value) FROM jsonb_each(w.signed_copies) c
                WHERE (c.value->>'uploadedAt')::timestamptz >= w.created_doc_at), '{}'::jsonb)
       WHERE w.status <> 'draft' AND w.signed_copies <> '{}'::jsonb
    `);
  },
};
