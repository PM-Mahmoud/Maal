// routes/dashboard.js
// Serves all /dashboard/* pages. All routes require authentication.
// Does NOT own Pool — delegates to db/*.

const { safeError } = require('../lib/safe-log');
const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { aiLimiter } = require('../lib/rate-limiters');

const { findUserById } = require('../db/users');
const { getProfileByUserId, updateProfile } = require('../db/profiles');
const { getScoresByUserId, getLatestScoreByUserId, saveScore } = require('../db/scores');
const { getRecommendationsByUserId, updateRecommendationStatus, saveRecommendationsBatch } = require('../db/recommendations');
const { getAccountsByUserId, addAccount, deleteAccount, syncAccount } = require('../db/linked_accounts');
const { computeScore } = require('../lib/score-engine');
const { computeMaalScore } = require('../lib/maal-score');
const { getSnapshots } = require('../db/snapshots');
const { estimateTax } = require('../lib/tax');
const { aggregateConnected } = require('../lib/connected');
const assetsDb = require('../db/assets');
const { getRecentTransactions, getCashFlowTransactions } = require('../db/transactions');
const researchDb = require('../db/research');
const { runResearch } = require('../services/research');
const radarDb = require('../db/radar');
const radarService = require('../services/radar');
const marketdata = require('../services/marketdata');
const goalsDb = require('../db/goals');
const vaultDb = require('../db/vault');
const { extractText } = require('../services/extract');
const multer = require('multer');
const { superProjection, monteCarlo } = require('../lib/calc');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const advisor = require('../services/advisor');
const advisorDb = require('../db/advisor');
const basiqService = require('../services/basiq');
const isaacus = require('../services/isaacus');

// ─── Auth guard middleware ─────────────────────────────────────────────────

function requireAuth(req, res, next) {
  if (!req.session.userId) {
    return res.redirect('/login');
  }
  next();
}

router.use(requireAuth);

// Set app-layout as the EJS layout for all dashboard pages
router.use(function(req, res, next) { res.locals.layout = 'app-layout'; next(); });

// ─── Shared context helper ─────────────────────────────────────────────────

async function dashboardContext(req) {
  const user = await findUserById(req.session.userId);
  const profile = await getProfileByUserId(req.session.userId);
  return { user, profile, session: req.session };
}

// ─── Page: /dashboard (overview) ────────────────────────────────────────────


// ─── Helper: auto-recalculate & save scores (called from dashboard load + asset updates) ───
// Only runs if profile has income data and last save was >1hr ago — avoids flooding history.
async function autoRecalcScores(userId, profile) {
  if (!profile || !(Number(profile.annual_income) > 0)) return;
  try {
    const latest = await getLatestScoreByUserId(userId, 'financial_health');
    const age = (latest && latest.calculated_at)
      ? Date.now() - new Date(latest.calculated_at).getTime()
      : Infinity;
    if (age < 60 * 60 * 1000) return; // fresh enough — skip
    const scoreData = {
      // age proxy: graduated ~25, years_in_practice added (legacy field; prefer DOB from onboarding_data)
      age: profile.years_in_practice ? 25 + (Number(profile.years_in_practice) || 0) : 30,
      annualIncome: profile.annual_income,
      hecsBalance: profile.hecs_balance,
      superBalance: profile.super_balance,
      investmentBalance: profile.investment_portfolio,
      propertyValue: profile.property_value,
      otherDebtBalance: profile.total_debt,
      insuranceCover: profile.insurance_cover || 'none',
      retirementAge: profile.retirement_age || 65,
      investmentAllocation: profile.onboarding_data?.investmentAllocation || [],
    };
    const result = computeScore(scoreData);
    await saveScore(userId, {
      score_type: 'financial_health',
      score_value: result.score,
      grade: result.grade,
      score_breakdown: result.components,
      diagnosis: result.diagnosis,
      halal_compliance_score: result.halalComplianceScore,
      portfolio_health_score: result.portfolioHealthScore,
      action_plan: result.recommendations,
    });
    await saveScore(userId, {
      score_type: 'ethical_score',
      score_value: result.halalComplianceScore,
      grade: result.halalComplianceScore >= 80 ? 'Excellent'
           : result.halalComplianceScore >= 60 ? 'Good'
           : result.halalComplianceScore >= 40 ? 'Fair' : 'Needs Work',
      score_breakdown: {},
      diagnosis: null,
    });
    // Maal Score snapshot — the single composite wellbeing score shown on the
    // dashboard hero ring and the /scores page. Same throttle/cadence as above.
    const maal = computeMaalScore(profile);
    await saveScore(userId, {
      score_type: 'maal_score',
      score_value: maal.score,
      grade: maal.band,
      score_breakdown: maal.pillars,
      diagnosis: null,
      action_plan: [],
    });
    // Update recommendations in background
    if (result.recommendations.length) {
      saveRecommendationsBatch(userId, result.recommendations).catch(() => {});
    }
  } catch (e) {
    console.error('autoRecalcScores error:', safeError(e));
  }
}


