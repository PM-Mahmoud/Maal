'use strict';

const { safeError } = require('../lib/safe-log');
const crypto = require('crypto');
const database = require('../db/wealth-statement-import');
const { normalizeStatementImport } = require('../lib/wealth-statement-import');
const { inFlightGate } = require('../lib/in-flight-gate');

function createStatementImportService(db = database) {
  return async function importStatement(userId, input) {
    const csv = input.csv;
    const normalized = normalizeStatementImport({
      kind: input.kind, csv, accountName: input.account_name,
      institution: input.institution, asOf: input.as_of,
      fxSource: input.fx_source, fxRate: input.fx_rate,
    });
    const sourceHash = crypto.createHash('sha256').update(csv).digest('hex');
    const statementId = input.statement_id || sourceHash;
    return db.persistStatementImport(userId, statementId, normalized, { sourceHash, rawCsv: csv });
  };
}

function createStatementImportHandler(importStatement) {
  return async function statementImportHandler(req, res) {
    if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const result = await importStatement(req.session.userId, req.body || {});
      return res.status(201).json({ ok: true, ...result });
    } catch (error) {
      const validation = /Statement|Row \d+|Account name|Currency|asOf|stable statementId|non-AUD/.test(error.message);
      if (!validation) console.error('wealth statement import error:', safeError(error));
      return res.status(validation ? 400 : 500).json({ error: validation ? error.message : 'Could not import statement' });
    }
  };
}

const importStatement = createStatementImportService();
// Each import holds one shared pool connection for its whole transaction.
const statementImportHandler = inFlightGate(createStatementImportHandler(importStatement), {
  message: 'A statement import is already running. Please try again in a moment.',
});
module.exports = { createStatementImportService, createStatementImportHandler, importStatement, statementImportHandler };
