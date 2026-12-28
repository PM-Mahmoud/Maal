// Settings → "Download my data" (HEL-207): GET /api/v1/data-export returns a
// zip of CSVs for the signed-in user. Session auth only (no API tokens), the
// user id always comes from req.session, and nothing about the rows is logged:
// on failure only safeError() output reaches the console.
const { safeError } = require('../lib/safe-log');
const { buildDataExportFiles } = require('../lib/data-export');
const { createZip } = require('../lib/zip');
const { inFlightGate } = require('../lib/in-flight-gate');

function createDataExportService(database) {
  return async function dataExport(userId, options = {}) {
    const now = options.now || new Date();
    const data = await database.loadDataExport(userId);
    const { files } = buildDataExportFiles(userId, data, { now });
    return {
      filename: `maal-data-export-${now.toISOString().slice(0, 10)}.zip`,
      buffer: createZip(files, { date: now }),
    };
  };
}

function createDataExportHandler(dataExport, recordActivity) {
  return async function dataExportHandler(req, res) {
    const userId = req.session && req.session.userId;
    if (!userId) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const file = await dataExport(userId);
      if (recordActivity) {
        // Audit trail without content: who, what, when. Never the rows.
        recordActivity({ actorUserId: userId, subjectUserId: userId, action: 'data_export.downloaded',
          resourceType: 'data_export', metadata: { bytes: file.buffer.length }, ip: req.ip })
          .catch((error) => console.error('[data-export] activity log failed:', safeError(error)));
      }
      res.set({
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${file.filename}"`,
        'Content-Length': String(file.buffer.length),
        'Cache-Control': 'no-store, private',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.status(200).send(file.buffer);
    } catch (error) {
      console.error('/api/v1/data-export:', safeError(error));
      return res.status(500).json({ error: "Couldn't prepare your export. Please try again." });
    }
  };
}

function defaultHandler() {
  const db = require('../db/data-export');
  const { recordActivity } = require('../db/extensibility');
  // Each export holds the member's full dataset, its CSVs and the zip in memory.
  return inFlightGate(createDataExportHandler(createDataExportService(db), recordActivity), {
    message: 'An export is already being prepared. Please try again in a moment.',
  });
}

module.exports = { createDataExportService, createDataExportHandler, defaultHandler };