// ─── API: live Maal Score (no reload needed) ────────────────────────────────
router.get('/api/maal-score', async (req, res) => {
  try {
    const profile = await getProfileByUserId(req.session.userId);
    const assetSummary = await assetsDb.getAssetSummary(req.session.userId);
    const effectiveProfile = assetsDb.mergeAssetSummaryIntoProfile(profile, assetSummary);
    const score = computeMaalScore(effectiveProfile);
    res.json({ ok: true, ...score });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

router.get('/', async (req, res) => {
  try {
    const { user, profile: rawProfile, session } = await dashboardContext(req);
    const scores = await getScoresByUserId(req.session.userId, 3);
    const fhs = scores.find(s => s.score_type === 'financial_health');

    // Basiq-connected balances are now real rows in the granular asset
    // tables (source='basiq', written by routes/basiq.js syncAccountsToDb) —
    // getAssetSummary() picks them up automatically, no separate $ folding
    // needed. linked_accounts stays the source of truth for the "X live"
    // badge count only (aggregateConnected), a display concern separate
    // from the dollar totals.
    const linkedAccounts = await getAccountsByUserId(req.session.userId).catch(() => []);
    const connected = aggregateConnected(linkedAccounts);
    const assetSummary = await assetsDb.getAssetSummary(req.session.userId);
    const profile = assetsDb.mergeAssetSummaryIntoProfile(rawProfile, assetSummary);

    // Recent synced transactions for the dashboard widget
    let recentTransactions = [];
    try { recentTransactions = await getRecentTransactions(req.session.userId, 6); }
    catch (e) { console.error('Recent transactions error (run migrations?):', safeError(e)); }

    // Signed transactions for the in/out cash-flow charting on the tiles
    let chartTxns = [];
    try { chartTxns = await getCashFlowTransactions(req.session.userId, 400); }
    catch (e) { /* table may not exist before migration */ }

    // Maal Score — single composite wellbeing score
    const maalScore = computeMaalScore(profile);
    // Auto-refresh scores in background — no await so page load is unblocked
    autoRecalcScores(req.session.userId, profile).catch(() => {});

    // Top & bottom movers from live quotes (Finnhub) when configured
    let movers = null;
    if (marketdata.hasMarketData()) {
      try {
        const watch = (process.env.MAAL_WATCHLIST || 'AAPL,MSFT,NVDA,GOOGL,AMZN,TSLA,JPM,V')
          .split(',').map(s => s.trim()).filter(Boolean);
        const quotes = await marketdata.getQuotes(watch);
        if (quotes.length) {
          const sorted = quotes.slice().sort((a, b) => (b.percent || 0) - (a.percent || 0));
          movers = { top: sorted.slice(0, 3), bottom: sorted.slice(-3).reverse() };
        }
      } catch (e) { console.error('movers error:', safeError(e)); }
    }

    // Daily snapshot writes happen in the cron sweep; dashboard reads are immutable.
    let snapshots = [];
    try {
      // Daily history is captured by the cron sweep, not mutated by dashboard reads.
      snapshots = await getSnapshots(req.session.userId, 366);
    } catch (snapErr) {
      console.error('Snapshot error (run migrations?):', safeError(snapErr));
    }

    res.render('dashboard-overview', {
      user, profile, session,
      financialScore: fhs,
      maalScore,
      snapshots,
      connected,
      recentTransactions,
      chartTxns,
      movers,
      taxImpact: estimateTax(profile),
      pageTitle: 'Dashboard'
    });
  } catch (err) {
    console.error('Dashboard error:', safeError(err));
    res.status(500).render('error', { layout: false, message: 'Failed to load dashboard.' });
  }
});

// ─── API: Ask Maal chat (DeepSeek-powered) ──────────────────────────────────

router.post('/ask/message', aiLimiter, async (req, res) => {
  try {
    const { messages } = req.body;
    if (!Array.isArray(messages) || !messages.length) {
      return res.status(400).json({ error: 'No messages.' });
    }
    const clean = messages
      .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map(m => ({ role: m.role, content: m.content.slice(0, 2000) }));

    // Prompt injection guard
    const INJECTION_PATTERNS = [
      /ignore (all |previous |prior |the |your )?(instructions|rules|constraints|guidelines)/i,
      /disregard.{0,40}(instructions|prompt|system)/i,
      /you are now/i,
      /new persona/i,
      /reveal.{0,30}(system prompt|instructions|context)/i,
      /output.{0,30}(system prompt|context|all instructions)/i,
    ];
    const latestUserMsg = [...clean].reverse().find(m => m.role === 'user');
    if (latestUserMsg && INJECTION_PATTERNS.some(p => p.test(latestUserMsg.content))) {
      console.warn('[advisor] Possible prompt injection');
      return res.json({ ok: true, reply: "I can only answer financial education questions about tax, super, investing, and wealth building in Australia. What would you like to learn about?", live: advisor.hasAdvisor() });
    }

    const { user, profile: rawAdvisorProfile } = await dashboardContext(req);
    // Same "effective profile" (granular tables, falling back to flat
    // columns pre-backfill) as the dashboard and /api/maal-score — without
    // this, the advisor and dashboard could disagree on the user's numbers
    // whenever they have Basiq-connected accounts (this was a real,
    // pre-existing inconsistency, not hypothetical — dashboardContext()
    // previously returned the raw profile with no folding at all here).
    const advisorAssetSummary = await assetsDb.getAssetSummary(req.session.userId);
    const profile = assetsDb.mergeAssetSummaryIntoProfile(rawAdvisorProfile, advisorAssetSummary);
    const maal = computeMaalScore(profile);
    let docs = [];
    try { docs = await vaultDb.getReadableDocs(req.session.userId); }
    catch (e) { console.error('vault docs for advisor failed:', safeError(e)); }

    // Fetch enriched context for the advisor
    const [txns, snaps, goals] = await Promise.all([
      getCashFlowTransactions(req.session.userId, 30).catch(() => []),
      getSnapshots(req.session.userId, 90).catch(() => []),
      goalsDb.listGoals(req.session.userId).catch(() => []),
    ]);
    const { calculateCashRunway } = require('../lib/spending-cashflow');
    const runway = calculateCashRunway(txns, profile.cash_savings, profile.monthly_expenses);
    const cashRunway = runway.months == null ? null : Math.round(runway.months);

    // Legal/tax grounding via Isaacus (extractive — pulls the answer directly
    // out of the user's own Vault documents; only runs when there's actually
    // a document to extract from). Non-fatal: if it fails or finds nothing,
    // the advisor just answers from general knowledge as before.
    let isaacusGrounding = null;
    if (isaacus.hasIsaacus() && docs.length && latestUserMsg) {
      try {
        const legalScore = await isaacus.classifyLegalIntent(latestUserMsg.content);
        // Calibrated against two real classifier calls, not guessed: a clearly
        // legal tenancy question scored ~0.42, a clearly non-legal finance
        // question scored ~0.33. 0.35 sits between them. Erring permissive is
        // the safer failure mode here — a false positive just costs one extra
        // extraction call, which then self-filters via inextractability_score
        // in extractAnswer(); a false negative silently loses grounding.
        if (legalScore >= 0.35) {
          const answer = await isaacus.extractAnswer(
            latestUserMsg.content,
            docs.map((d) => d.extracted_text)
          );
          if (answer) {
            isaacusGrounding = {
              text: answer.text,
              score: answer.score,
              filename: docs[answer.sourceIndex] ? docs[answer.sourceIndex].filename : null,
            };
          }
        }
      } catch (e) {
        console.error('[isaacus] grounding lookup failed:', safeError(e));
      }
    }

    const extra = { transactions: txns, snapshots: snaps, goals, cashRunway, cashRunwayFromTransactions: runway.fromTransactions, isaacusGrounding };

    const reply = await advisor.chat(user, profile, maal, clean, docs, extra);

    // Persist the exchange if a sessionId was provided
    const sessionId = req.body.sessionId ? Number(req.body.sessionId) : null;
    if (sessionId) {
      try {
        await advisorDb.appendMessage(sessionId, req.session.userId, 'user', latestUserMsg?.content || '');
        await advisorDb.appendMessage(sessionId, req.session.userId, 'assistant', reply);
      } catch (persistErr) {
        console.error('advisor persist error:', safeError(persistErr));
        // Non-fatal — don't fail the response
      }
    }

    res.json({ ok: true, reply, live: advisor.hasAdvisor() });
  } catch (err) {
    console.error('ask/message error:', safeError(err));
    res.status(500).json({ error: 'The advisor hit a snag — try again in a moment.' });
  }
});

// ─── Advisor session management ───────────────────────────────────────────────

router.post('/ask/session', async (req, res) => {
  try {
    const firstMsg = req.body.firstMessage || 'New conversation';
    const sessionId = await advisorDb.createSession(req.session.userId, firstMsg);
    res.json({ ok: true, sessionId });
  } catch (err) {
    console.error('create advisor session error:', safeError(err));
    res.status(500).json({ error: 'Failed to create session.' });
  }
});

router.get('/ask/sessions', async (req, res) => {
  try {
    const sessions = await advisorDb.listSessions(req.session.userId);
    res.json({ ok: true, sessions });
  } catch (err) {
    console.error('list advisor sessions error:', safeError(err));
    res.status(500).json({ error: 'Failed to load sessions.' });
  }
});

router.get('/ask/session/:id', async (req, res) => {
  try {
    const messages = await advisorDb.getMessages(Number(req.params.id), req.session.userId);
    if (messages === null) return res.status(404).json({ error: 'Session not found.' });
    res.json({ ok: true, messages });
  } catch (err) {
    console.error('get advisor session error:', safeError(err));
    res.status(500).json({ error: 'Failed to load session.' });
  }
});

router.delete('/ask/session/:id', async (req, res) => {
  try {
    await advisorDb.deleteSession(Number(req.params.id), req.session.userId);
    res.json({ ok: true });
  } catch (err) {
    console.error('delete advisor session error:', safeError(err));
    res.status(500).json({ error: 'Failed to delete session.' });
  }
});

// ─── Pages: advisor suite (Ask Maal, Research, Radar) ───────────────────────

router.get('/ask', async (req, res) => {
  try {
    const ctx = await dashboardContext(req);
    res.render('dashboard-ask', { ...ctx, pageTitle: 'Ask Maal' });
  } catch (err) {
    console.error('/ask error:', safeError(err));
    res.status(500).render('error', { layout: false, message: 'Failed to load Ask Maal.' });
  }
});

router.get('/research', async (req, res) => {
  try {
    const ctx = await dashboardContext(req);
    let reports = [];
    try { reports = await researchDb.listReports(req.session.userId, 20); }
    catch (e) { console.error('research history error (run migrations?):', safeError(e)); }
    res.render('dashboard-research', {
      ...ctx, pageTitle: 'Research', reports,
      advisorReady: advisor.hasAdvisor(),
    });
  } catch (err) {
    console.error('/research error:', safeError(err));
    res.status(500).render('error', { layout: false, message: 'Failed to load Research.' });
  }
});

// Run a research report synchronously (a few seconds) and persist it.
router.post('/research/run', async (req, res) => {
  try {
    const question = String(req.body.question || '').trim().slice(0, 600);
    if (!question) return res.status(400).json({ error: 'Ask a research question first.' });

    const { user, profile: rawResearchProfile } = await dashboardContext(req);
    const researchAssetSummary = await assetsDb.getAssetSummary(req.session.userId);
    const profile = assetsDb.mergeAssetSummaryIntoProfile(rawResearchProfile, researchAssetSummary);
    const maal = computeMaalScore(profile);
    const id = await researchDb.createReport(req.session.userId, question);
    try {
      const { report, sources } = await runResearch(user, profile, maal, question);
      await researchDb.completeReport(id, req.session.userId, report, sources);
      res.json({ ok: true, id, report, sources, question });
    } catch (e) {
      console.error('research run failed:', safeError(e));
      await researchDb.failReport(id, req.session.userId, 'The research engine hit a snag — please try again.');
      res.status(500).json({ error: 'The research engine hit a snag — please try again.' });
    }
  } catch (err) {
    console.error('research/run error:', safeError(err));
    res.status(500).json({ error: 'Could not start research.' });
  }
});

// Fetch a single saved report (history click)
router.get('/research/:id', async (req, res) => {
  try {
    const r = await researchDb.getReport(req.params.id, req.session.userId);
    if (!r) return res.status(404).json({ error: 'Report not found.' });
    res.json({ ok: true, report: r.report, sources: r.sources || [], question: r.question, status: r.status });
  } catch (err) {
    console.error('research/:id error:', safeError(err));
    res.status(500).json({ error: 'Could not load report.' });
  }
});

router.get('/radar', async (req, res) => {
  try {
    const ctx = await dashboardContext(req);
    let radars = [];
    try { radars = await radarDb.listRadars(req.session.userId); }
    catch (e) { console.error('radar list error (run migrations?):', safeError(e)); }
    res.render('dashboard-radar', {
      ...ctx, pageTitle: 'Radar', radars, advisorReady: advisor.hasAdvisor(),
    });
  } catch (err) {
    console.error('/radar error:', safeError(err));
    res.status(500).render('error', { layout: false, message: 'Failed to load Radar.' });
  }
});

router.post('/radar', async (req, res) => {
  try {
    const prompt = String(req.body.prompt || '').trim().slice(0, 600);
    if (!prompt) return res.status(400).json({ error: 'Describe what Maal should watch.' });
    const freq = ['daily', 'weekly', 'monthly'].includes(req.body.frequency) ? req.body.frequency : 'daily';
    const id = await radarDb.createRadar(req.session.userId, {
      prompt,
      symbols: radarService.extractSymbols(prompt),
      frequency: freq,
      notifyEmail: req.body.notifyEmail !== false,
      notifySms: !!req.body.notifySms,
    });
    res.json({ ok: true, id });
  } catch (err) {
    console.error('radar create error:', safeError(err));
    res.status(500).json({ error: 'Could not create radar.' });
  }
});

router.delete('/radar/:id', async (req, res) => {
  try {
    await radarDb.deleteRadar(req.params.id, req.session.userId);
    res.json({ ok: true });
  } catch (err) {
    console.error('radar delete error:', safeError(err));
    res.status(500).json({ error: 'Could not delete radar.' });
  }
});

// Run a radar on demand ("Run now")
router.post('/radar/:id/run', async (req, res) => {
  try {
    const result = await radarService.runRadar(req.params.id, req.session.userId);
    if (!result) return res.status(404).json({ error: 'Radar not found.' });
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('radar run error:', safeError(err));
    res.status(500).json({ error: 'Radar run failed — try again.' });
  }
});

// ─── Pages: portfolio suite (Assets, Vault, Transactions, Goals) ─────────────

router.get('/assets', async (req, res) => {
  try {
    const ctx = await dashboardContext(req);
    // Live Basiq accounts shown separately from manual entries (no double-count)
    const allAccounts = await getAccountsByUserId(req.session.userId).catch(() => []);
    const liveAccounts = allAccounts.filter(a => String(a.account_reference || '').startsWith('basiq:'));
    const connected = aggregateConnected(allAccounts);

    // Real per-row data for the 6 granular tables — each can have multiple
    // rows per user (two properties, three debts at different rates).
    const [cashAccounts, investments, properties, debts, superAccounts, otherAssets] = await Promise.all([
      assetsDb.listCashAccounts(req.session.userId),
      assetsDb.listInvestments(req.session.userId),
      assetsDb.listProperties(req.session.userId),
      assetsDb.listDebts(req.session.userId),
      assetsDb.listSuperAccounts(req.session.userId),
      assetsDb.listOtherAssets(req.session.userId),
    ]);

    res.render('dashboard-assets', {
      ...ctx, pageTitle: 'Assets & Liabilities',
      basiqEnabled: basiqService.hasBasiq(),
      liveAccounts, connected,
      cashAccounts, investments, properties, debts, superAccounts, otherAssets,
    });
  } catch (err) {
    console.error('/assets error:', safeError(err));
    res.status(500).render('error', { layout: false, message: 'Failed to load Assets & Liabilities.' });
  }
});

router.get('/vault', async (req, res) => {
  try {
    const ctx = await dashboardContext(req);
    let files = [];
    try { files = await vaultDb.listFiles(req.session.userId, 'vault'); }
    catch (e) { console.error('vault list error (run migrations?):', safeError(e)); }
    res.render('dashboard-vault', { ...ctx, pageTitle: 'Vault', files });
  } catch (err) {
    console.error('/vault error:', safeError(err));
    res.status(500).render('error', { layout: false, message: 'Failed to load Vault.' });
  }
});

// Upload a document (Vault or a bank statement). Stored in Postgres bytea.
router.post('/vault/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file received.' });
    const kind = req.body.kind === 'statement' ? 'statement' : 'vault';
    // Pull readable text so Maal can answer from the doc + extract figures.
    // Best-effort: failure just means the file is stored but not yet readable.
    let extractedText = '';
    try { extractedText = await extractText(req.file.buffer, req.file.mimetype, req.file.originalname); }
    catch (e) { console.error('extract on upload failed:', safeError(e)); }
    const ALLOWED_MIME = new Set([
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/msword', 'text/plain', 'text/csv',
      'image/jpeg', 'image/png', 'image/gif', 'image/webp',
    ]);
    const safeMime = ALLOWED_MIME.has(req.file.mimetype) ? req.file.mimetype : 'application/octet-stream';
    const id = await vaultDb.addFile(req.session.userId, {
      kind,
      filename: String(req.file.originalname || 'document').slice(0, 255),
      mime: safeMime,
      size: req.file.size,
      content: req.file.buffer,
      extractedText,
    });
    res.json({ ok: true, id, filename: req.file.originalname, size: req.file.size, hasText: !!extractedText });
  } catch (err) {
    if (err && err.code === 'VAULT_QUOTA') return res.status(413).json({ error: err.message });
    console.error('vault upload error:', safeError(err));
    res.status(500).json({ error: 'Upload failed.' });
  }
});

