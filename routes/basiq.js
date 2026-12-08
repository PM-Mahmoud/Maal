// routes/basiq.js
// Bank connection flow via Basiq sandbox. Mounted at /basiq.
//
// GET /basiq/connect   -> create (or reuse) the Basiq user, redirect to consent UI
// GET /basiq/callback  -> after consent: pull accounts into linked_accounts
// GET /basiq/sync      -> re-pull balances on demand
// GET /basiq/institutions -> JSON institution catalogue for the React
//                         "Connect your accounts" picker (static AU list
//                         when BASIQ_API_KEY is not set)

const { safeError } = require('../lib/safe-log');
const express = require('express');
const router = express.Router();

const basiq = require('../services/basiq');
const { findUserById, setBasiqUserId } = require('../db/users');
const importRuns = require('../db/import-runs');

const institutions = require('../services/basiq-institutions');

// JSON endpoint — registered before the redirecting auth guard so fetch()
// callers get a 401 instead of the login page.
const { requireSameOriginIntent } = require('../lib/security-headers');

router.get('/institutions', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const live = basiq.hasBasiq();
  let list = institutions.STATIC_INSTITUTIONS;
  let source = 'static';
  if (live) {
    try {
      const fromBasiq = await basiq.listInstitutions();
      if (fromBasiq.length) { list = fromBasiq; source = 'basiq'; }
    } catch (err) {
      // Never log keys/tokens — the message only carries status + path.
      console.error('Basiq institutions error:', safeError(err));
    }
  }
  res.set('Cache-Control', 'private, max-age=3600');
  res.json({
    live,
    source,
    popular: institutions.pickPopular(list),
    institutions: list,
  });
});

function requireAuth(req, res, next) {
  if (!req.session.userId) return res.redirect('/login');
  next();
}
router.use(requireAuth);

async function ensureBasiqUser(req) {
  const user = await findUserById(req.session.userId);
  if (user.basiq_user_id) return user.basiq_user_id;
  const basiqUserId = await basiq.createBasiqUser(user.email);
  await setBasiqUserId(user.id, basiqUserId);
  return basiqUserId;
}

router.get('/connect', requireSameOriginIntent, async (req, res) => {
  if (!basiq.hasBasiq()) {
    return res.redirect('/dashboard/transactions?basiq=nokey');
  }
  try {
    const basiqUserId = await ensureBasiqUser(req);
    // ?institution=AU00000 (from the React picker) preselects that bank.
    const institutionId = institutions.isBasiqInstitutionId(req.query.institution) ? req.query.institution : undefined;
    const url = await basiq.getConsentUrl(basiqUserId, 'connect', { institutionId });
    res.redirect(url);
  } catch (err) {
    console.error('Basiq connect error:', safeError(err));
    const reason = encodeURIComponent(String(err.message || 'unknown').slice(0, 140));
    res.redirect('/dashboard/transactions?basiq=error&reason=' + reason);
  }
});

router.get('/reauthorise', requireSameOriginIntent, async (req, res) => {
  if (!basiq.hasBasiq()) {
    return res.redirect('/dashboard/transactions?basiq=nokey');
  }
  try {
    const basiqUserId = await ensureBasiqUser(req);
    res.redirect(await basiq.getConsentUrl(basiqUserId, 'reauthorise'));
  } catch (err) {
    console.error('Basiq reauthorise error:', safeError(err));
    res.redirect('/dashboard/transactions?basiq=error');
  }
});

async function syncAccountsToDb(req) {
  const minuteBucket = Math.floor(Date.now() / 60000);
  return importRuns.enqueueImportRun(req.session.userId, {
    provider: 'basiq',
    requestKey: `legacy:${req.path}:${req.session.userId}:${minuteBucket}`,
  });
}

router.get('/callback', async (req, res) => {
  try {
    const { run } = await syncAccountsToDb(req);
    res.redirect('/dashboard/transactions?basiq=queued&import_run=' + run.id);
  } catch (err) {
    console.error('Basiq callback error:', safeError(err));
    try {
      await require('../services/data-quality').recordDataQualityFailure(req.session.userId, {
        trigger: 'basiq_sync',
        coverage: { accounts: 'failed', transactions: 'not_run' },
        message: err.message,
      });
    } catch (qualityError) {
      console.error('Could not record Basiq data-quality failure:', safeError(qualityError));
    }
    res.redirect('/dashboard/transactions?basiq=error');
  }
});

router.get('/sync', requireSameOriginIntent, async (req, res) => {
  try {
    const { run } = await syncAccountsToDb(req);
    res.redirect('/dashboard/transactions?basiq=queued&import_run=' + run.id);
  } catch (err) {
    console.error('Basiq sync error:', safeError(err));
    try {
      await require('../services/data-quality').recordDataQualityFailure(req.session.userId, {
        trigger: 'basiq_sync',
        coverage: { accounts: 'failed', transactions: 'not_run' },
        message: err.message,
      });
    } catch (qualityError) {
      console.error('Could not record Basiq data-quality failure:', safeError(qualityError));
    }
    res.redirect('/dashboard/transactions?basiq=error');
  }
});

module.exports = router;
