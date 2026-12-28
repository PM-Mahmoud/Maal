// CI: check that migrations produced the knowledge schema the database supports.
// EXPECT_PGVECTOR=true expects the vector extension, the embedding column and
// the HNSW index; anything else expects none of them. Reads DATABASE_URL.
const assert = require('node:assert/strict');
const { Client } = require('pg');

async function verify() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  try {
    await client.connect();
    const { rows: [schema] } = await client.query(`
      SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AS vector,
             EXISTS (
               SELECT 1 FROM pg_attribute
               WHERE attrelid = 'knowledge_chunks'::regclass
                 AND attname = 'embedding'
                 AND NOT attisdropped
             ) AS embedding,
             to_regclass('knowledge_chunks_embedding_idx') IS NOT NULL AS hnsw
    `);
    const expected = process.env.EXPECT_PGVECTOR === 'true';
    assert.deepEqual(schema, { vector: expected, embedding: expected, hnsw: expected });
  } finally {
    await client.end();
  }
}

verify().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