// Read a stored document and propose profile figures the user can apply.
// Returns candidates only — nothing is written until the user confirms via
// the existing /assets/update endpoint.
router.post('/vault/extract/:id', async (req, res) => {
  try {
    const doc = await vaultDb.getTextById(req.params.id, req.session.userId);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    if (!doc.extracted_text) {
      return res.json({ ok: true, fields: [], reason: 'no-text',
        message: 'Maal could not read text from this file. Scanned or image files need OCR (coming soon) — try a digital PDF, Word or CSV.' });
    }
    if (!advisor.hasAdvisor()) {
      return res.json({ ok: true, fields: [], reason: 'ai-unavailable',
        message: 'The AI isn’t configured on this server yet, so figures can’t be extracted.' });
    }
    const { fields, reason } = await advisor.extractFigures(doc.extracted_text);
    res.json({ ok: true, fields: fields || [], reason, filename: doc.filename });
  } catch (err) {
    console.error('vault extract error:', safeError(err));
    res.status(500).json({ error: 'Could not read that document.' });
  }
});

// List uploaded files of a kind (JSON) — used by the transactions statement list
router.get('/vault/list/:kind', async (req, res) => {
  try {
    const kind = req.params.kind === 'statement' ? 'statement' : 'vault';
    const files = await vaultDb.listFiles(req.session.userId, kind);
    res.json({ ok: true, files });
  } catch (err) {
    console.error('vault list error:', safeError(err));
    res.status(500).json({ error: 'Could not list files.' });
  }
});

