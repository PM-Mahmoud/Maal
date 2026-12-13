const { safeError } = require('../lib/safe-log');
const db = require('../db/connection-health');

const EXPIRY_WARNING_MS = 7 * 24 * 60 * 60 * 1000;

function errorStatus(error) {
  const message = String(error?.message || error || '').toLowerCase();
  if (Number(error?.status) === 403
      || /consent|reauthor|revoked|connection (?:is )?invalid|consent.*expired/.test(message)) {
    return 'reauthorization_required';
  }
  return 'degraded';
}

function connectionExpiry(connection) {
  return connection.consentExpiresAt || connection.consent_expires_at
    || connection.expiryDate || connection.expireDate
    || connection.consent?.expiresAt || connection.profile?.expiryDate || null;
}

function summarizeConnections(connections, now = new Date()) {
  const rows = Array.isArray(connections) ? connections : [];
  const active = rows.filter((row) => String(row.status || '').toLowerCase() === 'active');
  const invalid = rows.filter((row) => String(row.status || '').toLowerCase() === 'invalid');
  const expiries = active.map(connectionExpiry).filter(Boolean)
    .map((value) => new Date(value)).filter((value) => Number.isFinite(value.getTime()));
  const earliest = expiries.sort((a, b) => a - b)[0] || null;
  let status = active.length ? 'healthy' : 'degraded';
  if ((earliest && earliest <= now) || (!active.length && invalid.length)) {
    status = 'reauthorization_required';
  } else if (invalid.length) status = 'degraded';
  else if (earliest && earliest.getTime() - now.getTime() <= EXPIRY_WARNING_MS) status = 'expiring';
  return {
    status,
    providerStatus: active.length ? 'active' : (invalid.length ? 'invalid' : 'missing'),
    consentExpiresAt: earliest?.toISOString() || null,
    replaceConsent: true,
    details: {
      connection_count: rows.length,
      connection_statuses: [...new Set(rows.map((row) => row.status).filter(Boolean))],
      affected_connections: invalid.map((row) => row.id).filter(Boolean),
    },
  };
}

async function recordImportSuccess(userId, provider) {
  const current = await db.getHealth(userId, provider);
  const expiry = current?.consent_expires_at ? new Date(current.consent_expires_at) : null;
  const status = expiry && expiry.getTime() - Date.now() <= EXPIRY_WARNING_MS
    ? (expiry <= new Date() ? 'reauthorization_required' : 'expiring')
    : 'healthy';
  return db.upsertHealth(userId, provider, {
    status, successAt: new Date(), consecutiveFailures: 0, lastError: null,
  });
}

async function recordImportFailure(userId, provider, error) {
  const current = await db.getHealth(userId, provider);
  return db.upsertHealth(userId, provider, {
    status: errorStatus(error),
    failureAt: new Date(),
    consecutiveFailures: Number(current?.consecutive_failures || 0) + 1,
    lastError: String(error?.message || error || 'Connection check failed').slice(0, 1000),
  });
}

// GET /api/v1/connection-health?provider=<id> — health of one provider connection.
function createConnectionHealthHandler(database) {
  return async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
    const provider = String(req.query?.provider || '').trim().toLowerCase();
    if (!/^[a-z][a-z0-9_-]{0,39}$/.test(provider)) {
      return res.status(400).json({ error: 'Choose a provider.' });
    }
    try {
      const health = await database.getHealth(req.session.userId, provider);
      return res.json({
        connection_health: health || { provider, status: 'unknown' },
      });
    } catch (error) {
      console.error('connection health lookup error:', safeError(error));
      return res.status(500).json({ error: 'Could not load connection health.' });
    }
  };
}

module.exports = {
  EXPIRY_WARNING_MS,
  errorStatus,
  summarizeConnections,
  recordImportSuccess,
  recordImportFailure,
  connectionHealthHandler: createConnectionHealthHandler(db),
  createConnectionHealthHandler,
};
