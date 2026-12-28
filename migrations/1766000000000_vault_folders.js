/**
 * Migration: vault_folders (Vault page, Stage 3, Figma page 28)
 *
 * Additive only. A new per-user `vault_folders` table, and two nullable
 * columns on `vault_files` (not a protected table):
 *   - folder_id: the member's folder; NULL means "My Documents", so every
 *     existing file (and every signed will the Estate planning flow saves)
 *     lands there with no backfill. Deleting a folder sets its files back to
 *     NULL (ON DELETE SET NULL), so no file is ever lost with a folder.
 *   - figures_applied_at: when the member applied figures HelloMaal AI read
 *     from the file to their Financial profile ("Figures applied" chip).
 */
module.exports = {
  name: 'vault_folders',
  up: async (client) => client.query(`
    CREATE TABLE IF NOT EXISTS vault_folders (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS vault_folders_user_name_idx ON vault_folders (user_id, lower(name));

    ALTER TABLE vault_files
      ADD COLUMN IF NOT EXISTS folder_id BIGINT REFERENCES vault_folders(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS figures_applied_at TIMESTAMPTZ;
    CREATE INDEX IF NOT EXISTS vault_files_folder_idx ON vault_files (folder_id) WHERE folder_id IS NOT NULL;
  `),
};