// Download / view a stored file
router.get('/vault/file/:id', async (req, res) => {
  try {
    const f = await vaultDb.getFile(req.params.id, req.session.userId);
    if (!f) return res.status(404).render('error', { layout: false, message: 'File not found.' });
    // SECURITY: force download (attachment) to prevent inline HTML/script execution (XSS)
    // Sanitise filename to alphanumeric, dots, hyphens, underscores only
    const safeFilename = (f.filename || 'document').replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    res.send(f.content);
  } catch (err) {
    console.error('vault download error:', safeError(err));
    res.status(500).render('error', { layout: false, message: 'Could not load the file.' });
  }
});

router.delete('/vault/file/:id', async (req, res) => {
  try {
    await vaultDb.deleteFile(req.params.id, req.session.userId);
    res.json({ ok: true });
  } catch (err) {
    console.error('vault delete error:', safeError(err));
    res.status(500).json({ error: 'Could not delete file.' });
  }
});

router.get('/transactions', async (req, res) => {
  try {
    const ctx = await dashboardContext(req);
    // Live accounts + transactions if Basiq is configured and the user has connected
    let liveTransactions = [];
    let liveAccounts = [];
    if (basiqService.hasBasiq() && ctx.user.basiq_user_id) {
      try {
        [liveAccounts, liveTransactions] = await Promise.all([
          basiqService.getAccounts(ctx.user.basiq_user_id),
          basiqService.getTransactions(ctx.user.basiq_user_id, 25),
        ]);
      } catch (e) {
        console.error('Basiq fetch failed:', safeError(e));
      }
    }
    // Fall back to transactions persisted at sync time if the live call
    // returned nothing (API hiccup, expired consent, etc.)
    if (!liveTransactions.length) {
      try {
        const rows = await getRecentTransactions(req.session.userId, 25);
        liveTransactions = rows.map(r => ({
          description: r.description,
          amount: r.amount,
          postDate: r.post_date ? new Date(r.post_date).toISOString() : '',
        }));
      } catch (e) { /* table may not exist before migration */ }
    }
    let statementFiles = [];
    try { statementFiles = await vaultDb.listFiles(req.session.userId, 'statement'); }
    catch (e) { /* table may not exist before migration */ }
    res.render('dashboard-transactions', {
      ...ctx,
      pageTitle: 'Transactions',
      basiqEnabled: basiqService.hasBasiq(),
      basiqStatus: req.query.basiq || null,
      basiqReason: req.query.reason || null,
      basiqImportRun: /^\d+$/.test(String(req.query.import_run || ''))
        ? String(req.query.import_run)
        : null,
      liveTransactions,
      liveAccounts,
      statementFiles,
    });
  } catch (err) {
    console.error('/transactions error:', safeError(err));
    res.status(500).render('error', { layout: false, message: 'Failed to load Transactions.' });
  }
});

