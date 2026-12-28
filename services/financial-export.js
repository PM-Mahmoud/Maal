const { once } = require('node:events');
const crypto = require('node:crypto');
const { safeError } = require('../lib/safe-log');
const db = require('../db/financial-export');
const { streamFinancialExportContent } = require('../lib/financial-export');
const extensibilityDb = require('../db/extensibility');
const { resolvePrincipal, principalHasScope, createExtensibilityService } = require('./extensibility');

// A cursor holds a connection from the shared ten-connection pool. Reserve
// capacity for normal requests even if several clients download slowly.
const MAX_CONCURRENT_EXPORTS = 2;
const DRAIN_TIMEOUT_MS = 30_000;

function createFinancialExportHandler({
  database = db,
  recordActivity = extensibilityDb.recordActivity,
  publishEvent = createExtensibilityService().publishEvent,
  now = () => new Date(),
} = {}) {
  let activeExports = 0;
  return async function financialExportHandler(req, res) {
    const principal = await resolvePrincipal(req);
    if (!principal) return res.status(401).json({ error: 'Not authenticated' });
    if (!principalHasScope(principal, 'export')) return res.status(403).json({ error: 'API token requires the export scope' });
    const format = String(req.body?.format || 'json').toLowerCase();
    if (!['json', 'csv'].includes(format)) return res.status(400).json({ error: 'Format must be json or csv.' });
    if (activeExports >= MAX_CONCURRENT_EXPORTS) {
      return res.status(503).json({ error: 'Financial exports are busy. Please try again shortly.' });
    }

    activeExports++;
    const controller = new AbortController();
    const { signal } = controller;
    const onClose = () => controller.abort();
    res.once('close', onClose);
    async function write(chunk) {
      signal.throwIfAborted();
      if (!res.write(chunk)) {
        await once(res, 'drain', { signal: AbortSignal.any([signal, AbortSignal.timeout(DRAIN_TIMEOUT_MS)]) });
      }
    }

    try {
      if (res.destroyed) return;
      const exportedAt = now().toISOString();
      const filename = `maal-financial-export-${exportedAt.slice(0, 10)}.${format}`;
      const mime = format === 'json' ? 'application/json' : 'text/csv';
      const hash = crypto.createHash('sha256');
      const tables = database.streamFinancialExport(principal.userId, signal);
      let remainder = Buffer.alloc(0);
      res.type('json');
      for await (const chunk of streamFinancialExportContent(tables, format, exportedAt)) {
        if (!res.headersSent) await write(`{"filename":${JSON.stringify(filename)},"mime":${JSON.stringify(mime)},"base64":"`);
        const bytes = Buffer.concat([remainder, Buffer.from(chunk)]);
        hash.update(chunk, 'utf8');
        // Only the final Base64 chunk may contain padding.
        const end = bytes.length - (bytes.length % 3);
        remainder = Buffer.from(bytes.subarray(end));
        if (end) await write(bytes.subarray(0, end).toString('base64'));
      }
      const sha256 = hash.digest('hex');
      signal.throwIfAborted();
      await recordActivity({ actorUserId: principal.userId, subjectUserId: principal.userId, action: 'financial_export.created', resourceType: 'financial_export', resourceId: sha256, metadata: { format, auth_kind: principal.kind }, ip: req.ip });
      signal.throwIfAborted();
      publishEvent(principal.userId, 'export.created', { format, sha256 }).catch((error) => console.error('[extensibility] export event failed:', safeError(error)));
      return res.end(`${remainder.toString('base64')}","sha256":"${sha256}"}`);
    } catch (error) {
      if (signal.aborted) return;
      console.error('/api/v1/financial-export:', safeError(error));
      if (res.headersSent) return res.destroy();
      return res.status(500).json({ error: 'Could not export financial data.' });
    } finally {
      res.removeListener('close', onClose);
      activeExports--;
    }
  };
}

module.exports = { createFinancialExportHandler, financialExportHandler: createFinancialExportHandler() };