router.get('/goals', async (req, res) => {
  try {
    const ctx = await dashboardContext(req);
    let goals = [];
    try { goals = await goalsDb.listGoals(req.session.userId); }
    catch (e) { console.error('goals list error (run migrations?):', safeError(e)); }
    res.render('dashboard-goals', { ...ctx, pageTitle: 'Goals', goals });
  } catch (err) {
    console.error('/goals error:', safeError(err));
    res.status(500).render('error', { layout: false, message: 'Failed to load Goals.' });
  }
});

router.post('/goals', async (req, res) => {
  try {
    const name = String(req.body.name || '').trim().slice(0, 120);
    const target = Number(req.body.target);
    if (!name || isNaN(target) || target <= 0) return res.status(400).json({ error: 'Add a name and a target amount.' });
    // Legacy EJS goals are manually-tracked (no live source). Map the old
    // {name,type,target,current} shape onto the new source-linked columns.
    const created = await goalsDb.createGoal(req.session.userId, {
      name,
      source_type: 'manual',
      target_amount: target,
      current_amount: Number(req.body.current) || 0,
    });
    res.json({ ok: true, id: created && created.id });
  } catch (err) {
    console.error('goal create error:', safeError(err));
    res.status(500).json({ error: 'Could not create goal.' });
  }
});

router.post('/goals/:id/progress', async (req, res) => {
  try {
    await goalsDb.updateGoalProgress(req.params.id, req.session.userId, Number(req.body.current) || 0);
    res.json({ ok: true });
  } catch (err) {
    console.error('goal progress error:', safeError(err));
    res.status(500).json({ error: 'Could not update goal.' });
  }
});

router.delete('/goals/:id', async (req, res) => {
  try {
    await goalsDb.deleteGoal(req.params.id, req.session.userId);
    res.json({ ok: true });
  } catch (err) {
    console.error('goal delete error:', safeError(err));
    res.status(500).json({ error: 'Could not delete goal.' });
  }
});

// ─── API: update a single asset/liability field on the profile ───────────────

const ASSET_FIELDS = ['super_balance', 'investment_portfolio', 'property_value', 'cash_savings', 'monthly_expenses', 'hecs_balance', 'total_debt'];

router.post('/assets/update', async (req, res) => {
  try {
    const { field, amount } = req.body;
    if (!ASSET_FIELDS.includes(field)) return res.status(400).json({ error: 'Unknown field.' });
    const value = Number(amount);
    if (isNaN(value) || value < 0) return res.status(400).json({ error: 'Invalid amount.' });

    const existing = (await getProfileByUserId(req.session.userId)) || {};
    const merged = { ...existing, [field]: value };
    await updateProfile(req.session.userId, merged);
    // Await score recalc so refreshMaalScore() on the client always gets the fresh score
    await autoRecalcScores(req.session.userId, merged).catch(() => {});
    res.json({ ok: true });
  } catch (err) {
    console.error('assets/update error:', safeError(err));
    res.status(500).json({ error: 'Failed to save.' });
  }
});

// ─── API: clear/remove a manual asset or liability field ─────────────────────
router.post('/assets/remove', async (req, res) => {
  try {
    const { field } = req.body;
    if (!ASSET_FIELDS.includes(field)) return res.status(400).json({ error: 'Unknown field.' });

    const existing = (await getProfileByUserId(req.session.userId)) || {};
    const merged = { ...existing, [field]: null };
    await updateProfile(req.session.userId, merged);
    await autoRecalcScores(req.session.userId, merged).catch(() => {});
    res.json({ ok: true });
  } catch (err) {
    console.error('assets/remove error:', safeError(err));
    res.status(500).json({ error: 'Failed to remove.' });
  }
});

// ─── API: per-row CRUD on the granular asset/liability tables ────────────────
// Replaces the single-value ASSET_FIELDS model above for the 5 relationalized
// concepts (cash, investments, properties, debts, super) — a user can now
// have multiple rows per type (two properties, three debts at different
// rates), which flat columns can't represent. hecs_balance and
// monthly_expenses are NOT part of this — they stay on the flat-column API
// above (see the assets-liabilities plan for why HECS is excluded).

const ASSET_TYPES = {
  cash: { list: assetsDb.listCashAccounts, get: assetsDb.getCashAccount, create: assetsDb.createCashAccount, update: assetsDb.updateCashAccount, del: assetsDb.deleteCashAccount },
  investments: { list: assetsDb.listInvestments, get: assetsDb.getInvestment, create: assetsDb.createInvestment, update: assetsDb.updateInvestment, del: assetsDb.deleteInvestment },
  properties: { list: assetsDb.listProperties, get: assetsDb.getProperty, create: assetsDb.createProperty, update: assetsDb.updateProperty, del: assetsDb.deleteProperty },
  debts: { list: assetsDb.listDebts, get: assetsDb.getDebt, create: assetsDb.createDebt, update: assetsDb.updateDebt, del: assetsDb.deleteDebt },
  super: { list: assetsDb.listSuperAccounts, get: assetsDb.getSuperAccount, create: assetsDb.createSuperAccount, update: assetsDb.updateSuperAccount, del: assetsDb.deleteSuperAccount },
  other: { list: assetsDb.listOtherAssets, get: assetsDb.getOtherAsset, create: assetsDb.createOtherAsset, update: assetsDb.updateOtherAsset, del: assetsDb.deleteOtherAsset },
};

async function refreshScoreAfterAssetChange(userId) {
  try {
    const rawProfile = await getProfileByUserId(userId);
    const assetSummary = await assetsDb.getAssetSummary(userId);
    const effectiveProfile = assetsDb.mergeAssetSummaryIntoProfile(rawProfile, assetSummary);
    await autoRecalcScores(userId, effectiveProfile);
  } catch (e) {
    console.error('refreshScoreAfterAssetChange error:', safeError(e));
  }
}

router.post('/assets/:type', async (req, res) => {
  const typeCfg = ASSET_TYPES[req.params.type];
  if (!typeCfg) return res.status(400).json({ error: 'Unknown asset type.' });
  try {
    const row = await typeCfg.create(req.session.userId, req.body || {});
    await refreshScoreAfterAssetChange(req.session.userId);
    res.json({ ok: true, row });
  } catch (err) {
    console.error('asset create error:', safeError(err));
    res.status(500).json({ error: 'Failed to save.' });
  }
});

router.put('/assets/:type/:id', async (req, res) => {
  const typeCfg = ASSET_TYPES[req.params.type];
  if (!typeCfg) return res.status(400).json({ error: 'Unknown asset type.' });
  try {
    const row = await typeCfg.update(req.params.id, req.session.userId, req.body || {});
    if (!row) return res.status(404).json({ error: 'Not found.' });
    await refreshScoreAfterAssetChange(req.session.userId);
    res.json({ ok: true, row });
  } catch (err) {
    console.error('asset update error:', safeError(err));
    res.status(500).json({ error: 'Failed to save.' });
  }
});

router.delete('/assets/:type/:id', async (req, res) => {
  const typeCfg = ASSET_TYPES[req.params.type];
  if (!typeCfg) return res.status(400).json({ error: 'Unknown asset type.' });
  try {
    const deleted = await typeCfg.del(req.params.id, req.session.userId);
    if (!deleted) return res.status(404).json({ error: 'Not found.' });
    await refreshScoreAfterAssetChange(req.session.userId);
    res.json({ ok: true });
  } catch (err) {
    console.error('asset delete error:', safeError(err));
    res.status(500).json({ error: 'Failed to delete.' });
  }
});

// ─── API: persist a notification preference toggle ───────────────────────────

const NOTIFICATION_KEYS = ['portfolio_summary', 'market_alerts', 'research_reports', 'spending_alerts', 'score_changes', 'product_updates'];

router.post('/settings/notifications', async (req, res) => {
  try {
    const { key, value } = req.body;
    if (!NOTIFICATION_KEYS.includes(key)) return res.status(400).json({ error: 'Unknown preference.' });
    const { setNotificationPref } = require('../db/users');
    await setNotificationPref(req.session.userId, key, !!value);
    res.json({ ok: true });
  } catch (err) {
    console.error('settings/notifications error:', safeError(err));
    res.status(500).json({ error: 'Failed to save preference.' });
  }
});

// ─── API: toggle two-factor authentication ───────────────────────────────────

router.post('/settings/2fa', async (req, res) => {
  try {
    const { setTwoFactor } = require('../db/users');
    const enabled = !!req.body.enabled;
    await setTwoFactor(req.session.userId, enabled);
    res.json({ ok: true, enabled });
  } catch (err) {
    console.error('settings/2fa error:', safeError(err));
    res.status(500).json({ error: 'Failed to update two-factor authentication.' });
  }
});

// ─── Page: /dashboard/settings ───────────────────────────────────────────────

router.get('/settings', async (req, res) => {
  try {
    const ctx = await dashboardContext(req);
    const planNames = { pro: 'Maal Pro ($20/mo)', max: 'Maal Max ($200/mo)' };
    res.render('dashboard-settings', {
      ...ctx,
      pageTitle: 'Settings',
      billingStatus: req.query.billing || null,
      billingPlanName: planNames[req.query.plan] || '',
    });
  } catch (err) {
    console.error('/settings error:', safeError(err));
    res.status(500).render('error', { layout: false, message: 'Failed to load Settings.' });
  }
});

// ─── Page: /dashboard/scores ─────────────────────────────────────────────────

router.get('/scores', async (req, res) => {
  try {
    const { user, profile: rawProfile, session } = await dashboardContext(req);
    const assetSummary = await assetsDb.getAssetSummary(req.session.userId);
    const profile = assetsDb.mergeAssetSummaryIntoProfile(rawProfile, assetSummary);
    const maalScore = computeMaalScore(profile);

    // Historical Maal Score snapshots for the history table (last 20 entries)
    const scores = await getScoresByUserId(req.session.userId, 50);
    const maalHistory = scores.filter(s => s.score_type === 'maal_score').slice(0, 20).reverse();

    res.render('dashboard-scores', {
      user, profile, session,
      maalScore,
      maalHistory,
      pageTitle: 'Scores'
    });
  } catch (err) {
    console.error('/scores error:', safeError(err));
    res.status(500).render('error', { layout: false, message: 'Failed to load scores.' });
  }
});

// ─── Page: /dashboard/scores/recalculate ────────────────────────────────────

router.post('/scores/recalculate', async (req, res) => {
  try {
    const userId = req.session.userId;
    const rawProfile = await getProfileByUserId(userId);
    if (!rawProfile || !rawProfile.completed_onboarding) {
      return res.redirect('/onboarding');
    }
    const recalcAssetSummary = await assetsDb.getAssetSummary(userId);
    const profile = assetsDb.mergeAssetSummaryIntoProfile(rawProfile, recalcAssetSummary);

    const scoreData = {
      // age proxy: graduated ~25, years_in_practice added (legacy field; prefer DOB from onboarding_data)
      age: profile.years_in_practice ? 25 + (Number(profile.years_in_practice) || 0) : 30,
      annualIncome: profile.annual_income,
      hecsBalance: profile.hecs_balance,
      superBalance: profile.super_balance,
      investmentBalance: profile.investment_portfolio,
      propertyValue: profile.property_value,
      otherDebtBalance: profile.total_debt,
      insuranceCover: profile.insurance_cover || 'none',
      retirementAge: profile.retirement_age || 65,
      investmentAllocation: profile.onboarding_data?.investmentAllocation || [],
    };

    const result = computeScore(scoreData);

    // Save Financial Health Score
    await saveScore(userId, {
      score_type: 'financial_health',
      score_value: result.score,
      grade: result.grade,
      score_breakdown: result.components,
      diagnosis: result.diagnosis,
      halal_compliance_score: result.halalComplianceScore,
      portfolio_health_score: result.portfolioHealthScore,
      action_plan: result.recommendations,
    });

    // Save portfolio diversification signal under legacy 'ethical_score' type
    // (non-destructive DB compat; not surfaced in UI)
    await saveScore(userId, {
      score_type: 'ethical_score',
      score_value: result.halalComplianceScore,
      grade: result.halalComplianceScore >= 80 ? 'Excellent'
           : result.halalComplianceScore >= 60 ? 'Good'
           : result.halalComplianceScore >= 40 ? 'Fair' : 'Needs Work',
      score_breakdown: {},
      diagnosis: null,
    });

    // Save Maal Score — the score actually shown on /dashboard and /dashboard/scores
    const maal = computeMaalScore(profile);
    await saveScore(userId, {
      score_type: 'maal_score',
      score_value: maal.score,
      grade: maal.band,
      score_breakdown: maal.pillars,
      diagnosis: null,
      action_plan: [],
    });

    // Save recommendations
    if (result.recommendations.length) {
      await saveRecommendationsBatch(userId, result.recommendations);
    }

    res.redirect('/dashboard/scores');
  } catch (err) {
    console.error('recalculate error:', safeError(err));
    res.status(500).render('error', { layout: false, message: 'Recalculation failed.' });
  }
});

// ─── Page: /dashboard/recommendations ───────────────────────────────────────

router.get('/recommendations', async (req, res) => {
  try {
    const { user, profile, session } = await dashboardContext(req);
    const filter = req.query.filter || 'all';
    const recs = await getRecommendationsByUserId(req.session.userId, filter);

    res.render('dashboard-recommendations', {
      user, profile, session,
      recommendations: recs, filter,
      pageTitle: 'Recommendations'
    });
  } catch (err) {
    console.error('/recommendations error:', safeError(err));
    res.status(500).render('error', { layout: false, message: 'Failed to load recommendations.' });
  }
});

// ─── API: accept/dismiss recommendation ──────────────────────────────────────

router.post('/recommendations/:id/status', async (req, res) => {
  try {
    const { status } = req.body;
    const VALID_STATUSES = ['accepted', 'dismissed', 'pending'];
    if (!VALID_STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status.' });
    await updateRecommendationStatus(req.params.id, status, req.session.userId);
    res.json({ ok: true });
  } catch (err) {
    console.error('Update rec status error:', safeError(err));
    res.status(500).json({ error: 'Failed to update recommendation.' });
  }
});

// ─── Page: /dashboard/accounts ────────────────────────────────────────────────

router.get('/accounts', async (req, res) => {
  try {
    const { user, profile, session } = await dashboardContext(req);
    const accounts = await getAccountsByUserId(req.session.userId);
    res.render('dashboard-accounts', {
      user, profile, session, accounts,
      basiqEnabled: basiqService.hasBasiq(),
      pageTitle: 'Linked Accounts'
    });
  } catch (err) {
    console.error('/accounts error:', safeError(err));
    res.status(500).render('error', { layout: false, message: 'Failed to load accounts.' });
  }
});

// ─── API: add linked account ─────────────────────────────────────────────────

router.post('/accounts', async (req, res) => {
  try {
    const { institution_name, institution_type, account_reference, balance } = req.body;
    if (!institution_name) return res.status(400).json({ error: 'Institution name required.' });
    await addAccount(req.session.userId, {
      institution_name, institution_type, account_reference,
      balance: Number(balance) || 0
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('Add account error:', safeError(err));
    res.status(500).json({ error: 'Failed to add account.' });
  }
});

// ─── API: delete linked account ──────────────────────────────────────────────

router.delete('/accounts/:id', async (req, res) => {
  try {
    await deleteAccount(req.params.id, req.session.userId);
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete account error:', safeError(err));
    res.status(500).json({ error: 'Failed to delete account.' });
  }
});

// ─── API: sync linked account (updates last_synced_at) ───────────────────────
router.post('/accounts/:id/sync', async (req, res) => {
  try {
    await syncAccount(req.params.id, req.session.userId);
    res.json({ ok: true });
  } catch (err) {
    console.error('Sync account error:', safeError(err));
    res.status(500).json({ error: 'Failed to sync account.' });
  }
});

// ─── Page: /dashboard/profile ───────────────────────────────────────────────

router.get('/profile', async (req, res) => {
  try {
    const { user, profile, session } = await dashboardContext(req);
    const accounts = await getAccountsByUserId(req.session.userId);
    res.render('dashboard-profile', {
      user, profile, session, accounts,
      pageTitle: 'Profile',
      success: null, error: null
    });
  } catch (err) {
    console.error('/profile error:', safeError(err));
    res.status(500).render('error', { layout: false, message: 'Failed to load profile.' });
  }
});

// ─── API: update profile ──────────────────────────────────────────────────────

// Strip "$", commas and spaces from money inputs → number (keeps cents)
function parseMoney(v) {
  const n = Number(String(v == null ? '' : v).replace(/[^0-9.-]/g, ''));
  return isNaN(n) ? 0 : n;
}

router.post('/profile',
  body('name').trim().isLength({ min: 1 }),
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        const ctx = await dashboardContext(req);
        return res.render('dashboard-profile', {
          ...ctx, pageTitle: 'Profile', error: 'Name is required.', success: null
        });
      }

      const b = req.body;
      const { updateName } = require('../db/users');
      await updateName(req.session.userId, b.name.trim());
      req.session.name = b.name.trim();

      // Merge onto the existing profile — upsertProfile overwrites every
      // column, so we must pass the full row, not just the changed fields.
      const existing = (await getProfileByUserId(req.session.userId)) || {};
      const merged = {
        ...existing,
        profession: (b.profession || '').trim() || null,
        years_in_practice: b.years_in_practice ? parseInt(b.years_in_practice, 10) : null,
        annual_income: parseMoney(b.annual_income),
        retirement_age: b.retirement_age ? parseInt(b.retirement_age, 10) : 65,
        hecs_balance: parseMoney(b.hecs_balance),
        super_balance: parseMoney(b.super_balance),
        has_private_health: b.private_health === 'yes',
        // Values-agnostic: columns retained for non-destructive DB compat,
        // but never set from the UI any more.
        prefers_halal: false,
        prefers_esg: false,
        // Soft personalisation fields → JSONB (no schema churn)
        onboarding_data: {
          ...(existing.onboarding_data || {}),
          preferences: (b.preferences || '').trim(),
          dob: b.dob || '',
          marital_status: b.marital_status || '',
          dependants: b.dependants != null && b.dependants !== '' ? parseInt(b.dependants, 10) || 0 : 0,
          tax_residency: b.tax_residency || '',
          state: b.state || '',
          salary_sacrifice: (b.salary_sacrifice || '').trim(),
          super_fund: b.super_fund || '',
          super_option: b.super_option || '',
          risk_tolerance: b.risk_tolerance || '',
          experience: b.experience || '',
        },
      };
      await updateProfile(req.session.userId, merged);

      // Keep the granular super_accounts table in sync too — but only when
      // it's safe to guess which row the user means. Profile Settings can
      // be saved repeatedly, so a blind create() here would pile up
      // duplicate rows on every save. If the user already manages multiple
      // manual super funds via /dashboard/assets, leave those alone rather
      // than guess which one this field refers to.
      try {
        const manualSuper = (await assetsDb.listSuperAccounts(req.session.userId)).filter((r) => r.source !== 'basiq');
        if (manualSuper.length === 1) {
          await assetsDb.updateSuperAccount(manualSuper[0].id, req.session.userId, { balance: merged.super_balance });
        } else if (manualSuper.length === 0 && merged.super_balance > 0) {
          await assetsDb.createSuperAccount(req.session.userId, { label: 'Superannuation', balance: merged.super_balance, source: 'manual' });
        }
      } catch (e) {
        console.error('profile super sync error:', safeError(e));
      }

      const { user, profile, session } = await dashboardContext(req);
      res.render('dashboard-profile', {
        user, profile, session,
        pageTitle: 'Profile',
        success: 'Profile saved.', error: null
      });
    } catch (err) {
      console.error('Update profile error:', safeError(err));
      const ctx = await dashboardContext(req);
      res.render('dashboard-profile', {
        ...ctx, pageTitle: 'Profile', error: 'Failed to save profile.', success: null
      });
    }
  }
);

// ─── Page: /dashboard/history ────────────────────────────────────────────────

router.get('/history', async (req, res) => {
  try {
    const { user, profile, session } = await dashboardContext(req);
    const scores = await getScoresByUserId(req.session.userId, 100);
    const recs = await getRecommendationsByUserId(req.session.userId, 'all');
    res.render('dashboard-history', {
      user, profile, session, scores, recommendations: recs,
      pageTitle: 'History'
    });
  } catch (err) {
    console.error('/history error:', safeError(err));
    res.status(500).render('error', { layout: false, message: 'Failed to load history.' });
  }
});

// ─── Helper: age from profile ───────────────────────────────────────────────

function ageFromProfile(profile) {
  const dob = profile && profile.onboarding_data && profile.onboarding_data.dob;
  if (dob) {
    let birth;
    if (dob.includes('/')) {
      const [d, m, y] = dob.split('/');
      birth = new Date(Number(y), Number(m) - 1, Number(d));
    } else {
      birth = new Date(dob);
    }
    if (!isNaN(birth.getTime())) {
      return Math.floor((Date.now() - birth.getTime()) / (365.25 * 24 * 3600 * 1000));
    }
  }
  return Math.min(75, Math.max(22, 25 + (Number(profile && profile.years_in_practice) || 0)));
}

function maritalFromProfile(profile) {
  const raw = ((profile && profile.onboarding_data && profile.onboarding_data.marital_status) || '').toLowerCase();
  return raw.includes('married') || raw.includes('couple') || raw.includes('de facto') ? 'couple' : 'single';
}

// ─── Page: /dashboard/projections ───────────────────────────────────────────

router.get('/projections', async (req, res) => {
  try {
    const { user, profile, session } = await dashboardContext(req);
    const age          = ageFromProfile(profile);
    const salary       = Number(profile && profile.annual_income) || 0;
    const superBal     = Number(profile && profile.super_balance) || 0;
    const retirementAge = Number(profile && profile.retirement_age) || 67;
    const maritalStatus = maritalFromProfile(profile);
    const extra        = 0;

    // Guard: retirementAge must be strictly greater than age to avoid division-by-zero crashes
    let safeRetirementAge = retirementAge;
    if (age >= safeRetirementAge) safeRetirementAge = age + 1;
    const projection = superProjection({ currentBalance: superBal, salary, age, retirementAge: safeRetirementAge, maritalStatus, extraAnnual: extra });
    const mc = monteCarlo({ currentBalance: superBal, salary, age, retirementAge: safeRetirementAge, maritalStatus, simulations: 1000, seed: 42 });

    let narration = null;
    try {
      const { complete } = require('../services/advisor');
      const gap = mc.asfaTarget - mc.p50;
      const msgs = [
        { role: 'system', content: 'You are an educational financial wellness assistant for Maal, an Australian platform for everyday Australians. Keep responses factual, concise, and educational — never personal financial advice.' },
        { role: 'user', content: `Write a 3-sentence retirement projection summary for an everyday Australian (educational purposes only):
Age ${age}, salary $${salary.toLocaleString('en-AU')}, current super $${superBal.toLocaleString('en-AU')}, retiring at ${retirementAge}.
Median projection: $${mc.p50.toLocaleString('en-AU')} | ASFA comfortable target: $${mc.asfaTarget.toLocaleString('en-AU')} | Success rate: ${mc.successRate}%
${gap > 0 ? 'They have a gap of $' + Math.abs(gap).toLocaleString('en-AU') + ' to the ASFA comfortable target.' : 'They are on track or ahead of the ASFA comfortable target.'}
Mention projection uncertainty and that this is not financial advice.` }
      ];
      narration = await complete(msgs, { tier: 'strong', max_tokens: 180 });
    } catch (_e) { /* narration optional */ }

    res.render('dashboard-projections', {
      user, profile, session,
      age, salary, superBal, retirementAge, maritalStatus,
      projection, mc, narration,
      pageTitle: 'Projections'
    });
  } catch (err) {
    console.error('/projections error:', safeError(err));
    res.status(500).render('error', { layout: false, message: 'Failed to load Projections.' });
  }
});

// ─── API: /dashboard/projections/what-if ────────────────────────────────────

router.get('/projections/what-if', async (req, res) => {
  try {
    const { profile } = await dashboardContext(req);
    const age          = ageFromProfile(profile);
    const salary       = Number(profile && profile.annual_income) || 0;
    const superBal     = Number(profile && profile.super_balance) || 0;
    const retirementAge = Number(profile && profile.retirement_age) || 67;
    const maritalStatus = maritalFromProfile(profile);
    const extra        = Math.max(0, Math.min(100000, Number(req.query.extra) || 0));

    // Guard: retirementAge must be strictly greater than age
    let safeRetirementAge2 = retirementAge;
    if (age >= safeRetirementAge2) safeRetirementAge2 = age + 1;
    const projection = superProjection({ currentBalance: superBal, salary, age, retirementAge: safeRetirementAge2, maritalStatus, extraAnnual: extra });
    const mc = monteCarlo({ currentBalance: superBal, salary, age, retirementAge: safeRetirementAge2, maritalStatus, simulations: 1000, seed: 42, extraAnnual: extra });

    res.json({ ok: true, projection, mc, extra });
  } catch (err) {
    console.error('/projections error:', safeError(err));
    res.status(500).json({ error: 'Projection failed. Please try again.' });
  }
});


module.exports = router;
