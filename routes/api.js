// routes/api.js — JSON API for the React SPA
const { safeError } = require('../lib/safe-log');
const { clearSessionCookie } = require('../lib/session-cookie');
const { isOwnOriginRequest } = require('../lib/security-headers');
const { clientIP } = require('../lib/origin-lock');
const express = require('express');
const router = express.Router();
const { findUserById, findUserWithTrial } = require('../db/users');
const { LOGIN_ERROR, verifyPasswordLogin } = require('../services/password-auth');
const securityEvents = require('../lib/security-events');
const { parseRetirementAge, RETIREMENT_AGE_ERROR } = require('../lib/retirement-age');
const { requestSignup } = require('../services/signup-verification');
const pool = require('../db/pool');
const multer = require('multer');
const { body, validationResult } = require('express-validator');

const VAULT_FILE_BYTES = 10 * 1024 * 1024;
// Allow room for multipart headers and boundaries without reducing the file limit.
const VAULT_BODY_BYTES = VAULT_FILE_BYTES + 64 * 1024;
const parseVaultUpload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8', // browsers send file names as UTF-8; multer assumes latin1
  limits: {
    fileSize: VAULT_FILE_BYTES,
    files: 1,
    fields: 1, // optional folderId
    parts: 2,
    fieldSize: 18, // see vaultNames.parseFolderId
    fieldNameSize: 'folderId'.length,
    fieldNestingDepth: 0,
  },
  streamHandler(req, parser) {
    let bytes = 0;
    function countBytes(chunk) {
      bytes += chunk.length;
      if (bytes <= VAULT_BODY_BYTES) return;
      req.removeListener('data', countBytes);
      // Stop the parser before it can consume the chunk that crosses the limit.
      req.unpipe(parser);
      parser.destroy(new Error('Vault request exceeds the multipart size limit'));
      // Multer normally drains the request before reporting a parser error.
      // Reply now and close the connection after flushing the response.
      req.res.set('Connection', 'close').status(413).json({ error: 'Upload is too large.' });
    }
    req.prependListener('data', countBytes);
    req.pipe(parser);
  },
}).single('file');

function vaultUpload(req, res, next) {
  parseVaultUpload(req, res, (err) => {
    if (res.headersSent || res.destroyed) return;
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: 'File exceeds the 10 MiB upload limit.' });
      }
      return res.status(400).json({ error: 'Expected one file and an optional folderId.' });
    }
    next(err);
  });
}

// ─── Auth ─────────────────────────────────────────────────────────────────

router.get('/me', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const user = await findUserById(req.session.userId);
    if (!user) return res.status(401).json({ error: 'Not found' });
    res.json({ id: user.id, email: user.email, name: user.name || null, plan: user.plan || 'free' });
  } catch (e) {
    console.error('/api/me error:', safeError(e));
    res.status(500).json({ error: 'An internal error occurred' });
  }
});

const { authLimiter, aiLimiter, dataExportLimiter, attachTokenPrincipal, marketDataLimiter, importLimiter } = require('../lib/rate-limiters');
const { resetFailedAttempts, recordLogin: _recordLogin, setOtp } = require('../db/users');
const { sendOtpEmail } = require('../services/auth-otp-email');
const { startSecondStep } = require('../services/second-step');
const crypto = require('crypto');

router.post('/auth/login', authLimiter, async (req, res) => {
  const { email, password } = req.body || {};
  if (typeof email !== 'string' || typeof password !== 'string' || !password || !email.trim()) {
    return res.status(401).json({ error: LOGIN_ERROR });
  }
  try {
    const user = await verifyPasswordLogin(email.toLowerCase().trim(), password);
    if (!user) {
      securityEvents.record(req, 'sign_in_failed', { email, method: 'password' });
      return res.status(401).json({ error: LOGIN_ERROR });
    }
    // HEL-232: match the form login. An unverified address finishes signup
    // verification first; a 2FA account needs its emailed code. Either way the
    // code is sent now and /verify-email completes the sign-in.
    if (user.email_verified && user.two_factor_enabled) {
      await startSecondStep(req, user);
      return res.status(202).json({ ok: true, requires2fa: true, next: '/verify-email' });
    }
    if (!user.email_verified) {
      const otp = crypto.randomInt(100000, 1000000).toString();
      await setOtp(user.id, otp, new Date(Date.now() + 10 * 60 * 1000), { purpose: 'verify' });
      try { await sendOtpEmail(user.email, user.name, otp); }
      catch (e) { console.error('/api/auth/login code email failed (continuing to /verify-email):', safeError(e)); }
      req.session.pendingEmail = user.email;
      req.session.otpPurpose = 'verify';
      await new Promise((resolve, reject) => req.session.save(e => e ? reject(e) : resolve()));
      return res.status(202).json({ ok: true, requiresVerification: true, next: '/verify-email' });
    }
    await resetFailedAttempts(user.id);
    await _recordLogin(user.id, clientIP(req));
    securityEvents.record(req, 'sign_in', { userId: user.id, method: 'password' });
    // SECURITY: regenerate session ID to prevent fixation
    await new Promise((resolve, reject) => req.session.regenerate(e => e ? reject(e) : resolve()));
    req.session.userId = user.id;
    req.session.credentialVersion = user.credential_version;
    req.session.userEmail = user.email;
    await new Promise((resolve, reject) => req.session.save(e => e ? reject(e) : resolve()));
    res.json({ user: { id: user.id, email: user.email, plan: user.plan || 'free' } });
  } catch (e) {
    console.error('/api/auth/login error:', safeError(e));
    res.status(500).json({ error: 'An internal error occurred' });
  }
});

router.post('/auth/signup', authLimiter, body('email').isEmail().normalizeEmail(), async (req, res) => {
  const { email, password } = req.body || {};
  if (!validationResult(req).isEmpty() || typeof email !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Email and password required' });
  }
  const strengthError = require('../lib/password-rules').passwordStrengthError(password);
  if (strengthError) return res.status(400).json({ error: strengthError });
  try {
    const blocked = await require('../services/signup-guard').signupBlockReason(req, email);
    if (blocked) return res.status(400).json({ error: blocked, code: 'signup_blocked' });
    await requestSignup(req, { email: email.toLowerCase().trim(), password });
    await new Promise((resolve, reject) => req.session.save(e => e ? reject(e) : resolve()));
    res.status(202).json({
      message: 'If there’s an account for this address, we’ve emailed you the next step.',
      next: '/verify-email',
    });
  } catch (e) {
    console.error('/api/auth/signup error:', safeError(e));
    res.status(500).json({ error: 'An internal error occurred' });
  }
});

router.post('/auth/logout', (req, res) => {
  if (req.session.userId) securityEvents.record(req, 'sign_out', { userId: req.session.userId });
  req.session.destroy(() => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });
});

// ─── Usage metering (specs/silvia-parity-tier1-2.md, decision 10) ──────────
// Count-based per-feature limits by plan, reset on the 1st. Free tier = 0 AI
// usage (launch cost guardrail) — gated endpoints return 402 with an upgrade
// message, and the client renders it as a prompt, never an error.

const planLimits = require('../lib/plan-limits');
const usageDb = require('../db/usage');
// Effective plan = stored plan + 14-day trial (services/access.js). Trial users
// get member limits; an expired trial without a paid plan is 'free' (paywall).
const access = require('../services/access');
const { unknownColumnMessage, badValueMessage } = require('../lib/db-errors');

function send402(res, plan, feature, limit, used, opts) {
  const p = planLimits.normalizePlan(plan);
  res.status(402).json({
    error: planLimits.upgradeMessage(plan, feature, opts),
    code: 'usage_limit',
    // Free here means the trial ended with no paid plan → client shows the paywall.
    trialEnded: p === 'free',
    upgrade: true,
    upgradeUrl: '/app/settings/membership',
    feature,
    plan: p,
    // The member Ask Maal cap is never shown to users, so don't send it.
    limit: p === 'member' && feature === 'advisor_messages' ? null : limit,
    used: p === 'member' && feature === 'advisor_messages' ? null : used,
  });
}

// Check + atomically consume one use of a monthly AI feature. Sends the 402
// itself and returns null when over the limit; otherwise returns { user }.
// The check-and-consume is a single atomic DB op (incrementIfUnder) so two
// concurrent requests can't both slip past the cap. Fails OPEN on infrastructure
// errors — availability wins, and the failure is logged.
async function gateMonthlyAiUsage(req, res, feature) {
  const user = await findUserById(req.session.userId);
  const acc = await access.forUser(user);
  const plan = acc.plan;
  const limit = planLimits.limitForAccess(acc, feature);
  const trial = { trial: planLimits.isTrialAccess(acc) };
  if (limit <= 0) { // Free tier (0) — deny without touching the DB.
    send402(res, plan, feature, limit, 0, trial);
    return null;
  }
  try {
    const newCount = await usageDb.incrementIfUnder(req.session.userId, feature, limit);
    if (newCount === null) {
      send402(res, plan, feature, limit, limit, trial);
      return null;
    }
  } catch (e) {
    console.error('[usage] metering failed open for ' + feature + ':', safeError(e));
  }
  return { user };
}

// GET /api/v1/usage — plan + per-feature usage for the current period.
router.get('/v1/usage', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const period = planLimits.periodKey();
    const [acc, counts, activeRadars] = await Promise.all([
      // If trials can't be read, access.forUser still lets the member in.
      findUserWithTrial(req.session.userId).catch((e) => {
        console.error('[usage] member and trial lookup failed:', safeError(e));
        return findUserById(req.session.userId);
      }).then((user) => access.forUser(user)),
      usageDb.getCounts(req.session.userId),
      usageDb.countActiveRadars(req.session.userId).catch(() => 0),
    ]);
    const plan = acc.plan;
    const features = {};
    planLimits.MONTHLY_FEATURES.forEach((f) => {
      features[f] = { used: counts[f] || 0, limit: planLimits.limitForAccess(acc, f) };
    });
    features.market_briefs = { used: counts.market_briefs || 0, limit: null };
    features.active_radars = { used: activeRadars, limit: planLimits.limitFor(plan, 'active_radars') };
    // HelloMaal AI greys out its composer once this month's allowance is used,
    // without ever learning the member cap (reached is a yes/no).
    const advisorLimit = features.advisor_messages.limit;
    features.advisor_messages.reached = !planLimits.evaluate(plan, 'advisor_messages', features.advisor_messages.used, advisorLimit).allowed;
    // Settings › Membership draws a bar (Figma page 33): how full this month's
    // allowance is, 0–100. The number behind it stays private.
    features.advisor_messages.pct = planLimits.usagePercent(plan, 'advisor_messages', features.advisor_messages.used, advisorLimit);
    // The member Ask Maal cap is never shown: send usage but no number to show.
    if (plan === 'member' || acc.unlimitedAi) features.advisor_messages.limit = null;
    // Usage resets at Sydney midnight on the 1st (planLimits.periodKey).
    const [py, pm] = period.split('-').map(Number);
    const resetsOn = pm === 12 ? `${py + 1}-01-01` : `${py}-${String(pm + 1).padStart(2, '0')}-01`;
    const { MEMBERSHIP, formatAud, offerLine } = require('../lib/membership');
    res.json({
      plan,
      basePlan: acc.basePlan,
      paid: acc.paid,
      paywalled: acc.paywalled,
      trial: acc.trial && {
        active: acc.trial.active,
        endsAt: acc.trial.endsAt ? acc.trial.endsAt.toISOString() : null,
        daysLeft: acc.trial.daysLeft,
      },
      offer: {
        month: formatAud(MEMBERSHIP.monthCents),
        year: formatAud(MEMBERSHIP.yearCents),
        line: offerLine(),
      },
      period, resetsOn, features,
    });
  } catch (e) {
    console.error('/api/v1/usage error:', safeError(e));
    res.status(500).json({ error: 'Could not load usage' });
  }
});

// ─── Advisor (AI chat) ────────────────────────────────────────────────────

async function advisorMessage(req, res, { stream = false } = {}) {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const controller = stream ? new AbortController() : null;
  const signal = controller?.signal;
  const disconnect = () => controller.abort();
  let heartbeat;
  let streaming = false;
  let turn = null; // Advisor analytics for this turn (text only for eligible members)
  const event = (name, data) => {
    signal?.throwIfAborted();
    res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const onStep = stream ? (stage, phase) => event('step', { stage, phase }) : undefined;
  // The answer's draft as it is written (HEL-309): { type: 'delta', text } or
  // { type: 'reset' }. The web chat shows it as "Checking figures" until
  // `final` replaces it.
  const onDraft = stream ? (draft) => event('draft', draft) : undefined;
  if (stream) res.once('close', disconnect);
  try {
    const advisor = require('../services/advisor');
    const { message, history = [], threadId, context } = req.body || {};
    if (typeof message !== 'string' || !message.trim() || !Array.isArray(history)
      || history.slice(-10).some(turn => !turn || !['user', 'assistant'].includes(turn.role) || typeof turn.content !== 'string')) {
      return res.status(400).json({ error: 'Provide a valid message and history.' });
    }
    if (!advisor.hasAdvisor()) {
      if (stream) return res.status(503).json({ error: 'The advisor is temporarily unavailable.' });
      // Env-var names stay in the server log; members see a plain message
      // (the reply renders as markdown, which mangled the underscored names).
      console.warn('[advisor] no model configured — set ANTHROPIC_API_KEY and ANTHROPIC_REASONER_MODEL, or AZURE_OPENAI_*, in the host env');
      return res.json({
        reply: "I'm not able to answer right now because HelloMaal's advisor is offline. Please try again a little later.",
        live: false,
      });
    }

    const radarTool = require('../services/advisor-radar');
    const watch = radarTool.watchPrompt(message);
    if (watch !== null) {
      if (!watch) {
        return res.json({ ok: true, reply: 'Which financial event would you like me to watch? Try “Watch the next RBA rate decision for me.”', live: false });
      }
      const user = await findUserById(req.session.userId);
      const acc = await access.forUser(user);
      const plan = acc.plan;
      const limit = planLimits.limitFor(plan, 'active_radars');
      signal?.throwIfAborted();
      // Each model call that reads a watch request counts as one advisor
      // message, so repeated watch commands can't run unmetered model calls.
      const messageLimit = planLimits.limitForAccess(acc, 'advisor_messages');
      const meter = async () => {
        if (messageLimit <= 0) return false;
        try {
          return (await usageDb.incrementIfUnder(req.session.userId, 'advisor_messages', messageLimit)) !== null;
        } catch (e) {
          console.error('[usage] metering failed open for advisor_messages:', safeError(e));
          return true;
        }
      };
      const result = await radarTool.runWatchTool({ userId: req.session.userId, prompt: watch, limit, signal, meter });
      if (result.limited) return send402(res, plan, 'active_radars', limit, limit);
      if (result.quotaReached) return send402(res, plan, 'advisor_messages', messageLimit, messageLimit, { trial: planLimits.isTrialAccess(acc) });
      return res.json({ ok: true, reply: result.reply, live: false });
    }

    const researchTool = require('../services/advisor-research');
    const question = researchTool.researchQuestion(message, history);
    if (question === '') {
      const reply = 'What would you like me to research? Send “Research” followed by a topic or question.';
      return res.json({ ok: true, reply, widgets: [], followUps: [], citations: [], live: false });
    }
    // Apply the appropriate quota before sending stream headers.
    const gate = await gateMonthlyAiUsage(req, res, question === null ? 'advisor_messages' : 'research_runs');
    if (!gate) return;
    const analytics = require('../services/advisor-analytics');
    turn = analytics.startTurn({
      userId: req.session.userId,
      threadId,
      route: stream ? 'stream' : 'message',
      kind: question === null ? 'chat' : 'research',
      captureContent: await analytics.canCaptureContent(req.session.userId),
      input: message,
      userName: gate.user && gate.user.name,
    });
    signal?.throwIfAborted();
    if (stream) {
      res.set({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
      });
      streaming = true;
      res.flushHeaders();
      onStep('retrieving_data', 'start');
      heartbeat = setInterval(() => {
        if (!signal.aborted && !res.destroyed) res.write(': keep-alive\n\n');
      }, 15000);
      heartbeat.unref();
    }

    // Feed the advisor the SAME dashboard context the EJS /dashboard/ask/message
    // uses: merged effective profile, Maal Score, Vault docs, 30d transactions,
    // 90d net-worth snapshots, goals, cash runway. Without this the React Ask Maal
    // had no access to the user's financial data (advisor.complete = raw model).
    const { effectiveProfile } = require('../services/financial-health');
    const { computeMaalScore } = require('../lib/maal-score');
    const vaultDb = require('../db/vault');
    const { getCashFlowTransactions } = require('../db/transactions');
    const { getSnapshots } = require('../db/snapshots');
    const goalsDb = require('../db/goals');
    const isaacus = require('../services/isaacus');

    const { user } = gate;
    const userId = req.session.userId;
    const memoryDb = require('../db/advisor-memory');

    // Chat turns: start every lookup that doesn't need the profile now, so the
    // database reads, the knowledge search and the Vault legal lookup overlap
    // instead of running one after another before the model is called.
    let clean = null;
    let chatPrep = null;
    let knowledge = null;
    if (question === null) {
      clean = [
        ...history.slice(-10).map((m) => ({ role: m.role, content: m.content })),
        { role: 'user', content: message },
      ];
      const docsPromise = Promise.resolve().then(() => vaultDb.getReadableDocs(userId))
        .then((rows) => require('../lib/vault-names').prioritiseDocs(rows, message))
        .catch((e) => { console.error('vault docs for advisor failed:', safeError(e)); return []; });
      // Legal/tax grounding from the user's own Vault docs (only when they have any).
      const isaacusPromise = docsPromise.then(async (docs) => {
        if (!isaacus.hasIsaacus() || !docs.length) return null;
        try {
          if ((await isaacus.classifyLegalIntent(message, { signal })) < 0.35) return null;
          signal?.throwIfAborted();
          const answer = await isaacus.extractAnswer(message, docs.map((d) => d.extracted_text), { signal });
          return answer ? { text: answer.text, score: answer.score, filename: docs[answer.sourceIndex] ? docs[answer.sourceIndex].filename : null } : null;
        } catch (e) { signal?.throwIfAborted(); console.error('[isaacus] grounding lookup failed:', safeError(e)); return null; }
      });
      chatPrep = Promise.all([
        docsPromise,
        getCashFlowTransactions(userId, 30).catch(() => []),
        getSnapshots(userId, 90).catch(() => []),
        goalsDb.listGoals(userId).catch(() => []),
        // Cross-session memory + the user's custom instructions, injected into the prompt.
        // Only the memories this question needs reach the prompt.
        Promise.resolve().then(() => Promise.all([
          memoryDb.getMemory(userId).then(async (row) => ({ ...row, relevant: await require('../services/advisor-memory').relevantMemory(row.content, clean, { signal }) })),
          memoryDb.getCustomInstructions(userId),
        ]))
          .catch((e) => {
            signal?.throwIfAborted();
            console.error('[advisor] memory/instructions load failed:', safeError(e));
            return [{ content: '', relevant: { facts: '', style: '' }, last_merged_at: null, updated_at: null }, ''];
          }),
        isaacusPromise,
        require('../services/advisor-figures').loadFigures(userId),
      ]);
      knowledge = advisor.fetchKnowledge(clean, signal);
      // Mark as handled so an early exit (abort, profile error) can't raise an
      // unhandled rejection; the awaits below still see any error.
      chatPrep.catch(() => {});
      knowledge.catch(() => {});
    }

    // The same profile as the Financial health page, so the chat quotes the same score.
    const { effective: profile } = await effectiveProfile(userId);
    signal?.throwIfAborted();
    const maal = computeMaalScore(profile);

    if (question !== null) {
      const research = await researchTool.runResearchTool({ user, profile, maal, question, signal, onStep, requireVerification: stream });
      const { reply, widgets, followUps, citations, live } = research;
      turn.end(true, { live: live !== false, output: reply });
      if (stream) {
        event('final', { reply, widgets, followUps, citations });
        event('done', {});
        return res.end();
      }
      return res.json({ ok: true, reply, widgets, followUps, citations, live });
    }

    const [docs, txns, snaps, goals, [memoryRow, customInstructions], isaacusGrounding, figures] = await chatPrep;
    signal?.throwIfAborted();
    const { calculateCashRunway } = require('../lib/spending-cashflow');
    const runway = calculateCashRunway(txns, profile.cash_savings, profile.monthly_expenses);
    const cashRunway = runway.months == null ? null : Math.round(runway.months);

    const extra = { transactions: txns, snapshots: snaps, goals, cashRunway, cashRunwayFromTransactions: runway.fromTransactions, isaacusGrounding, memory: memoryRow.relevant.facts, answerStyle: memoryRow.relevant.style, customInstructions, ...figures, context: require('../lib/advisor-threads').sanitizeUserMeta({ context })?.context };
    // Rich web chat: reply text + generative-UI widgets (filled with the user's
    // real data server-side) + follow-up chips + internal-only citations.
    signal?.throwIfAborted();
    const rich = await advisor.chatRich(user, profile, maal, clean, docs, extra, { signal, onStep, onDraft, requireVerification: stream, knowledge });
    const { reply, widgets, followUps, citations, live } = rich;
    // Replies that drew on Vault documents may quote them, so send no reply text.
    turn.end(true, { live: live !== false, output: docs.length ? '' : reply });
    if (stream) {
      event('final', { reply, widgets, followUps, citations });
      event('done', {});
      res.end();
    } else {
      res.json({ ok: true, reply, widgets, followUps, citations, live });
    }

    // Training pairs (after the response is flushed): only fact-checked answers
    // from members who opted in, de-identified. Off unless
    // ADVISOR_TRAINING_PAIRS=1. Rules: lib/training-pairs.js.
    if (rich.live) {
      setImmediate(() => {
        require('../services/training-pairs').collect({
          userId, userName: user && user.name, kind: 'chat', question: message,
          history: clean.slice(0, -1), answer: rich.reply, check: rich.check, docsCount: docs.length,
        });
      });
    }

    // Deferred memory merge (after the response is flushed, debounced) — updates
    // the user's memory from this turn without adding latency to the reply.
    const memoryService = require('../services/advisor-memory');
    if (rich.live && memoryService.shouldMerge(memoryRow.last_merged_at)) {
      setImmediate(async () => {
        try {
          const transcript = memoryService.transcriptFromMessages([...clean, { role: 'assistant', content: rich.reply }]);
          const updated = await memoryService.mergeMemory(memoryRow.content, transcript);
          // Compare-and-set: dropped if the user cleared/edited memory meanwhile.
          if (updated) await memoryDb.saveMergedMemory(req.session.userId, updated, memoryRow.updated_at);
        } catch (e) { console.error('[advisor] deferred memory merge failed:', safeError(e)); }
      });
    }
  } catch (err) {
    turn?.end(false, { outcome: signal?.aborted || (stream && res.destroyed) ? 'aborted' : 'error' });
    if (signal?.aborted || (stream && res.destroyed)) return;
    const { CAP_REACHED, CAP_REPLY } = require('../lib/ai-usage');
    if (err?.code === CAP_REACHED) {
      // HEL-300: today's spend cap was reached before this answer started.
      console.warn('[advisor] daily spend cap reached; sent the standard reply');
      const capped = { reply: CAP_REPLY, widgets: [], followUps: [], citations: [] };
      if (!streaming) return res.json({ ok: true, ...capped, live: false });
      event('final', capped);
      event('done', {});
      return res.end();
    }
    if (streaming) {
      console.warn('[advisor] streaming answer could not be completed');
      event('error', { message: 'The advisor couldn’t finish your answer. Please try again.' });
      res.end();
    } else if (stream) {
      res.status(500).json({ error: 'The advisor couldn’t finish your answer. Please try again.' });
    } else {
      console.error('advisor message error:', safeError(err));
      res.status(500).json({ reply: 'The advisor hit a snag — try again in a moment.', live: false });
    }
  } finally {
    turn?.end(false, { outcome: 'incomplete' }); // no-op once ended above
    clearInterval(heartbeat);
    if (stream) res.removeListener('close', disconnect);
  }
}

router.post('/v1/advisor/message', aiLimiter, (req, res) => advisorMessage(req, res));
router.post('/v1/advisor/stream', aiLimiter, (req, res) => advisorMessage(req, res, { stream: true }));

// ─── Advisor memory + custom instructions (inspect / edit / clear) ─────────
router.get('/v1/advisor/memory', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const memoryDb = require('../db/advisor-memory');
    const [mem, instructions] = await Promise.all([
      memoryDb.getMemory(req.session.userId),
      memoryDb.getCustomInstructions(req.session.userId),
    ]);
    res.json({ memory: mem.content || '', updatedAt: mem.updated_at || null, customInstructions: instructions });
  } catch (e) {
    console.error('/api/v1/advisor/memory GET error:', safeError(e));
    res.status(500).json({ error: 'Could not load memory' });
  }
});

// PUT { memory?, customInstructions? } — edit either. DELETE clears memory only.
router.put('/v1/advisor/memory', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const memoryDb = require('../db/advisor-memory');
    const d = (req.body && req.body.data && typeof req.body.data === 'object') ? req.body.data : (req.body || {});
    // Hand-edited memory gets the same redaction as the model-synthesised memory
    // (account numbers, BSBs, $ amounts). Custom instructions are kept as typed:
    // they steer the advisor ("my budget is $500"), and redacting them would
    // break that without protecting anything the chat itself doesn't send.
    const { redactSensitive } = require('../services/advisor-memory');
    // Send back what was stored, so the page never shows text that was not kept.
    let memory;
    if (typeof d.memory === 'string') memory = await memoryDb.saveMemory(req.session.userId, redactSensitive(d.memory));
    if (typeof d.customInstructions === 'string') await memoryDb.setCustomInstructions(req.session.userId, d.customInstructions);
    res.json({ ok: true, ...(memory === undefined ? {} : { memory }) });
  } catch (e) {
    console.error('/api/v1/advisor/memory PUT error:', safeError(e));
    res.status(500).json({ error: 'Could not save' });
  }
});

router.delete('/v1/advisor/memory', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const memoryDb = require('../db/advisor-memory');
    await memoryDb.clearMemory(req.session.userId);
    res.json({ ok: true });
  } catch (e) {
    console.error('/api/v1/advisor/memory DELETE error:', safeError(e));
    res.status(500).json({ error: 'Could not clear memory' });
  }
});

router.get('/v1/advisor/status', (req, res) => {
  const advisor = require('../services/advisor');
  res.json({ live: advisor.hasAdvisor() });
});

// ─── Dashboard widgets saved from Ask Maal (generative UI) ─────────────────
// Saved widgets store only their SOURCE — data is recomputed live here from the
// user's current financial data (same context as the advisor), so a saved chart
// stays fresh and never shows a stale snapshot.
async function buildWidgetContext(userId) {
  const { effectiveProfile } = require('../services/financial-health');
  const { computeMaalScore } = require('../lib/maal-score');
  const { getCashFlowTransactions } = require('../db/transactions');
  const { getSnapshots } = require('../db/snapshots');
  const goalsDb = require('../db/goals');
  const { effective: profile } = await effectiveProfile(userId);
  const maal = computeMaalScore(profile);
  const [transactions, snapshots, goals] = await Promise.all([
    getCashFlowTransactions(userId, 30).catch(() => []),
    getSnapshots(userId, 90).catch(() => []),
    goalsDb.listGoals(userId).catch(() => []),
  ]);
  return { profile, maal, transactions, snapshots, goals };
}

router.get('/v1/widgets', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const widgetsDb = require('../db/widgets');
    const { renderSaved } = require('../services/advisor-widgets');
    const saved = await widgetsDb.listWidgets(req.session.userId);
    if (!saved.length) return res.json({ widgets: [] });
    const ctx = await buildWidgetContext(req.session.userId);
    const widgets = saved
      .map((w) => {
        const spec = renderSaved(w.source, w.title, ctx);
        return spec ? { id: w.id, ...spec } : null;
      })
      .filter(Boolean);
    res.json({ widgets });
  } catch (e) {
    console.error('/api/v1/widgets GET error:', safeError(e));
    res.status(500).json({ error: 'Could not load widgets' });
  }
});

router.post('/v1/widgets', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const widgetsDb = require('../db/widgets');
    const { isKnownSource } = require('../services/advisor-widgets');
    const d = (req.body && req.body.data && typeof req.body.data === 'object') ? req.body.data : (req.body || {});
    const source = String(d.source || '');
    if (!isKnownSource(source)) return res.status(400).json({ error: 'Unknown widget source.' });
    const { id, existed } = await widgetsDb.addWidget(req.session.userId, source, d.title);
    res.json({ ok: true, id, existed });
  } catch (e) {
    console.error('/api/v1/widgets POST error:', safeError(e));
    res.status(500).json({ error: 'Could not save widget' });
  }
});

router.delete('/v1/widgets/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const widgetsDb = require('../db/widgets');
    await widgetsDb.removeWidget(req.params.id, req.session.userId);
    res.json({ ok: true });
  } catch (e) {
    console.error('/api/v1/widgets DELETE error:', safeError(e));
    res.status(500).json({ error: 'Could not remove widget' });
  }
});

// Latest persisted integrity result. This route is deliberately registered
// before the generic /v1/:table handler and is always scoped to the session.
router.get('/v1/data-health', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const quality = require('../services/data-quality');
    res.json(await quality.getDataHealth(req.session.userId));
  } catch (error) {
    console.error('/api/v1/data-health error:', safeError(error));
    res.status(500).json({ error: 'Could not load financial data health.' });
  }
});

router.get(
  '/v1/calculation-lineage',
  require('../services/calculation-lineage').listLineageHandler
);

router.get(
  '/v1/background-jobs',
  require('../services/background-jobs').listJobsHandler
);

router.get(
  '/v1/reconciliations',
  require('../services/reconciliation').listReconciliationsHandler
);
router.post(
  '/v1/reconciliations/:accountReference/adjustments',
  require('../services/reconciliation').adjustmentHandler
);
router.get(
  '/v1/reconciliations/:accountReference/adjustments',
  require('../services/reconciliation').listAdjustmentsHandler
);

router.get('/v1/import-runs/:id', require('../services/imports').getImportRunHandler);

router.get(
  '/v1/connection-health',
  require('../services/connection-health').connectionHealthHandler
);

// ─── Markets ─────────────────────────────────────────────────────────────

router.get('/v1/markets/indices', marketDataLimiter, async (req, res) => {
  try {
    const { getGlobalIndices } = require('../services/marketdata');
    res.json(await getGlobalIndices() || []);
  } catch { res.json([]); }
});

router.get('/v1/markets/news', marketDataLimiter, async (req, res) => {
  try {
    const { getMarketNews } = require('../services/marketdata');
    res.json(await getMarketNews() || []);
  } catch { res.json([]); }
});

// Upcoming earnings for the tickers the user holds in `investments`.
router.get('/v1/markets/earnings', async (req, res) => {
  if (!req.session.userId) return res.json([]);
  try {
    const { getUpcomingEarnings } = require('../services/marketdata');
    const { rows } = await pool.query(
      `SELECT DISTINCT ticker FROM investments WHERE user_id = $1 AND ticker IS NOT NULL AND ticker <> ''`,
      [req.session.userId]
    );
    res.json(await getUpcomingEarnings(rows.map((r) => r.ticker)));
  } catch (e) {
    console.error('/api/v1/markets/earnings error:', safeError(e));
    res.json([]);
  }
});

// ─── Notifications ────────────────────────────────────────────────────────

router.get('/v1/notifications', async (req, res) => {
  if (!req.session.userId) return res.json([]);
  try { res.json(await require('../db/extensibility').listNotifications(req.session.userId, req.query.limit)); } catch (e) { res.status(500).json({ error: 'Could not load notifications' }); }
});
router.post('/v1/notifications/read', async (req, res) => { if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' }); try { await require('../db/extensibility').markNotificationsRead(req.session.userId, Array.isArray(req.body?.ids) ? req.body.ids : []); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: 'Could not update notifications' }); } });

// Notification preferences live in routes/extensibility.js (mounted first).

// Model-training consent (Tier 3 PR 1, spec D4). Append-only log; the current
// state is derived by lib/training-consent.js. Only the 'general' scope can be
// set here — CDR consent is captured in the bank-connection flow once
// its lawyer-approved wording ships, never through this endpoint.
router.get('/v1/privacy/training-consent', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const { listForUser } = require('../db/training-consents');
    const { summarize } = require('../lib/training-consent');
    res.json(summarize(await listForUser(req.session.userId)));
  } catch (e) {
    console.error('/api/v1/privacy/training-consent GET error:', safeError(e));
    res.status(500).json({ error: 'Could not load your privacy settings.' });
  }
});

router.post('/v1/privacy/training-consent', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const d = (req.body && req.body.data && typeof req.body.data === 'object') ? req.body.data : (req.body || {});
  if (typeof d.granted !== 'boolean') return res.status(400).json({ error: 'granted must be true or false.' });
  if (d.scope !== undefined && d.scope !== 'general') {
    return res.status(400).json({ error: 'Only general training consent can be changed here.' });
  }
  const source = d.source === 'notice' ? 'notice' : 'settings';
  try {
    const { record, listForUser } = require('../db/training-consents');
    const { summarize } = require('../lib/training-consent');
    await record(req.session.userId, { scope: 'general', granted: d.granted, source });
    // Opting out removes the member's training pairs at once.
    if (d.granted === false) await require('../db/training-pairs').deleteForUser(req.session.userId);
    res.json(summarize(await listForUser(req.session.userId)));
  } catch (e) {
    console.error('/api/v1/privacy/training-consent POST error:', safeError(e));
    res.status(500).json({ error: 'Could not update your privacy settings.' });
  }
});

// ─── Maal Score (authoritative — same engine as the EJS dashboard) ─────────
// GET /api/v1/score → { ok, score, band, pillars, hasData, history }
// Computes the real Maal Score for the logged-in user via lib/maal-score.js
// over the MERGED effective profile (flat user_profiles columns folded with the
// granular asset tables) — identical to GET /dashboard and /dashboard/api/maal-score,
// so the React and EJS dashboards can never disagree. History (oldest-first) comes
// from financial_scores (score_type='maal_score'). Registered before /v1/:table so
// it isn't swallowed as a generic stub.
router.get('/v1/score', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const { computeMaalScore } = require('../lib/maal-score');
    const { recordAndGetScoreSnapshots, getScoreSnapshots, shapeScoreSnapshotHistory } = require('../db/score-snapshots');

    // Same effective profile as the Financial health page (age from a saved
    // date of birth included), so Home and that page never disagree.
    const { effective: effectiveProfile } = await require('../services/financial-health').effectiveProfile(req.session.userId);
    const score = computeMaalScore(effectiveProfile);
    const lineage = require('../services/calculation-lineage')
      .recordScoreMetric(req.session.userId, score, effectiveProfile)
      .catch((e) => console.error('/api/v1/score lineage error:', safeError(e)));

    // Record today's score (upsert, at most one row/user/day) so the React
    // dashboard accrues a real daily history. Best-effort: recording or reading
    // history must never fail the live score. Only persist once the user has
    // actual data, so an empty profile doesn't seed a flat zero line.
    // One statement records and reads; if it fails, the history alone is tried.
    let rows = null;
    if (score.hasData) {
      try {
        rows = await recordAndGetScoreSnapshots(req.session.userId, score, 366);
      } catch (e) {
        console.error('/api/v1/score record error:', safeError(e));
      }
    }
    let history = [];
    try {
      history = shapeScoreSnapshotHistory(rows || await getScoreSnapshots(req.session.userId, 366));
    } catch (e) {
      console.error('/api/v1/score history error:', safeError(e));
    }
    await lineage;

    res.json({ ok: true, ...score, history });
  } catch (e) {
    console.error('/api/v1/score error:', safeError(e));
    res.status(500).json({ ok: false, error: 'Could not compute score' });
  }
});

// ─── Profile (real — over db/profiles.js / user_profiles) ──────────────────
// React models a profile with display_name / age_band / risk (no dedicated
// columns — stored in onboarding_data JSONB) plus real financial columns.
// GET returns the normalized flat object; PATCH is a partial update that never
// clobbers unspecified fields. Both scoped to the session user. Registered
// before /v1/:table so 'profile' isn't treated as a generic (stub) table, and
// so the deliberately-excluded raw user_profiles table stays off the generic API.
router.get('/v1/profile', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const { getProfileByUserId, normalizeProfile } = require('../db/profiles');
    const { findUserById } = require('../db/users');
    const [row, user] = await Promise.all([
      getProfileByUserId(req.session.userId),
      findUserById(req.session.userId),
    ]);
    res.json(normalizeProfile(row, user));
  } catch (e) {
    console.error('/api/v1/profile GET error:', safeError(e));
    res.status(500).json({ error: 'Could not load profile' });
  }
});

// Current canonical totals for the My Wealth overview. This deliberately uses
// db/assets.js rather than recomputing in React so every consumer shares the
// same user-scoped wealth equation.
// Shared calculator contract for Advisor and Forecast. All inputs are owner-scoped.
router.post('/v1/calculators/:name', require('../services/advisor-calculators').calculatorHandler);

router.get('/v1/wealth-summary', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const assetsDb = require('../db/assets');
    const components = await assetsDb.getAssetSummary(req.session.userId);
    res.json({ ...assetsDb.wealthTotalsFromSummary(components), components });
  } catch (e) {
    console.error('/api/v1/wealth-summary error:', safeError(e));
    res.status(500).json({ error: 'Could not load wealth summary' });
  }
});

// Home cash runway and indicative tax estimate.
router.get('/v1/home-insights', require('../services/home-insights').homeInsightsHandler);

// W1.2 shadow read model. Existing asset tables remain the compatibility
// projection until parity has been proven in production; this endpoint exposes
// canonical accounts/holdings/valuations without allowing cross-user reads.
router.get('/v1/wealth/canonical', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    res.json(await require('../db/canonical-wealth').getCanonicalSnapshot(req.session.userId));
  } catch (e) {
    console.error('/api/v1/wealth/canonical error:', safeError(e));
    res.status(500).json({ error: 'Could not load canonical wealth records' });
  }
});

router.post('/v1/wealth/valuations', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const data = req.body || {};
    const required = ['subject_type', 'subject_key', 'classification', 'amount_minor', 'currency', 'as_of'];
    if (required.some((key) => data[key] === undefined || data[key] === null || data[key] === '')) {
      return res.status(400).json({ error: 'Missing required valuation fields' });
    }
    const valuation = await require('../db/canonical-wealth').appendValuation(req.session.userId, data);
    res.status(201).json(valuation);
  } catch (e) {
    console.error('/api/v1/wealth/valuations error:', safeError(e));
    const status = e.message === 'Superseded valuation not found' ? 404 : (e.statusCode || 500);
    res.status(status).json({ error: status < 500 ? e.message : 'Could not append valuation' });
  }
});

router.post('/v1/wealth/import-statement', importLimiter, require('../services/wealth-statement-import').statementImportHandler);

// Governed wealth services. Every calculation persists its exact input snapshot,
// methodology version and evidence lines; partner access is explicit and revocable.
const wealthServices = require('../services/wealth-services-api');
// Zakat calculator page (Services → Zakat). Prices are public market data.
// Services → Estate planning: will builder, dashboard and documents.
require('../services/estate-api').mount(router);
// Services → Income fund + Tax / Financial planning sessions waitlists.
require('../services/services-api').mount(router);
const zakatApi = require('../services/zakat-api');
router.get('/v1/zakat/metal-prices', marketDataLimiter, zakatApi.metalPricesHandler);
router.get('/v1/zakat/prefill-accounts', zakatApi.prefillHandler);
router.get('/v1/zakat/records', zakatApi.listHandler);
router.post('/v1/zakat/records', zakatApi.saveHandler);
router.patch('/v1/zakat/records/:id', zakatApi.updateHandler);
router.delete('/v1/zakat/records/:id', zakatApi.deleteHandler);
router.post('/v1/zakat/runs', wealthServices.calculateZakatHandler);
router.get('/v1/zakat/prefill', wealthServices.zakatPrefillHandler);
router.post('/v1/purification/runs', wealthServices.calculatePurificationHandler);
router.get('/v1/service-runs', wealthServices.listRunsHandler);
router.get('/v1/service-runs/:id/evidence', wealthServices.evidenceHandler);
router.get('/v1/purification/obligations', wealthServices.obligationsHandler);
router.post('/v1/purification/obligations/:id/satisfy', wealthServices.satisfyHandler);
router.get('/v1/marketplace', wealthServices.marketplaceHandler);
router.get('/v1/partner-consents', wealthServices.consentsHandler);
router.post('/v1/partners/:partnerKey/consents', wealthServices.consentHandler);
router.delete('/v1/partner-consents/:id', wealthServices.revokeHandler);
router.post('/v1/admin/partners', wealthServices.partnerManifestHandler);
router.post('/v1/admin/partners/:partnerKey/approval', wealthServices.partnerApprovalHandler);
router.post('/v1/admin/marketplace-governance', wealthServices.governanceHandler);
router.post('/v1/admin/methodologies/:serviceType/:key/:version/approve', wealthServices.methodologyApprovalHandler);
router.post('/v1/admin/purification-ratios', wealthServices.ratioDatasetHandler);
router.post('/v1/admin/partners/:partnerKey/sandbox-certification', wealthServices.sandboxCertificationHandler);

// ─── Collaboration and compliance (Build 8) ───────────────────────────────
// Membership is metadata only: it never widens access to another user's
// financial records. Shared reads require an explicit, active, scope-matched
// accountant/adviser grant and have no write endpoints.
const collaboration = require('../services/collaboration');
router.get('/v1/collaboration/households', collaboration.listHouseholdsHandler);
router.post('/v1/collaboration/households', collaboration.createHouseholdHandler);
router.get('/v1/collaboration/households/:householdId', collaboration.getHouseholdHandler);
router.post('/v1/collaboration/households/:householdId/members', collaboration.addMemberHandler);
router.patch('/v1/collaboration/households/:householdId/members/:userId', collaboration.updateMemberHandler);
router.delete('/v1/collaboration/households/:householdId/members/:userId', collaboration.removeMemberHandler);
router.delete('/v1/collaboration/households/:householdId/invites/:inviteId', collaboration.revokeHouseholdInviteHandler);
router.post('/v1/collaboration/households/:householdId/leave', collaboration.leaveHouseholdHandler);
router.get('/v1/collaboration/household-invites', collaboration.listHouseholdInvitesHandler);
router.post('/v1/collaboration/household-invites/:inviteId/accept', collaboration.acceptHouseholdInviteHandler);
router.post('/v1/collaboration/household-invites/:inviteId/decline', collaboration.declineHouseholdInviteHandler);
router.put('/v1/collaboration/households/:householdId/ownership', collaboration.replaceOwnershipHandler);
router.get('/v1/collaboration/households/:householdId/wealth', collaboration.householdSnapshotHandler);
router.get('/v1/collaboration/grants', collaboration.listGrantsHandler);
router.post('/v1/collaboration/grants', collaboration.createGrantHandler);
router.post('/v1/collaboration/grants/:grantId/accept', collaboration.acceptGrantHandler);
router.delete('/v1/collaboration/grants/:grantId', collaboration.revokeGrantHandler);
router.get('/v1/collaboration/documents', collaboration.listDocumentsHandler);
router.post('/v1/collaboration/documents', collaboration.linkDocumentHandler);
router.delete('/v1/collaboration/documents/:documentId', collaboration.unlinkDocumentHandler);
router.get('/v1/collaboration/shared/:ownerUserId/documents/:documentId', collaboration.sharedDocumentHandler);
router.get('/v1/collaboration/shared/:ownerUserId/tax-export', dataExportLimiter, securityEvents.recordOnSuccess('data_export', { method: 'tax' }), collaboration.taxExportHandler);
router.get('/v1/collaboration/shared/:ownerUserId/:scope', collaboration.sharedReadHandler);

router.patch('/v1/profile', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const { patchProfile, normalizeProfile } = require('../db/profiles');
    const { findUserById } = require('../db/users');
    // Reject invalid profile values with per-field errors.
    const patch = req.body || {};
    const { errors } = require('../lib/profile-details').validateProfileDetails(patch);
    if (parseRetirementAge(patch.retirement_age) === null) {
      errors.retirement_age = RETIREMENT_AGE_ERROR;
    }
    if (Object.keys(errors).length) {
      return res.status(400).json({ error: Object.values(errors)[0], fields: errors });
    }
    const row = await patchProfile(req.session.userId, patch);
    const user = await findUserById(req.session.userId);
    res.json(normalizeProfile(row, user));
  } catch (e) {
    console.error('/api/v1/profile PATCH error:', safeError(e));
    res.status(500).json({ error: 'Could not save profile' });
  }
});

// ─── Financial profile, inside Financial health ───────────────────────────
// Sections the score, the steps and HelloMaal AI all read. Pure rules in
// lib/financial-profile.js; storage is existing user_profiles columns plus
// onboarding_data (no schema change). Scoped to the session user.
async function financialProfileState(userId) {
  const fpLib = require('../lib/financial-profile');
  const [{ row, effective, will }, risk] = await Promise.all([
    require('../services/financial-health').effectiveProfile(userId),
    require('../db/risk-profile').getRiskProfile(userId).catch(() => ({ riskProfile: null })),
  ]);
  const result = require('../lib/risk-profile').toClient(risk && risk.riskProfile);
  return fpLib.readModel(row, { riskDone: !!result, riskLabel: result ? result.label : null, effective, will });
}

router.get('/v1/financial-profile', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    res.json(await financialProfileState(req.session.userId));
  } catch (e) {
    console.error('/api/v1/financial-profile GET error:', safeError(e));
    res.status(500).json({ error: 'Could not load your financial profile.' });
  }
});

router.put('/v1/financial-profile/:section', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const fpLib = require('../lib/financial-profile');
  const section = String(req.params.section || '');
  if (!fpLib.EDITABLE.includes(section)) return res.status(404).json({ error: 'Unknown section.' });
  const { cols, top, fp, errors } = fpLib.validateSection(section, req.body || {});
  if (Object.keys(errors).length) return res.status(400).json({ error: Object.values(errors)[0], fields: errors });
  try {
    const { getProfileByUserId, patchProfile } = require('../db/profiles');
    const current = await getProfileByUserId(req.session.userId);
    const od = current && current.onboarding_data && typeof current.onboarding_data === 'object' ? current.onboarding_data : {};
    // A partner's other details live in Settings → Profile, so never replace one.
    if (od.partner && od.partner.name) delete top.partner;
    const merged = fpLib.mergeSection(od.financial_profile, section, fp, new Date().toISOString());
    await patchProfile(req.session.userId, { ...cols, ...top }, { financialProfile: merged });
    res.json(await financialProfileState(req.session.userId));
  } catch (e) {
    console.error('/api/v1/financial-profile PUT error:', safeError(e));
    res.status(500).json({ error: 'Could not save your details.' });
  }
});

// ─── Net-worth snapshots (real history for the dashboard tiles/charts) ─────
// GET /api/v1/snapshots?days=N → oldest-first immutable daily series.
// Capture is performed by the authenticated daily cron sweep, never by reads.
// Account-filtered history reads only stored observations. The selected IDs
// travel in a JSON body so provider references stay out of request URLs.
router.post('/v1/snapshots/accounts', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const { account_keys: keys, days: requestedDays } = req.body || {};
  if (!Array.isArray(keys) || !keys.length || keys.length > 500
    || !keys.every(require('../lib/account-settings').isSpendingKey)) {
    return res.status(400).json({ error: 'Provide a valid account selection.' });
  }
  const days = Math.min(Math.max(parseInt(requestedDays, 10) || 3660, 1), 3660);
  try {
    const series = await require('../db/account-snapshots').listAccountSnapshotSeries(req.session.userId, [...new Set(keys)], days);
    return res.json(series);
  } catch (error) {
    console.error('Could not load account snapshots:', safeError(error));
    return res.status(500).json({ error: 'Could not load account history.' });
  }
});

router.get('/v1/snapshots', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const { getSnapshots } = require('../db/snapshots');

    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 366, 1), 3660);

    const rows = require('../lib/snapshot-changes').explainSnapshotSeries(
      await getSnapshots(req.session.userId, days)
    );
    res.json(rows.map((r) => ({
      date: r.snap_date,
      netWorth: Number(r.net_worth) || 0,
      assets: Number(r.assets_total) || 0,
      super: Number(r.super_balance) || 0,
      investments: Number(r.invest_balance) || 0,
      debts: Number(r.debts_total) || 0,
      cash: Number(r.cash_balance) || 0,
      change: r.change,
    })));
  } catch (e) {
    console.error('/api/v1/snapshots error:', safeError(e));
    res.status(500).json({ error: 'Could not load snapshots' });
  }
});
router.get(
  '/v1/investment-performance',
  require('../services/investment-performance').investmentPerformanceHandler
);
router.get('/v1/cashflow-forecast', require('../services/cashflow-forecast').forecastHandler);
router.get('/v1/cash-risks', require('../services/cash-risks').cashRiskHandler);
router.post('/v1/monthly-closes/:month', require('../services/monthly-close').monthlyCloseHandler);
router.get('/v1/monthly-closes', require('../services/monthly-close').listMonthlyClosesHandler);
router.post('/v1/financial-export', attachTokenPrincipal, dataExportLimiter, securityEvents.recordOnSuccess('data_export', { method: 'financial' }), require('../services/financial-export').financialExportHandler);
// Settings → Download my data (HEL-207): session-only, user-scoped CSV zip.
router.get('/v1/data-export', require('../lib/security-headers').requireSameOriginIntent, dataExportLimiter, securityEvents.recordOnSuccess('data_export', { method: 'full' }), require('../services/data-export').defaultHandler());
router.get('/v1/data-portability', require('../lib/security-headers').requireSameOriginIntent, attachTokenPrincipal, dataExportLimiter, securityEvents.recordOnSuccess('data_export', { method: 'portability' }), (req, res) => require('../services/collaboration').dataPortabilityHandler(req, res));
router.post('/v1/data-portability', attachTokenPrincipal, dataExportLimiter, securityEvents.recordOnSuccess('data_export', { method: 'portability' }), (req, res) => require('../services/collaboration').dataPortabilityHandler(req, res));
router.post('/v1/account/deletion', require('../services/collaboration').deleteAccountHandler);
router.get('/v1/planning', require('../services/planning').previewHandler);
router.post('/v1/planning', require('../services/planning').saveHandler);
router.get('/v1/planning/history', require('../services/planning').historyHandler);
// Financial health (Figma page 26): score parts, steps to consider and the
// profile summary in one read; steps are kept in step with the member's data.
router.get('/v1/financial-health', require('../services/financial-health').overviewHandler);
router.get('/v1/recommendation-actions', require('../services/financial-health').listHandler);
router.post('/v1/recommendation-actions/refresh', require('../services/financial-health').refreshHandler);
router.post('/v1/recommendation-actions/:id/status', require('../services/financial-health').statusHandler);
router.put('/v1/recommendation-actions/:id/context', require('../services/financial-health').contextHandler);

// ─── Vault (real document storage — Postgres bytea via db/vault.js) ────────
// The React vault page used a Supabase Storage bucket that doesn't exist (the
// adapter has no .storage), so uploads threw and list/delete hit stubs. These
// endpoints store the actual bytes server-side, scoped to req.session.userId.
// Registered before /v1/:table.
const VAULT_ALLOWED_MIME = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword', 'text/plain', 'text/csv',
  'image/jpeg', 'image/png', 'image/gif', 'image/webp',
]);

const vaultNames = require('../lib/vault-names');

// One file in the shape the Vault page uses (also returned by PATCH).
function vaultFileView(f) {
  return {
    id: String(f.id),
    filename: f.filename,
    mime: f.mime || null,
    size_bytes: Number(f.size_bytes) || 0,
    created_at: f.created_at,
    folder_id: f.folder_id == null ? null : String(f.folder_id),
    has_text: !!f.has_text,
    figures_applied_at: f.figures_applied_at || null,
  };
}

// GET /api/v1/vault → the member's files, newest first (metadata only).
router.get('/v1/vault', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const vaultDb = require('../db/vault');
    const files = await vaultDb.listFiles(req.session.userId, 'vault');
    res.json(files.map(vaultFileView));
  } catch (e) {
    console.error('/api/v1/vault GET error:', safeError(e));
    res.status(500).json({ error: 'Could not list documents' });
  }
});

// GET /api/v1/vault/folders → the member's folders + storage used. "My
// Documents" is implicit (files with no folder), so it is never listed here.
router.get('/v1/vault/folders', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const vaultDb = require('../db/vault');
    const [folders, used] = await Promise.all([vaultDb.listFolders(req.session.userId), vaultDb.usedBytes(req.session.userId)]);
    res.json({
      folders: folders.map((f) => ({ id: String(f.id), name: f.name, created_at: f.created_at })),
      usedBytes: used,
      quotaBytes: vaultDb.vaultQuotaBytes(),
    });
  } catch (e) {
    console.error('/api/v1/vault/folders GET error:', safeError(e));
    res.status(500).json({ error: 'Could not load your folders.' });
  }
});

// POST /api/v1/vault/folders { name } → new folder.
router.post('/v1/vault/folders', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const { name, error } = vaultNames.cleanFolderName(req.body && req.body.name);
  if (error) return res.status(400).json({ error });
  try {
    const f = await require('../db/vault').createFolder(req.session.userId, name);
    res.status(201).json({ id: String(f.id), name: f.name, created_at: f.created_at });
  } catch (e) {
    if (e && e.code === 'VAULT_FOLDER_TAKEN') return res.status(409).json({ error: e.message });
    console.error('/api/v1/vault/folders POST error:', safeError(e));
    res.status(500).json({ error: 'Could not create the folder.' });
  }
});

// PATCH /api/v1/vault/folders/:id { name } → rename (owner-scoped).
router.patch('/v1/vault/folders/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const id = vaultNames.parseFolderId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Folder not found.' });
  const { name, error } = vaultNames.cleanFolderName(req.body && req.body.name);
  if (error) return res.status(400).json({ error });
  try {
    const f = await require('../db/vault').renameFolder(id, req.session.userId, name);
    if (!f) return res.status(404).json({ error: 'Folder not found.' });
    res.json({ id: String(f.id), name: f.name, created_at: f.created_at });
  } catch (e) {
    if (e && e.code === 'VAULT_FOLDER_TAKEN') return res.status(409).json({ error: e.message });
    console.error('/api/v1/vault/folders PATCH error:', safeError(e));
    res.status(500).json({ error: 'Could not rename the folder.' });
  }
});

// DELETE /api/v1/vault/folders/:id → folder goes, its files move to My Documents.
router.delete('/v1/vault/folders/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const id = vaultNames.parseFolderId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Folder not found.' });
  try {
    const out = await require('../db/vault').deleteFolder(id, req.session.userId);
    if (!out) return res.status(404).json({ error: 'Folder not found.' });
    res.json({ ok: true, moved: out.moved });
  } catch (e) {
    console.error('/api/v1/vault/folders DELETE error:', safeError(e));
    res.status(500).json({ error: 'Could not delete the folder.' });
  }
});

// GET /api/v1/vault/hellomaal-docs → the read-only "From HelloMaal" set
// (lib/hellomaal-docs.js, the same copy as /terms, /privacy and /security).
router.get('/v1/vault/hellomaal-docs', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const { hellomaalDocs, changedSince } = require('../lib/hellomaal-docs');
    const user = await findUserById(req.session.userId).catch(() => null);
    const docs = hellomaalDocs(require('../lib/public-terms').termsLocals());
    res.json(docs.map((d) => ({ ...d, changedSinceJoin: changedSince(d, user && user.created_at) })));
  } catch (e) {
    console.error('/api/v1/vault/hellomaal-docs error:', safeError(e));
    res.status(500).json({ error: 'Could not load HelloMaal’s documents.' });
  }
});

// GET /api/v1/vault/hellomaal-docs/:key/pdf → PDF copy, built on request.
router.get('/v1/vault/hellomaal-docs/:key/pdf', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const doc = require('../lib/hellomaal-docs').findDoc(require('../lib/public-terms').termsLocals(), String(req.params.key));
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    const bytes = await require('../lib/hellomaal-docs-pdf').buildDocPdf(doc);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="HelloMaal-${doc.key}.pdf"`);
    res.send(Buffer.from(bytes));
  } catch (e) {
    console.error('/api/v1/vault/hellomaal-docs pdf error:', safeError(e));
    res.status(500).json({ error: 'Could not build that PDF.' });
  }
});

// POST /api/v1/vault (multipart, field "file", optional "folderId") → store
// bytes + extracted text. Auth is checked BEFORE multer so an unauthenticated
// request can't make the server buffer a 10MB upload.
router.post('/v1/vault',
  (req, res, next) => (req.session.userId ? next() : res.status(401).json({ error: 'Not authenticated' })),
  vaultUpload,
  async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file received.' });
    if (Object.keys(req.body).some((key) => key !== 'folderId')) {
      return res.status(400).json({ error: 'Expected one file and an optional folderId.' });
    }
    if (!vaultNames.isAllowedUpload(req.file.originalname)) return res.status(415).json({ error: 'This file type isn’t supported.' });
    const vaultDb = require('../db/vault');
    const { extractText } = require('../services/extract');
    let extractedText = '';
    try { extractedText = await extractText(req.file.buffer, req.file.mimetype, req.file.originalname); }
    catch (e) { console.error('vault extract on upload failed:', safeError(e)); }
    const safeMime = VAULT_ALLOWED_MIME.has(req.file.mimetype) ? req.file.mimetype : 'application/octet-stream';
    const folderId = vaultNames.parseFolderId(req.body && req.body.folderId);
    const id = await vaultDb.addFile(req.session.userId, {
      kind: 'vault',
      filename: String(req.file.originalname || 'document').slice(0, 255),
      mime: safeMime,
      size: req.file.size,
      content: req.file.buffer,
      extractedText,
      folderId: folderId || null,
    });
    res.json({ ok: true, id: String(id), filename: req.file.originalname, size_bytes: req.file.size, hasText: !!extractedText });
  } catch (err) {
    if (err && err.code === 'VAULT_QUOTA') return res.status(413).json({ error: err.message });
    console.error('/api/v1/vault POST error:', safeError(err));
    res.status(500).json({ error: 'Upload failed.' });
  }
});

// GET /api/v1/vault/:id → download (forced attachment to avoid inline XSS).
router.get('/v1/vault/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  if (!vaultNames.parseFolderId(req.params.id)) return res.status(404).json({ error: 'File not found.' });
  try {
    const vaultDb = require('../db/vault');
    const f = await vaultDb.getFile(req.params.id, req.session.userId);
    if (!f) return res.status(404).json({ error: 'File not found' });
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', vaultNames.dispositionFor('attachment', f.filename));
    // HEL-311: member documents never sit in a shared or browser cache.
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(f.content);
  } catch (err) {
    console.error('/api/v1/vault/:id GET error:', safeError(err));
    res.status(500).json({ error: 'Could not load the file.' });
  }
});

// PATCH /api/v1/vault/:id { filename?, folderId?, figuresApplied? } →
// rename, move (null = My Documents) or mark figures applied. Owner-scoped:
// another member's file (or folder) is a 404.
router.patch('/v1/vault/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  if (!vaultNames.parseFolderId(req.params.id)) return res.status(404).json({ error: 'File not found.' });
  const b = req.body || {};
  const allowed = new Set(['filename', 'folderId', 'figuresApplied']);
  if (Object.keys(b).some((k) => !allowed.has(k))) return res.status(400).json({ error: 'Unknown field.' });
  try {
    const vaultDb = require('../db/vault');
    const patch = {};
    if (b.filename !== undefined) {
      const current = await vaultDb.getTextById(req.params.id, req.session.userId);
      if (!current) return res.status(404).json({ error: 'File not found.' });
      const { name, error } = vaultNames.cleanFileName(b.filename, current.filename);
      if (error) return res.status(400).json({ error });
      patch.filename = name;
    }
    if (b.folderId !== undefined) {
      const folderId = vaultNames.parseFolderId(b.folderId);
      if (folderId === undefined) return res.status(404).json({ error: 'Folder not found.' });
      patch.folderId = folderId;
    }
    if (b.figuresApplied !== undefined) patch.figuresApplied = b.figuresApplied === true;
    if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nothing to change.' });
    const f = await vaultDb.updateFile(req.params.id, req.session.userId, patch);
    if (!f) return res.status(404).json({ error: 'File not found.' });
    res.json(vaultFileView(f));
  } catch (err) {
    console.error('/api/v1/vault/:id PATCH error:', safeError(err));
    res.status(500).json({ error: 'Could not save that change.' });
  }
});

// DELETE /api/v1/vault/:id → ownership-scoped delete.
router.delete('/v1/vault/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  if (!vaultNames.parseFolderId(req.params.id)) return res.status(404).json({ error: 'File not found.' });
  try {
    const vaultDb = require('../db/vault');
    await vaultDb.deleteFile(req.params.id, req.session.userId);
    res.json({ ok: true });
  } catch (err) {
    console.error('/api/v1/vault/:id DELETE error:', safeError(err));
    res.status(500).json({ error: 'Could not delete the file.' });
  }
});

// POST /api/v1/vault/:id/extract → propose profile figures from the doc text.
router.post('/v1/vault/:id/extract', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  if (!vaultNames.parseFolderId(req.params.id)) return res.status(404).json({ error: 'File not found.' });
  try {
    const vaultDb = require('../db/vault');
    const advisor = require('../services/advisor');
    const doc = await vaultDb.getTextById(req.params.id, req.session.userId);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    if (!doc.extracted_text) {
      return res.json({ ok: true, fields: [], reason: 'no-text' });
    }
    if (!advisor.hasAdvisor()) {
      return res.json({ ok: true, fields: [], reason: 'ai-unavailable' });
    }
    // Model call ahead: consume one monthly ai_files credit (402 when over/free).
    if (!(await gateMonthlyAiUsage(req, res, 'ai_files'))) return;
    const { fields, reason } = await advisor.extractFigures(doc.extracted_text);
    res.json({ ok: true, fields: fields || [], reason, filename: doc.filename });
  } catch (err) {
    console.error('/api/v1/vault/:id/extract error:', safeError(err));
    res.status(500).json({ error: 'Could not read that document.' });
  }
});

// ─── Session 2 – Breakdown & budget (HEL-84..HEL-90) ─────────────────────
// Custom categories + category groups (lib/spending-categories.js,
// db/spending-categories.js, migration 1756900000000) and the "Create a budget
// with Maal" suggestion. Budgets themselves stay in routes/spending-settings.js.
// Every query is scoped to req.session.userId in SQL. Registered before the
// generic /v1/:table handler.

const spendCats = require('../lib/spending-categories');
const spendCatsDb = () => require('../db/spending-categories');

function s2Id(v) {
  const s = String(v == null ? '' : v);
  return /^[1-9]\d{0,17}$/.test(s) ? s : null;
}
function s2Fail(res, where, e) {
  console.error(`[breakdown] ${where} failed:`, safeError(e));
  if (e && e.code === '23505') return res.status(409).json({ error: 'That name is already in use.' });
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
}

// GET /v1/spending-categories → { categories: [custom], groups: [{ id, name, kind, color, categories }] }
router.get('/v1/spending-categories', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const db = spendCatsDb();
    const [custom, g] = await Promise.all([db.listCustomCategories(req.session.userId), db.listGroups(req.session.userId)]);
    res.json({ categories: custom.map(spendCats.toCategory), groups: spendCats.toGroups(g.groups, g.members) });
  } catch (e) { s2Fail(res, 'list categories', e); }
});

router.post('/v1/spending-categories', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const db = spendCatsDb();
    const names = await db.customCategoryNames(req.session.userId);
    const v = spendCats.validateCategoryInput(req.body, names);
    if (v.error) return res.status(400).json({ error: v.error });
    const row = await db.createCustomCategory(req.session.userId, v.category);
    res.json({ category: spendCats.toCategory(row) });
  } catch (e) { s2Fail(res, 'create category', e); }
});

router.patch('/v1/spending-categories/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const id = s2Id(req.params.id);
  if (!id) return res.status(404).json({ error: 'Category not found' });
  try {
    const db = spendCatsDb();
    const cur = await db.getCustomCategory(id, req.session.userId);
    if (!cur) return res.status(404).json({ error: 'Category not found' });
    const names = await db.customCategoryNames(req.session.userId);
    const v = spendCats.validateCategoryInput(req.body, names, { partial: true, currentName: cur.name });
    if (v.error) return res.status(400).json({ error: v.error });
    const row = await db.updateCustomCategory(id, req.session.userId, v.category);
    if (!row) return res.status(404).json({ error: 'Category not found' });
    res.json({ category: spendCats.toCategory(row) });
  } catch (e) { s2Fail(res, 'update category', e); }
});

router.delete('/v1/spending-categories/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const id = s2Id(req.params.id);
  if (!id) return res.status(404).json({ error: 'Category not found' });
  try {
    const ok = await spendCatsDb().deleteCustomCategory(id, req.session.userId);
    if (!ok) return res.status(404).json({ error: 'Category not found' });
    res.json({ ok: true });
  } catch (e) { s2Fail(res, 'delete category', e); }
});

async function s2KnownCategories(db, userId) {
  const { GROUPS } = require('../lib/transaction-categories');
  return [...GROUPS, ...(await db.customCategoryNames(userId))];
}

router.post('/v1/spending-category-groups', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const db = spendCatsDb();
    const [known, g] = await Promise.all([s2KnownCategories(db, req.session.userId), db.listGroups(req.session.userId)]);
    const v = spendCats.validateGroupInput(req.body, known, g.groups.map((x) => x.name));
    if (v.error) return res.status(400).json({ error: v.error });
    const row = await db.createGroup(req.session.userId, v.group);
    res.json({ group: { id: String(row.id), name: row.name, kind: row.kind, color: row.color, categories: v.group.categories } });
  } catch (e) { s2Fail(res, 'create group', e); }
});

router.patch('/v1/spending-category-groups/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const id = s2Id(req.params.id);
  if (!id) return res.status(404).json({ error: 'Group not found' });
  try {
    const db = spendCatsDb();
    const [known, g] = await Promise.all([s2KnownCategories(db, req.session.userId), db.listGroups(req.session.userId)]);
    const cur = g.groups.find((x) => String(x.id) === id);
    if (!cur) return res.status(404).json({ error: 'Group not found' });
    const v = spendCats.validateGroupInput(req.body, known, g.groups.map((x) => x.name), { partial: true, currentName: cur.name });
    if (v.error) return res.status(400).json({ error: v.error });
    const row = await db.updateGroup(id, req.session.userId, v.group);
    if (!row) return res.status(404).json({ error: 'Group not found' });
    res.json({ group: { id: String(row.id), name: row.name, kind: row.kind, color: row.color } });
  } catch (e) { s2Fail(res, 'update group', e); }
});

router.delete('/v1/spending-category-groups/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const id = s2Id(req.params.id);
  if (!id) return res.status(404).json({ error: 'Group not found' });
  try {
    const ok = await spendCatsDb().deleteGroup(id, req.session.userId);
    if (!ok) return res.status(404).json({ error: 'Group not found' });
    res.json({ ok: true });
  } catch (e) { s2Fail(res, 'delete group', e); }
});

// Transactions with their effective category (same rules as GET /v1/transactions,
// minus learned suggestions) for server-side budget maths.
async function s2CategorisedTransactions(userId) {
  const txnDb = require('../db/transactions');
  const { autoCategorize } = require('../lib/transaction-categories');
  const { getEffectiveTransactions } = require('../db/transaction-detail');
  const rows = await txnDb.getTransactionsWithCategory(userId, 2000, { spendingOnly: true });
  const effective = await getEffectiveTransactions(userId, await txnDb.withRelationships(userId, rows));
  return effective.map((row) => {
    if (row.category_group) return row;
    const auto = autoCategorize(row.description, row.amount, row.relationship_type);
    return auto ? { ...row, category_group: auto.group, category: auto.category } : row;
  });
}

// GET /v1/budgets/suggestion — HEL-86 "Create a budget with Maal".
// The numbers come from shared/spending-breakdown.mjs suggestBudget() (pure,
// tested). The model (gateway 'cheap' role) only writes an explanation, which
// lib/budget-wording.js strips of any number it didn't receive. Works with no
// AI key and on the Free plan: the suggestion is returned without wording.
// Generating wording requires same-origin intent and uses one Ask Maal message.
// ?wording=0 skips the model (e.g. when the user only re-opens the builder).
// → { suggestion, wording: { summary, why[] } | null, wording_status }
router.get('/v1/budgets/suggestion', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  let suggestion;
  try {
    const [rows, stored] = await Promise.all([
      s2CategorisedTransactions(req.session.userId),
      require('../db/budgets').getSettings(req.session.userId),
    ]);
    const { normaliseSettings } = require('../lib/spending-settings');
    const { suggestBudget } = await import('../shared/spending-breakdown.mjs');
    suggestion = suggestBudget(rows, new Date(), normaliseSettings(stored).excluded_groups);
  } catch (e) { return s2Fail(res, 'budget suggestion', e); }

  let wording = null;
  let wordingStatus = 'skipped';
  // Only the dashboard request may spend a credit. Express also sends HEAD
  // through GET handlers, and Fetch Metadata 'none' allows direct navigation.
  if (suggestion.enoughData && req.query.wording !== '0'
      && req.method === 'GET' && req.get('Sec-Fetch-Site') !== 'none'
      && isOwnOriginRequest(req)) {
    const gateway = require('../services/gateway');
    if (!gateway.hasRole('cheap')) wordingStatus = 'unavailable';
    else {
      let allowed = true;
      try {
        const user = await findUserById(req.session.userId);
        const limit = planLimits.limitForAccess(await access.forUser(user), 'advisor_messages');
        if (limit <= 0) { allowed = false; wordingStatus = 'plan'; }
        else if ((await usageDb.incrementIfUnder(req.session.userId, 'advisor_messages', limit)) === null) {
          allowed = false; wordingStatus = 'limit';
        }
      } catch (e) {
        console.error('[usage] metering failed open for budget wording:', safeError(e));
      }
      if (allowed) {
        try {
          const bw = require('../lib/budget-wording');
          const { allowedFigures } = await import('../shared/spending-breakdown.mjs');
          const raw = await gateway.completeAs('cheap', bw.buildMessages(suggestion), { feature: 'budget_wording', maxTokens: 400, temperature: 0.3, timeoutMs: 12000 });
          wording = bw.parseWording(raw, allowedFigures(suggestion));
          wordingStatus = wording ? 'ok' : 'failed';
        } catch (e) {
          console.error('[breakdown] budget wording failed:', safeError(e));
          wordingStatus = 'failed';
        }
      }
    }
  }
  res.set('Cache-Control', 'no-store').json({ suggestion, wording, wording_status: wordingStatus });
});

// ─── Transactions depth: categories, rules, subscriptions (PR 6) ───────────
// All registered BEFORE /v1/:table so they aren't swallowed by the generic
// handler. Scoped to req.session.userId. Categories live in a separate table,
// so the protected `transactions` table is never altered.

// GET /v1/transaction-categories — the 18-group taxonomy for pickers.
// Session 2 – Breakdown & budget: the user's custom categories follow the 18
// built-in groups as extra top-level groups ({ group, categories: [], custom: true,
// id, kind, color, icon }) so every category picker offers them.
router.get('/v1/transaction-categories', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const custom = await spendCatsDb().listCustomCategories(req.session.userId);
    res.json({ groups: spendCats.mergeTaxonomy(custom) });
  } catch (e) {
    console.error('/api/v1/transaction-categories custom list failed:', safeError(e));
    res.json({ groups: spendCats.mergeTaxonomy([]) });
  }
});

// Refresh the data-quality results after a member's own transactions change.
// Never throws: the change itself is already saved.
async function checkTransactionQuality(userId) {
  try {
    const quality = require('../services/data-quality');
    await quality.runDataQualityChecks(userId, {
      trigger: 'transaction_import',
      coverage: { accounts: 'complete', transactions: 'complete' },
    });
  } catch (qualityError) {
    console.error('Post-transaction-import quality check failed:', safeError(qualityError));
    try {
      await require('../services/data-quality').recordDataQualityFailure(userId, {
        trigger: 'transaction_import',
        coverage: { accounts: 'complete', transactions: 'failed' },
        message: qualityError.message,
      });
    } catch (recordError) {
      console.error('Could not record transaction-import quality failure:', safeError(recordError));
    }
  }
}

// GET /v1/transactions — transactions with their category. Rows without a stored
// category get a best-effort auto-category for DISPLAY only (not persisted).
// Registered before the generic GET /v1/:table so it wins for this table.
router.post('/v1/transactions', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  let row, cashAccountId;
  try {
    const { normalizeImportedTransaction, normalizeManualCashAccountId } = require('../lib/transaction-import');
    const input = req.body?.data && typeof req.body.data === 'object' ? req.body.data : req.body;
    row = normalizeImportedTransaction(input);
    cashAccountId = normalizeManualCashAccountId(input?.cash_account_id);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  let client;
  try {
    client = await pool.connect();
    const { payloadHash } = require('../lib/data-quality');
    const hash = payloadHash(row);
    await client.query('BEGIN');
    const inserted = await client.query(
      `INSERT INTO transactions (user_id, description, amount, status, post_date)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [req.session.userId, row.description, row.amount, row.status, row.post_date]
    );
    // HEL-114. Save the optional manual account link in this transaction and
    // leave the provider-observed details used by reconciliation untouched.
    if (cashAccountId) {
      const { linkManualCashAccount } = require('../db/transactions');
      const linked = await linkManualCashAccount(client, req.session.userId, inserted.rows[0].id, cashAccountId);
      if (!linked) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Cash account not found.' });
      }
    }
    await client.query(
      `INSERT INTO raw_financial_records
         (user_id, source, entity_type, source_record_id, payload, payload_hash)
       VALUES ($1, 'manual_import', 'transaction', $2, $3::jsonb, $4)
       ON CONFLICT (user_id, source, entity_type, source_record_id, payload_hash)
       DO NOTHING`,
      [req.session.userId, `request:${hash}`, JSON.stringify(row), hash]
    );
    await client.query('COMMIT');

    // The transaction is saved; a rules failure must not report it as unsaved.
    try {
      await require('../db/transactions').applyRulesToNewTransactions(req.session.userId, [inserted.rows[0].id]);
    } catch (rulesError) {
      console.error('Categorisation rules on a new transaction failed:', safeError(rulesError));
    }
    await checkTransactionQuality(req.session.userId);
    return res.json(inserted.rows[0]);
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('/api/v1/transactions POST error:', safeError(error));
    return res.status(500).json({ error: 'Could not import transaction' });
  } finally {
    if (client) client.release();
  }
});

// Delete and edit the member's own entries: rows they typed in or imported from
// a CSV. Bank rows are never changed (OWN_ENTRY_SQL in db/transactions.js).
// POST /v1/transactions/bulk-delete { ids } → { deleted }
router.post('/v1/transactions/bulk-delete', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const { toId, MAX_BULK_IDS } = require('../lib/transaction-detail');
  const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(toId))] : [];
  if (!ids.length || ids.includes(null)) return res.status(400).json({ error: 'Choose at least one transaction.' });
  if (ids.length > MAX_BULK_IDS) return res.status(400).json({ error: `Delete at most ${MAX_BULK_IDS} transactions at once.` });
  try {
    const deleted = await require('../db/transactions').deleteOwnTransactions(req.session.userId, ids);
    if (!deleted) return res.status(404).json({ error: 'Only transactions you added yourself can be deleted.' });
    await checkTransactionQuality(req.session.userId);
    res.json({ deleted });
  } catch (e) {
    console.error('/api/v1/transactions/bulk-delete error:', safeError(e));
    res.status(500).json({ error: 'Could not delete those transactions.' });
  }
});

// PATCH /v1/transactions/:id { amount?: signed dollars, post_date?: YYYY-MM-DD }
router.patch('/v1/transactions/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const id = txnDetailId(req, res);
  if (!id) return;
  const v = require('../lib/transaction-import').validateManualEdit(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  try {
    const r = await require('../db/transactions').updateOwnTransaction(req.session.userId, id, v.patch);
    if (r.error === 'split') return res.status(409).json({ error: 'This transaction is split. Remove the split first, then change the amount.' });
    if (r.error) return res.status(404).json({ error: 'Only transactions you added yourself can be changed.' });
    await checkTransactionQuality(req.session.userId);
    res.json({ ok: true });
  } catch (e) {
    console.error('/api/v1/transactions/:id PATCH error:', safeError(e));
    res.status(500).json({ error: 'Could not save that change.' });
  }
});

// Most rows one ?from= request returns (the same cap as the reports endpoint).
const MAX_TXN_ROWS = 20000;

router.get('/v1/transactions', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  // ?account=<key>: one account's transactions (Accounts page, Recent
  // transactions), whether or not it counts in Spending. Without it, accounts
  // the member left out of Spending are dropped.
  const account = req.query.account;
  if (account !== undefined && !require('../lib/account-settings').isSpendingKey(account)) {
    return res.status(400).json({ error: 'Choose an account.' });
  }
  // ?from=YYYY-MM-DD: every transaction since that day, so monthly totals are
  // whole. Without it, the latest 500.
  const from = req.query.from;
  if (from !== undefined && !require('../lib/data-quality').parsePostingDate(from)) {
    return res.status(400).json({ error: 'Choose a valid start date.' });
  }
  try {
    const txnDb = require('../db/transactions');
    const { autoCategorize } = require('../lib/transaction-categories');
    const { computeLearnedSuggestions } = require('../services/transaction-rules');
    const scope = account ? { account } : { spendingOnly: true };
    const [rows, preferences, relationships] = await Promise.all([
      from ? txnDb.getTransactionsWithCategory(req.session.userId, MAX_TXN_ROWS, { ...scope, from })
        : txnDb.getTransactionsWithCategory(req.session.userId, 500, scope),
      txnDb.getLearnedCategoryPreferences(req.session.userId),
      txnDb.getRelationships(req.session.userId, { from: from || null }),
    ]);
    const learned = new Map(computeLearnedSuggestions(
      preferences, rows.filter((row) => !row.category_group)
    ).map((suggestion) => [String(suggestion.transaction_id), suggestion]));
    const out = rows.map((r) => {
      const relationship = relationships.get(String(r.id));
      const annotated = relationship ? { ...r, relationship_type: relationship.type, relationship_confidence: relationship.confidence } : r;
      if (annotated.category_group) return annotated;
      const suggestion = learned.get(String(r.id));
      if (suggestion) return {
        ...annotated,
        category_group: suggestion.category_group,
        category: suggestion.category,
        category_source: 'learned',
        category_confidence: suggestion.confidence,
      };
      const auto = autoCategorize(annotated.description, annotated.amount, annotated.relationship_type);
      return auto ? { ...annotated, category_group: auto.group, category: auto.category, category_source: 'auto' } : annotated;
    });
    // Session 2 – Transaction detail: additive hidden / reviewed / note /
    // merchant_name / tags / splits fields (side tables, user-scoped).
    const detailDb = require('../db/transaction-detail');
    const extras = await detailDb.getExtras(req.session.userId, out.map((r) => r.id));
    res.json(detailDb.attachExtras(out, extras));
  } catch (e) {
    console.error('/api/v1/transactions GET error:', safeError(e));
    res.status(500).json({ error: 'Could not load transactions' });
  }
});

// GET /v1/transactions/subscriptions — the subscriptions on the Recurring page,
// each with the ids of its payments (transaction_ids) so the Transactions list
// shows the same ones.
router.get('/v1/transactions/subscriptions', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const { normaliseMerchantIdentity } = require('../services/transaction-rules');
    const userId = req.session.userId;
    const [{ recurring }, payments] = await Promise.all([
      loadRecurring(userId), require('../db/transactions').getPaymentsOut(userId),
    ]);
    const idsByMerchant = new Map();
    const keyById = new Map();
    for (const p of payments) {
      const key = normaliseMerchantIdentity(p.description);
      keyById.set(String(p.id), key);
      if (!key) continue; // too generic to name a merchant ("EFTPOS 99")
      if (!idsByMerchant.has(key)) idsByMerchant.set(key, []);
      idsByMerchant.get(key).push({ id: String(p.id), account: p.account_reference });
    }
    // A merchant found in two accounts is two rows, each with its own payments.
    const paymentsOf = (r) => {
      const byAccount = r.account_reference !== undefined;
      const key = byAccount ? normaliseMerchantIdentity(r.description)
        : r.merchant_key || keyById.get(String(r.transaction_id)) || normaliseMerchantIdentity(r.merchant);
      return idsByMerchant.get(key)?.filter((p) => !byAccount || (p.account || null) === r.account_reference).map((p) => p.id);
    };
    res.json({ subscriptions: recurring.filter((r) => r.kind === 'subscription').map((r) => ({
      merchant: r.merchant, amount: r.averageAmount, cadence: r.cadence, occurrences: r.occurrences,
      lastDate: r.lastDate, nextEstimate: r.nextEstimate,
      transaction_ids: paymentsOf(r)
        || (keyById.has(String(r.transaction_id)) ? [String(r.transaction_id)] : []),
    })) });
  } catch (e) {
    console.error('/api/v1/transactions/subscriptions error:', safeError(e));
    res.status(500).json({ error: 'Could not detect subscriptions' });
  }
});

// ─── Session 2 – Recurring (HEL-104/105) ─────────────────────────────────
// GET /v1/transactions/recurring merges auto-detected recurring bills,
// subscriptions and income (services/transaction-rules.js) with the user's
// manual items and decisions (recurring_items, db/recurring-items.js). Shape
// stays backward compatible: { recurring: [...] } with the detector's fields;
// each row gains additive `id`, `source: 'manual'|'detected'` and, for
// detected rows, `confirmed`. Merge/projection maths: shared/recurring.mjs
// (tested in test/recurring-items.test.js). All SQL is scoped to the session
// user. Registered before the generic /v1/:table handler.
async function loadRecurring(userId) {
  const txnDb = require('../db/transactions');
  const { detectRecurringTransactions } = require('../services/transaction-rules');
  const recurringDb = require('../db/recurring-items');
  const manual = recurringDb.listRecurringItems(userId).then(
    (rows) => ({ rows, failed: false }),
    (e) => {
      // Manual items are additive: still return detected rows, but flag it.
      console.error('/api/v1/transactions/recurring manual items error:', safeError(e));
      return { rows: [], failed: true };
    }
  );
  // HEL-191 cancellations are additive in the same way.
  const cancels = recurringDb.listCancellations(userId).then(
    (rows) => ({ rows, failed: false }),
    (e) => {
      console.error('/api/v1/transactions/recurring cancellations error:', safeError(e));
      return { rows: [], failed: true };
    }
  );
  const rows = await txnDb.getTransactionsWithCategory(userId, 2000, { spendingOnly: true });
  const ordinaryRows = await txnDb.withRelationships(userId, rows);
  const { getEffectivePayments } = require('../db/transaction-detail');
  const found = detectRecurringTransactions(await getEffectivePayments(userId, ordinaryRows));
  const { keepSavedKeys, mergeRecurring, applyCancellations } = await import('../shared/recurring.mjs');
  const [{ rows: manualRows, failed: manualFailed }, { rows: cancelRows, failed: cancelFailed }] = await Promise.all([manual, cancels]);
  const detected = keepSavedKeys(found, [...manualRows.map((r) => r.source_key), ...cancelRows.map((r) => r.key)]);
  // Cancelled items leave `recurring` (so they stop counting in upcoming
  // bills) unless a charge came back after the cancel day.
  const { active: recurring, cancelled } = applyCancellations(mergeRecurring(detected, manualRows), cancelRows, detected);
  return { recurring, cancelled, incomplete: manualFailed || cancelFailed };
}

router.get('/v1/transactions/recurring', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const { recurring, cancelled, incomplete } = await loadRecurring(req.session.userId);
    res.json({ recurring, cancelled, ...(incomplete && { manual_error: true }) });
  } catch (error) {
    console.error('/api/v1/transactions/recurring error:', safeError(error));
    res.status(500).json({ error: 'Could not detect recurring transactions' });
  }
});

// GET /v1/transactions/bank-payments — scheduled payments and direct debits the
// member's own banks report. Shown beside the recurring items, never added to
// their totals: the detector already counts most of them from transactions.
router.get('/v1/transactions/bank-payments', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const { presentPlans } = require('../lib/bankfeed-payment-plans');
    const { toSydneyDate } = require('../lib/bankfeed-shared');
    const rows = await require('../db/bank-payment-plans').listPaymentPlans(req.session.userId);
    res.json(presentPlans(rows, toSydneyDate(new Date().toISOString())));
  } catch (error) {
    console.error('/api/v1/transactions/bank-payments error:', safeError(error));
    res.status(500).json({ error: 'Could not load payments from your bank' });
  }
});

// Serialise a recurring_items row for the client.
async function recurringItemOut(row) {
  const { manualToRecurring } = await import('../shared/recurring.mjs');
  return { ...manualToRecurring(row), row_id: String(row.id), transaction_id: row.transaction_id || null };
}

// POST /v1/recurring-items/decisions — dismiss or confirm a detected row.
// Body: { source_key, status: 'dismissed' | 'confirmed' }.
router.post('/v1/recurring-items/decisions', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const sourceKey = String(req.body?.source_key || '').trim().slice(0, 80);
  const status = req.body?.status;
  if (!sourceKey) return res.status(400).json({ error: 'Missing recurring item.' });
  if (status !== 'dismissed' && status !== 'confirmed') return res.status(400).json({ error: 'Unknown action.' });
  try {
    const row = await require('../db/recurring-items').setDetectedDecision(req.session.userId, sourceKey, status);
    res.json({ ok: true, source_key: row.source_key, status: row.status });
  } catch (e) {
    console.error('/api/v1/recurring-items/decisions POST error:', safeError(e));
    res.status(500).json({ error: 'Could not save that change.' });
  }
});

// DELETE /v1/recurring-items/decisions/:sourceKey — undo a dismiss/confirm/edit
// for a detected row (it shows as detected again).
router.delete('/v1/recurring-items/decisions/:sourceKey', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const ok = await require('../db/recurring-items').clearDetectedDecision(req.session.userId, String(req.params.sourceKey).slice(0, 80));
    res.json({ ok });
  } catch (e) {
    console.error('/api/v1/recurring-items/decisions DELETE error:', safeError(e));
    res.status(500).json({ error: 'Could not undo that change.' });
  }
});

// POST /v1/recurring-items/cancellations — "Mark as cancelled" (HEL-191).
// Body: { key, name, amount?, kind?, cadence?, cancelled_on? }. key is the
// item's merchant_key, or its id for a manual item with none.
router.post('/v1/recurring-items/cancellations', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const { validateCancelInput } = await import('../shared/recurring.mjs');
    const v = validateCancelInput(req.body);
    if (v.error) return res.status(400).json({ error: v.error });
    const row = await require('../db/recurring-items').setCancellation(req.session.userId, v.item);
    res.json({ ok: true, key: row.key, cancelled_on: row.cancelled_on });
  } catch (e) {
    console.error('/api/v1/recurring-items/cancellations POST error:', safeError(e));
    res.status(500).json({ error: 'Could not save that change.' });
  }
});

// DELETE /v1/recurring-items/cancellations/:key — undo a cancel.
router.delete('/v1/recurring-items/cancellations/:key', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const ok = await require('../db/recurring-items').clearCancellation(req.session.userId, String(req.params.key).slice(0, 80));
    res.json({ ok });
  } catch (e) {
    console.error('/api/v1/recurring-items/cancellations DELETE error:', safeError(e));
    res.status(500).json({ error: 'Could not undo that change.' });
  }
});

// GET /v1/recurring-items — the user's manual items (active rows only).
router.get('/v1/recurring-items', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const rows = await require('../db/recurring-items').listRecurringItems(req.session.userId);
    res.json({ items: await Promise.all(rows.filter((r) => r.status === 'active').map(recurringItemOut)) });
  } catch (e) {
    console.error('/api/v1/recurring-items GET error:', safeError(e));
    res.status(500).json({ error: 'Could not load your recurring items.' });
  }
});

// POST /v1/recurring-items — add a manual recurring item.
// Body: { name, amount, frequency, kind, next_date, category_group?, source_key?, transaction_id? }
router.post('/v1/recurring-items', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const { validateRecurringInput } = await import('../shared/recurring.mjs');
    const v = validateRecurringInput(req.body);
    if (v.error) return res.status(400).json({ error: v.error });
    const row = await require('../db/recurring-items').createRecurringItem(req.session.userId, v.item);
    if (!row) return res.status(404).json({ error: 'Transaction not found.' });
    res.status(201).json({ item: await recurringItemOut(row) });
  } catch (e) {
    console.error('/api/v1/recurring-items POST error:', safeError(e));
    res.status(500).json({ error: 'Could not save this recurring item.' });
  }
});

// PATCH /v1/recurring-items/:id — edit a manual item the user owns.
router.patch('/v1/recurring-items/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ error: 'Invalid recurring item.' });
  try {
    const { validateRecurringInput } = await import('../shared/recurring.mjs');
    const v = validateRecurringInput(req.body, { partial: true });
    if (v.error) return res.status(400).json({ error: v.error });
    const row = await require('../db/recurring-items').updateRecurringItem(req.session.userId, req.params.id, v.item);
    if (!row) return res.status(404).json({ error: 'Recurring item not found.' });
    res.json({ item: await recurringItemOut(row) });
  } catch (e) {
    console.error('/api/v1/recurring-items PATCH error:', safeError(e));
    res.status(500).json({ error: 'Could not update this recurring item.' });
  }
});

// DELETE /v1/recurring-items/:id — remove a manual item the user owns.
router.delete('/v1/recurring-items/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ error: 'Invalid recurring item.' });
  try {
    const ok = await require('../db/recurring-items').deleteRecurringItem(req.session.userId, req.params.id);
    if (!ok) return res.status(404).json({ error: 'Recurring item not found.' });
    res.json({ ok: true });
  } catch (e) {
    console.error('/api/v1/recurring-items DELETE error:', safeError(e));
    res.status(500).json({ error: 'Could not remove this recurring item.' });
  }
});
// ─── end Session 2 – Recurring ───────────────────────────────────────────

// PATCH /v1/transactions/:id/category — manually (re)categorise one transaction.
router.patch('/v1/transactions/:id/category', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const { isKnownGroup, isValidCategory } = require('../lib/transaction-categories');
    const txnDb = require('../db/transactions');
    const d = (req.body && req.body.data && typeof req.body.data === 'object') ? req.body.data : (req.body || {});
    if (!isKnownGroup(d.category_group)) {
      // Session 2 – Breakdown & budget: a custom category is a top-level group with no sub-category.
      const customNames = await spendCatsDb().customCategoryNames(req.session.userId);
      if (!spendCats.isAssignableCategory(d.category_group, d.category, customNames)) return res.status(400).json({ error: 'Unknown category group.' });
      d.category = null;
    } else if (!isValidCategory(d.category_group, d.category)) return res.status(400).json({ error: 'Unknown category.' });
    const ok = await txnDb.setTransactionCategory(req.session.userId, req.params.id, d.category_group, d.category, 'manual');
    if (!ok) return res.status(404).json({ error: 'Transaction not found.' });
    res.json({ ok: true });
  } catch (e) {
    console.error('/api/v1/transactions/:id/category error:', safeError(e));
    res.status(500).json({ error: 'Could not update category' });
  }
});

// ─── Session 2 – Transaction detail (HEL-96..103) ──────────────────────────
// Detail drawer + editing: reviewed / hidden / note / renamed merchant, tags,
// splits. Side tables only (migration 1757000000000) — `transactions` is never
// altered. Every handler is scoped to req.session.userId and the db layer
// proves ownership of the transaction before writing (IDOR guard). Category
// changes reuse PATCH /v1/transactions/:id/category above. Registered before
// the generic /v1/:table handler.
function txnDetailId(req, res) {
  const { toId } = require('../lib/transaction-detail');
  const id = toId(req.params.id);
  if (!id) { res.status(404).json({ error: 'Transaction not found.' }); return null; }
  return id;
}

// GET /v1/transactions/:id/detail — one transaction with account, meta, tags, splits.
router.get('/v1/transactions/:id/detail', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const id = txnDetailId(req, res); if (!id) return;
  try {
    const row = await require('../db/transaction-detail').getDetail(req.session.userId, id);
    if (!row) return res.status(404).json({ error: 'Transaction not found.' });
    if (!row.category_group) {
      const { autoCategorize } = require('../lib/transaction-categories');
      const day = require('../lib/invest-holdings').isoDate(row.post_date);
      const [{ relationship_type: relationship }] = await require('../db/transactions').withRelationships(req.session.userId, [row], { from: day, to: day });
      const auto = autoCategorize(row.description, row.amount, relationship);
      if (auto) Object.assign(row, { category_group: auto.group, category: auto.category, category_source: 'auto' });
    }
    res.json({ transaction: row });
  } catch (e) {
    console.error('/api/v1/transactions/:id/detail error:', safeError(e));
    res.status(500).json({ error: 'Could not load this transaction.' });
  }
});

// PATCH /v1/transactions/:id/meta — { hidden?, reviewed?, note?, merchant_name?, description? }
router.patch('/v1/transactions/:id/meta', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const id = txnDetailId(req, res); if (!id) return;
  const { validateMetaPatch } = require('../lib/transaction-detail');
  const v = validateMetaPatch(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  try {
    const db = require('../db/transaction-detail');
    if (!(await db.updateMeta(req.session.userId, id, v.patch))) return res.status(404).json({ error: 'Transaction not found.' });
    res.json({ ok: true });
  } catch (e) {
    console.error('/api/v1/transactions/:id/meta error:', safeError(e));
    res.status(500).json({ error: 'Could not save that change.' });
  }
});

// PUT /v1/transactions/:id/tags — { tag_ids: [] } replaces the transaction's tags.
router.put('/v1/transactions/:id/tags', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const id = txnDetailId(req, res); if (!id) return;
  const { validateTagIds } = require('../lib/transaction-detail');
  const v = validateTagIds(req.body && req.body.tag_ids);
  if (v.error) return res.status(400).json({ error: v.error });
  try {
    const db = require('../db/transaction-detail');
    if (!(await db.setTransactionTags(req.session.userId, id, v.ids))) return res.status(404).json({ error: 'Transaction not found.' });
    res.json({ ok: true });
  } catch (e) {
    console.error('/api/v1/transactions/:id/tags error:', safeError(e));
    res.status(500).json({ error: 'Could not save tags.' });
  }
});

// PUT /v1/transactions/:id/splits — { splits: [{ amount, category_group, category?, hidden? }] }
// Parts must sum exactly to the transaction (shared/transaction-splits.mjs),
// checked inside the DB transaction against the locked row.
router.put('/v1/transactions/:id/splits', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const id = txnDetailId(req, res); if (!id) return;
  const parts = req.body && req.body.splits;
  const { isKnownGroup, isValidCategory } = require('../lib/transaction-categories');
  // Session 2 – Breakdown & budget: the user's custom categories are valid parts too.
  let customNames = [];
  if (Array.isArray(parts) && parts.some((p) => p && p.category_group && !isKnownGroup(p.category_group))) {
    try { customNames = await spendCatsDb().customCategoryNames(req.session.userId); }
    catch (e) { console.error('[splits] custom categories unavailable:', safeError(e)); }
  }
  if (Array.isArray(parts) && parts.some((p) => p && p.category_group
    && (isKnownGroup(p.category_group) ? !isValidCategory(p.category_group, p.category || null)
      : !spendCats.isAssignableCategory(p.category_group, p.category || null, customNames)))) {
    return res.status(400).json({ error: 'Unknown category.' });
  }
  try {
    const { validateSplits } = await import('../shared/transaction-splits.mjs');
    const r = await require('../db/transaction-detail')
      .replaceSplits(req.session.userId, id, (amount) => validateSplits(amount, parts));
    if (r.notFound) return res.status(404).json({ error: 'Transaction not found.' });
    if (r.error) return res.status(400).json({ error: r.error, partErrors: r.partErrors });
    res.json({ splits: r.splits });
  } catch (e) {
    console.error('/api/v1/transactions/:id/splits error:', safeError(e));
    res.status(500).json({ error: 'Could not save the split.' });
  }
});

// DELETE /v1/transactions/:id/splits — remove a split (back to one transaction).
router.delete('/v1/transactions/:id/splits', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const id = txnDetailId(req, res); if (!id) return;
  try {
    if (!(await require('../db/transaction-detail').clearSplits(req.session.userId, id))) {
      return res.status(404).json({ error: 'Transaction not found.' });
    }
    res.json({ ok: true });
  } catch (e) {
    console.error('/api/v1/transactions/:id/splits DELETE error:', safeError(e));
    res.status(500).json({ error: 'Could not remove the split.' });
  }
});

// POST /v1/transactions/bulk-edit — { ids, changes } (lib/transaction-detail validateBulkEdit).
// Used by the "Editing transactions" drawer (one or many selected rows).
router.post('/v1/transactions/bulk-edit', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const { validateBulkEdit } = require('../lib/transaction-detail');
  let customNames = [];
  try { customNames = await spendCatsDb().customCategoryNames(req.session.userId); } // Session 2 – Breakdown & budget
  catch (e) { console.error('[bulk-edit] custom categories unavailable:', safeError(e)); }
  const v = validateBulkEdit(req.body, customNames);
  if (v.error) return res.status(400).json({ error: v.error });
  try {
    const r = await require('../db/transaction-detail').bulkEdit(req.session.userId, v.ids, v.changes);
    if (!r.updated) return res.status(404).json({ error: 'Transaction not found.' });
    res.json(r);
  } catch (e) {
    console.error('/api/v1/transactions/bulk-edit error:', safeError(e));
    res.status(500).json({ error: 'Could not update those transactions.' });
  }
});

// Tags: list and create, or edit and delete one of the user’s tags.
router.get('/v1/tags', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const { TAG_COLORS } = require('../lib/transaction-detail');
    res.json({ tags: await require('../db/transaction-detail').listTags(req.session.userId), colors: TAG_COLORS });
  } catch (e) {
    console.error('/api/v1/tags error:', safeError(e));
    res.status(500).json({ error: 'Could not load tags.' });
  }
});
router.post('/v1/tags', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const { validateTag } = require('../lib/transaction-detail');
  const v = validateTag(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  try {
    const r = await require('../db/transaction-detail').createTag(req.session.userId, v.tag);
    if (r.conflict) return res.status(409).json({ error: 'You already have a tag with that name.' });
    res.json({ tag: r.tag });
  } catch (e) {
    console.error('/api/v1/tags POST error:', safeError(e));
    res.status(500).json({ error: 'Could not create the tag.' });
  }
});
router.patch('/v1/tags/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const { toId, validateTagPatch } = require('../lib/transaction-detail');
  const id = toId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Tag not found.' });
  const result = validateTagPatch(req.body);
  if (result.error) return res.status(400).json({ error: result.error });
  try {
    const updated = await require('../db/transaction-detail').updateTag(req.session.userId, id, result.patch);
    if (!updated) return res.status(404).json({ error: 'Tag not found.' });
    if (updated.conflict) return res.status(409).json({ error: 'You already have a tag with that name.' });
    res.json({ tag: updated.tag });
  } catch (error) {
    console.error('/api/v1/tags PATCH error:', safeError(error));
    res.status(500).json({ error: 'Could not update the tag.' });
  }
});
router.delete('/v1/tags/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const { toId } = require('../lib/transaction-detail');
  const id = toId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Tag not found.' });
  try {
    if (!(await require('../db/transaction-detail').deleteTag(req.session.userId, id))) {
      return res.status(404).json({ error: 'Tag not found.' });
    }
    res.json({ ok: true });
  } catch (e) {
    console.error('/api/v1/tags DELETE error:', safeError(e));
    res.status(500).json({ error: 'Could not delete the tag.' });
  }
});
// ─── end Session 2 – Transaction detail ────────────────────────────────────

// Rules CRUD + apply.
router.get('/v1/transaction-rules', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const txnDb = require('../db/transactions');
    res.json({ rules: await txnDb.listRules(req.session.userId) });
  } catch (e) {
    console.error('/api/v1/transaction-rules GET error:', safeError(e));
    res.status(500).json({ error: 'Could not load rules' });
  }
});

router.post('/v1/transaction-rules', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const { normaliseRuleInput } = require('../services/transaction-rules');
    const txnDb = require('../db/transactions');
    const d = (req.body && req.body.data && typeof req.body.data === 'object') ? req.body.data : (req.body || {});
    const customGroups = await spendCatsDb().customCategoryNames(req.session.userId);
    const parsed = normaliseRuleInput(d, { requireCategory: true, customGroups });
    if (!parsed.ok) return res.status(400).json({ error: parsed.error });
    const id = await txnDb.createRule(req.session.userId, parsed.rule);
    res.json({ ok: true, id, rule: { id, ...parsed.rule } });
  } catch (e) {
    console.error('/api/v1/transaction-rules POST error:', safeError(e));
    res.status(500).json({ error: 'Could not create rule' });
  }
});

router.delete('/v1/transaction-rules/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const txnDb = require('../db/transactions');
    await txnDb.deleteRule(req.params.id, req.session.userId);
    res.json({ ok: true });
  } catch (e) {
    console.error('/api/v1/transaction-rules DELETE error:', safeError(e));
    res.status(500).json({ error: 'Could not delete rule' });
  }
});

// POST /v1/transaction-rules/apply — categorise all the user's transactions
// against their current rules (historical + incoming).
router.post('/v1/transaction-rules/apply', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const txnDb = require('../db/transactions');
    const { computeAssignments, withEffectiveCategory } = require('../services/transaction-rules');
    const [rules, rows] = await Promise.all([
      txnDb.listRules(req.session.userId),
      txnDb.getTransactionsWithCategory(req.session.userId, 2000)
        .then((found) => txnDb.withRelationships(req.session.userId, found)),
    ]);
    // Never let a rule overwrite a category the user set by hand. Rules see the
    // effective (stored or auto) category, same as the preview endpoint.
    const eligible = withEffectiveCategory(rows).filter((r) => r.category_source !== 'manual');
    const assignments = computeAssignments(rules, eligible);
    const applied = await txnDb.applyCategoryAssignments(req.session.userId, assignments);
    res.json({ ok: true, applied });
  } catch (e) {
    console.error('/api/v1/transaction-rules/apply error:', safeError(e));
    res.status(500).json({ error: 'Could not apply rules' });
  }
});

// POST /v1/transaction-rules/preview — read-only: which of THIS user's
// transactions an unsaved rule would update. Uses the same pure
// selectRuleMatches as the apply endpoints, so preview == apply. Capped and
// paginated ({ limit ≤ 200, offset }). Writes nothing.
router.post('/v1/transaction-rules/preview', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const txnDb = require('../db/transactions');
    const { normaliseRuleInput, previewRuleMatches } = require('../services/transaction-rules');
    const body = req.body || {};
    const d = (body.data && typeof body.data === 'object') ? body.data : body;
    const customGroups = await spendCatsDb().customCategoryNames(req.session.userId);
    const parsed = normaliseRuleInput(d, { requireCategory: false, customGroups });
    if (!parsed.ok) return res.status(400).json({ error: parsed.error });
    const rows = await txnDb.withRelationships(req.session.userId, await txnDb.getTransactionsWithCategory(req.session.userId, 2000));
    res.json(previewRuleMatches(parsed.rule, rows, { limit: body.limit, offset: body.offset }));
  } catch (e) {
    console.error('/api/v1/transaction-rules/preview error:', safeError(e));
    res.status(500).json({ error: 'Could not preview matches' });
  }
});

// POST /v1/transaction-rules/:id/apply — apply ONE saved rule to its current
// matches, minus any the user unticked in the review step (exclude_ids), or
// only the ones they ticked (include_ids).
router.post('/v1/transaction-rules/:id/apply', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const txnDb = require('../db/transactions');
    const { selectRuleMatches, filterSelection, computeAssignments } = require('../services/transaction-rules');
    if (!/^\d+$/.test(String(req.params.id))) return res.status(404).json({ error: 'Rule not found.' });
    const rule = await txnDb.getRule(req.session.userId, req.params.id);
    if (!rule) return res.status(404).json({ error: 'Rule not found.' });
    const rows = await txnDb.withRelationships(req.session.userId, await txnDb.getTransactionsWithCategory(req.session.userId, 2000));
    const matches = filterSelection(selectRuleMatches(rule, rows), req.body || {});
    const applied = await txnDb.applyCategoryAssignments(req.session.userId, computeAssignments([rule], matches));
    res.json({ ok: true, applied });
  } catch (e) {
    console.error('/api/v1/transaction-rules/:id/apply error:', safeError(e));
    res.status(500).json({ error: 'Could not apply rule' });
  }
});

// ─── Source-linked live goals (PR 7) ──────────────────────────────────────
// Goals track progress DERIVED from the user's live financials (net worth /
// cash / super / investments / debts) rather than a static number they type.
// Registered BEFORE /v1/:table and EXCLUDED from the generic handler so:
//   1. progress is computed server-side from live data (db/goals.listGoals), and
//   2. DELETE /v1/goals/:id works (the generic handler only deletes by ?filter=,
//      so the client's path-param delete previously hit the no-op catch-all).
// All scoped to req.session.userId.

// Goals page (Figma page 25): accounts with live balances + totals for the
// New goal flow ("One account" / "A total from your accounts").
router.get('/v1/goals/context', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const goalsDb = require('../db/goals');
    res.json(await goalsDb.getGoalContext(req.session.userId));
  } catch (e) {
    console.error('/api/v1/goals/context GET error:', safeError(e));
    res.status(500).json({ error: 'Could not load your accounts.' });
  }
});

// ?all=1 includes archived goals (Goals page); everyone else gets active ones.
router.get('/v1/goals', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const goalsDb = require('../db/goals');
    res.json(await goalsDb.listGoals(req.session.userId, { includeArchived: req.query.all === '1' }));
  } catch (e) {
    console.error('/api/v1/goals GET error:', safeError(e));
    res.json([]);
  }
});

const GOAL_POST_FIELDS = new Set([
  'id', 'name', 'category', 'description', 'source_type', 'target_kind',
  'target_pct', 'target_amount', 'current_amount', 'target_date',
  'source_ref', 'owner', 'monthly_amount', 'show_in_forecast', 'archived', 'reached',
]);

/** YYYY-MM-DD that exists in the calendar (31 February doesn't). */
function isRealDate(v) {
  const s = String(v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// Field checks shared by POST and PATCH. Returns an error message or null.
// An account source must be one of the member's own accounts.
async function goalInputError(userId, body) {
  const b = body || {};
  if (b.owner !== undefined && !['me', 'partner', 'shared'].includes(b.owner)) return 'Choose whose goal it is.';
  for (const k of ['target_amount', 'current_amount', 'monthly_amount']) {
    if (b[k] === undefined || b[k] === null || b[k] === '') continue;
    const n = Number(b[k]);
    if (!Number.isFinite(n) || n < 0 || n > 1e10) return 'Enter an amount of $0 or more.';
  }
  if (b.target_date && !isRealDate(b.target_date)) return 'Enter a valid date.';
  // A pay-off goal may leave the target out (the whole debt); a $0 target is never one.
  if (b.target_amount !== undefined && b.target_amount !== null && b.target_kind !== 'percent' && !(Number(b.target_amount) > 0)) return 'Enter a target amount.';
  if (b.source_type === 'account') {
    const goalsDb = require('../db/goals');
    if (!goalsDb.ACCOUNT_REF.test(String(b.source_ref || ''))) return 'Choose an account.';
    const accounts = await goalsDb.listGoalAccounts(userId);
    if (!accounts.some((a) => a.key === b.source_ref)) return 'Choose an account.';
  }
  if (b.source_type === 'category') {
    const ref = String(b.source_ref || '').trim();
    if (!ref || ref.length > 40) return 'Choose a category.';
  }
  return null;
}

router.post('/v1/goals', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const goalsDb = require('../db/goals');
    const body = req.body || {};
    const unknownFields = Object.keys(body).filter((field) => !GOAL_POST_FIELDS.has(field));
    if (unknownFields.length) {
      return res.status(400).json({
        error: 'Unknown fields on goals.',
        unknown_fields: unknownFields,
      });
    }
    const name = String(body.name || '').trim();
    if (!name) return res.status(400).json({ error: 'A goal needs a name.' });
    const invalid = await goalInputError(req.session.userId, body);
    if (invalid) return res.status(400).json({ error: invalid });
    // Upsert: the client's upsertGoal sends the id when editing.
    if (body.id) {
      const updated = await goalsDb.updateGoal(body.id, req.session.userId, body);
      if (!updated) return res.status(404).json({ error: 'Goal not found.' });
      return res.json(updated);
    }
    res.json(await goalsDb.createGoal(req.session.userId, body));
  } catch (e) {
    console.error('/api/v1/goals POST error:', safeError(e));
    res.status(500).json({ error: 'Could not save goal.' });
  }
});

router.patch('/v1/goals/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const goalsDb = require('../db/goals');
    const body = req.body || {};
    const unknownFields = Object.keys(body).filter((field) => !GOAL_POST_FIELDS.has(field) || field === 'id');
    if (unknownFields.length) return res.status(400).json({ error: 'Unknown fields on goals.', unknown_fields: unknownFields });
    const invalid = await goalInputError(req.session.userId, body);
    if (invalid) return res.status(400).json({ error: invalid });
    const updated = await goalsDb.updateGoal(req.params.id, req.session.userId, body);
    if (!updated) return res.status(404).json({ error: 'Goal not found.' });
    res.json(updated);
  } catch (e) {
    console.error('/api/v1/goals PATCH error:', safeError(e));
    res.status(500).json({ error: 'Could not update goal.' });
  }
});

router.delete('/v1/goals/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const goalsDb = require('../db/goals');
    await goalsDb.deleteGoal(req.params.id, req.session.userId);
    res.json({ ok: true });
  } catch (e) {
    console.error('/api/v1/goals DELETE error:', safeError(e));
    res.status(500).json({ error: 'Could not delete goal.' });
  }
});

// ─── Generic CRUD for user-scoped asset tables ────────────────────────────
//
// Tables the React SPA reads/writes. Every row is scoped to user_id.
// Filters from QueryBuilder arrive as ?filter=col=op.val
// Multiple filters sent as repeated ?filter= params.

const ASSET_TABLES = new Set([
  'cash_accounts', 'investments', 'properties', 'debts',
  'super_accounts', 'incomes', 'other_assets',
  'linked_accounts', 'transactions',
  // NOTE: 'goals' is deliberately EXCLUDED — it has dedicated routes above that
  // derive live progress and validate source_type/target_kind. The generic
  // handler would store a stale current_amount and skip that validation.
  // NOTE: 'account_reconciliation_adjustments' is deliberately EXCLUDED. Its
  // dedicated routes enforce append-only audit history; generic PATCH/DELETE
  // would violate that financial-integrity contract.
  // BUG-5 FIX: 'profiles' table does not exist; the correct table is 'user_profiles'
  // 'user_profiles' is intentionally not in the generic API (profile updates go through /dashboard/profile)
  // NOTE: 'maal_score_snapshots' is deliberately EXCLUDED. Daily score history is
  // written server-side by GET /api/v1/score and read back through the same
  // endpoint; exposing it to the generic handler would let a client fabricate or
  // delete their own score history. (The old 'score_snapshots' allowlist entry
  // was removed with the dead client-side snapshotScore write — no such table
  // ever existed.)
  // NOTE: 'transaction_rules' and 'transaction_categories' are deliberately
  // EXCLUDED from the generic handler. Their dedicated routes enforce taxonomy
  // validation (isKnownGroup) and per-row ownership (setTransactionCategory
  // checks the transaction belongs to the user). Adding them here would expose
  // an IDOR on transaction_categories (the generic POST doesn't verify a
  // supplied transaction_id is the caller's). Do not add them.
]);

// HEL-177: a filter that can't be parsed is an ERROR, never silently dropped.
// Dropping one left only `WHERE user_id = $1`, so a PATCH/DELETE hit every row
// the user owns. `not` is deliberately unsupported (no caller uses it).
// `firstIndex` is the first free $N placeholder (PATCH offsets it past its SET
// params). `hasIdFilter` lets writes insist on a row id.
const FILTER_RE = /^(\w+)=(eq|neq|gte|lte|is|in)\.(.+)$/;
const FILTER_OPS = { eq: '=', neq: '!=', gte: '>=', lte: '<=' };

function parseFilters(raw, firstIndex = 2) {
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const clauses = [];
  const vals = [];
  let hasIdFilter = false;
  for (const f of list) {
    // col=op.val  or  col=in.(v1,v2)
    const m = typeof f === 'string' && f.match(FILTER_RE);
    if (!m) return { error: 'Unsupported filter.' };
    const [, col, op, val] = m;
    if (op in FILTER_OPS) {
      clauses.push(`${col} ${FILTER_OPS[op]} $${firstIndex + vals.length}`);
      vals.push(val);
      if (col === 'id' && op === 'eq') hasIdFilter = true;
    } else if (op === 'is') {
      if (val !== 'null') return { error: 'Unsupported filter.' };
      clauses.push(`${col} IS NULL`);
    } else {
      const items = val.replace(/^\(/, '').replace(/\)$/, '').split(',').map(s => s.trim()).filter(Boolean);
      if (!items.length) return { error: 'Unsupported filter.' };
      const ph = items.map((_, i) => `$${firstIndex + vals.length + i}`).join(', ');
      clauses.push(`${col} IN (${ph})`);
      vals.push(...items);
      if (col === 'id') hasIdFilter = true;
    }
  }
  return { where: clauses.length ? ' AND ' + clauses.join(' AND ') : '', vals, hasIdFilter };
}

// ─── Session 2 – Reports (/app/spending/reports, HEL-106/HEL-107) ──────────
// Additive endpoints behind the Spending Reports page. Registered BEFORE the
// generic /v1/:table handler so 'report-views' is never treated as a table.
// Validation: lib/report-views.js (tested in test/spending-reports.test.js).
// Every db call passes req.session.userId; db/reports.js filters by user_id.
//
//   GET    /v1/reports/transactions?from=YYYY-MM-DD&to=YYYY-MM-DD
//            → { from, to, transactions, truncated }  (≤ 3-year range, paged
//              server-side; GET /v1/transactions is unchanged). ?scope=all
//              adds the accounts left out of Spending, marked account_excluded.
//   GET    /v1/report-views          → { views }
//   POST   /v1/report-views          { name, config } → { view }
//   PATCH  /v1/report-views/:id      { name?, config? } → { view }
//   DELETE /v1/report-views/:id      → { ok }

router.get('/v1/reports/transactions', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const rv = require('../lib/report-views');
  const v = rv.validateRange(req.query.from, req.query.to);
  if (v.error) return res.status(400).json({ error: v.error });
  try {
    const reportsDb = require('../db/reports');
    const txnDb = require('../db/transactions');
    const { autoCategorize } = require('../lib/transaction-categories');
    const { computeLearnedSuggestions } = require('../services/transaction-rules');
    const [{ rows, truncated }, firstDay, preferences, relationships] = await Promise.all([
      reportsDb.getTransactionsInRange(req.session.userId, v.from, v.to, { includeExcluded: req.query.scope === 'all' }),
      reportsDb.getFirstTransactionDay(req.session.userId),
      txnDb.getLearnedCategoryPreferences(req.session.userId),
      txnDb.getRelationships(req.session.userId, { from: v.from, to: v.to }),
    ]);
    // Same annotation as GET /v1/transactions: own-account transfer legs,
    // then learned, then keyword categories for rows without a stored one.
    const learned = new Map(computeLearnedSuggestions(
      preferences, rows.filter((row) => !row.category_group)
    ).map((s) => [String(s.transaction_id), s]));
    const transactions = rows.map((r) => {
      const rel = relationships.get(String(r.id));
      const a = rel ? { ...r, relationship_type: rel.type, relationship_confidence: rel.confidence } : r;
      if (a.category_group) return a;
      const s = learned.get(String(r.id));
      if (s) return { ...a, category_group: s.category_group, category: s.category, category_source: 'learned', category_confidence: s.confidence };
      const auto = autoCategorize(a.description, a.amount, a.relationship_type);
      return auto ? { ...a, category_group: auto.group, category: auto.category, category_source: 'auto' } : a;
    });
    // Same additive hidden / reviewed_at / note / merchant_name / tags /
    // splits fields as GET /v1/transactions (Session 2 – Transaction detail),
    // so the client can run shared/transaction-splits.mjs effectiveTransactions().
    const detailDb = require('../db/transaction-detail');
    const extras = await detailDb.getExtras(req.session.userId, transactions.map((r) => r.id));
    res.json({ from: v.from, to: v.to, transactions: detailDb.attachExtras(transactions, extras), truncated, first_day: firstDay });
  } catch (e) {
    console.error('/api/v1/reports/transactions error:', safeError(e));
    res.status(500).json({ error: 'Could not load transactions for this report' });
  }
});

router.get('/v1/report-views', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const rv = require('../lib/report-views');
    const views = await require('../db/reports').listViews(req.session.userId);
    res.json({ views: views.map(rv.toView) });
  } catch (e) {
    console.error('/api/v1/report-views GET error:', safeError(e));
    res.status(500).json({ error: 'Could not load saved reports' });
  }
});

router.post('/v1/report-views', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const rv = require('../lib/report-views');
  const v = rv.validateViewInput(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  try {
    const reportsDb = require('../db/reports');
    if (await reportsDb.countViews(req.session.userId) >= rv.MAX_VIEWS) {
      return res.status(400).json({ error: `You can save up to ${rv.MAX_VIEWS} reports. Delete one to save another.` });
    }
    const row = await reportsDb.createView(req.session.userId, v.view);
    res.status(201).json({ view: rv.toView(row) });
  } catch (e) {
    console.error('/api/v1/report-views POST error:', safeError(e));
    res.status(500).json({ error: 'Could not save this report' });
  }
});

router.patch('/v1/report-views/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  if (!/^\d{1,18}$/.test(req.params.id)) return res.status(404).json({ error: 'Saved report not found' });
  const rv = require('../lib/report-views');
  const v = rv.validateViewPatch(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  try {
    const row = await require('../db/reports').updateView(req.params.id, req.session.userId, v.patch);
    if (!row) return res.status(404).json({ error: 'Saved report not found' });
    res.json({ view: rv.toView(row) });
  } catch (e) {
    console.error('/api/v1/report-views PATCH error:', safeError(e));
    res.status(500).json({ error: 'Could not update this report' });
  }
});

router.delete('/v1/report-views/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  if (!/^\d{1,18}$/.test(req.params.id)) return res.status(404).json({ error: 'Saved report not found' });
  try {
    const ok = await require('../db/reports').deleteView(req.params.id, req.session.userId);
    if (!ok) return res.status(404).json({ error: 'Saved report not found' });
    res.json({ ok: true });
  } catch (e) {
    console.error('/api/v1/report-views DELETE error:', safeError(e));
    res.status(500).json({ error: 'Could not delete this report' });
  }
});
// ─── end Session 2 – Reports ───────────────────────────────────────────────

// ─── HEL-42: account "⋯" menu — Rename / Show in net worth ──────────────────
// PATCH /api/v1/account-preferences/:table/:id  { display_name?, include_in_net_worth? }
// Refresh / Disconnect wait for the bank-feed provider migration (Mahmoud, 29 Nov 2026).
router.patch('/v1/account-preferences/:table/:id', async (req, res) => {
  if (!req.session?.userId) return res.status(401).json({ error: 'Not authenticated' });
  const { validatePreferenceInput } = require('../lib/account-preferences');
  const body = (req.body && req.body.data && typeof req.body.data === 'object') ? req.body.data : req.body;
  const check = validatePreferenceInput(req.params.table, req.params.id, body);
  if (!check.ok) return res.status(check.status).json({ error: check.error });
  try {
    const row = await require('../db/account-preferences').setAccountPreference(
      req.session.userId, req.params.table, req.params.id, check
    );
    if (!row) return res.status(404).json({ error: 'Account not found' });
    res.json(row);
  } catch (e) {
    if (e && e.code === 'ACCOUNT_CLOSED') {
      return res.status(409).json({ error: 'This account is closed. Reopen it to count it in your net worth.' });
    }
    console.error('/api/v1/account-preferences PATCH error:', safeError(e));
    res.status(500).json({ error: 'Could not update this account.' });
  }
});
// ─── end HEL-42 ───────────────────────────────────────────────────────────

// ─── HEL-193: Mark as closed and keep history ─────────────────────────────
// GET  /api/v1/account-closures                  → { closed: [{ account_key, table, id, closed_on }] }
// POST /api/v1/account-closures/:table/:id/close  → { closure }  (closed as of today)
// POST /api/v1/account-closures/:table/:id/reopen → { reopened: true, include_in_net_worth }
// Closing keeps the row, its past balances, snapshots and transactions; the
// account counts as zero in net worth after the close date.
router.get('/v1/account-closures', async (req, res) => {
  if (!req.session?.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const { closureView } = require('../lib/account-closures');
    const rows = await require('../db/account-closures').listClosures(req.session.userId);
    res.json({ closed: rows.map(closureView) });
  } catch (e) {
    console.error('/api/v1/account-closures GET error:', safeError(e));
    res.status(500).json({ error: 'Could not load your closed accounts.' });
  }
});

router.post('/v1/account-closures/:table/:id/close', async (req, res) => {
  if (!req.session?.userId) return res.status(401).json({ error: 'Not authenticated' });
  const { validateCloseTarget, closureView } = require('../lib/account-closures');
  const check = validateCloseTarget(req.params.table, req.params.id);
  if (!check.ok) return res.status(check.status).json({ error: check.error });
  try {
    const result = await require('../db/account-closures').closeAccount(req.session.userId, req.params.table, req.params.id);
    if (result.status === 'not_found') return res.status(404).json({ error: 'Account not found' });
    if (result.status === 'already_closed') {
      return res.status(409).json({ error: 'This account is already closed.', closure: closureView(result.closure) });
    }
    res.json({ closure: closureView(result.closure) });
  } catch (e) {
    console.error('/api/v1/account-closures close error:', safeError(e));
    res.status(500).json({ error: 'Could not close this account.' });
  }
});

router.post('/v1/account-closures/:table/:id/reopen', async (req, res) => {
  if (!req.session?.userId) return res.status(401).json({ error: 'Not authenticated' });
  const check = require('../lib/account-closures').validateCloseTarget(req.params.table, req.params.id);
  if (!check.ok) return res.status(check.status).json({ error: check.error });
  try {
    const result = await require('../db/account-closures').reopenAccount(req.session.userId, req.params.table, req.params.id);
    if (result.status === 'not_found') return res.status(404).json({ error: 'Account not found' });
    if (result.status === 'not_closed') return res.status(409).json({ error: 'This account is not closed.' });
    res.json({ reopened: true, include_in_net_worth: result.include });
  } catch (e) {
    console.error('/api/v1/account-closures reopen error:', safeError(e));
    res.status(500).json({ error: 'Could not reopen this account.' });
  }
});
// ─── end HEL-193 ──────────────────────────────────────────────────────────

// ─── Accounts page: Include in spending (Figma page 22) ──────────────────────
// GET  /api/v1/account-spending → { excluded: [account_key] }
// PUT  /api/v1/account-spending { account_key, include } → { excluded }
router.get('/v1/account-spending', async (req, res) => {
  if (!req.session?.userId) return res.status(401).json({ error: 'Not authenticated' });
  try {
    res.json({ excluded: await require('../db/account-settings').listSpendingExclusions(req.session.userId) });
  } catch (e) {
    console.error('/api/v1/account-spending GET error:', safeError(e));
    res.status(500).json({ error: 'Could not load your spending accounts.' });
  }
});

router.put('/v1/account-spending', async (req, res) => {
  if (!req.session?.userId) return res.status(401).json({ error: 'Not authenticated' });
  const check = require('../lib/account-settings').validateSpendingInput(req.body);
  if (!check.ok) return res.status(400).json({ error: check.error });
  try {
    const excluded = await require('../db/account-settings').setSpendingInclusion(req.session.userId, check.key, check.include);
    res.json({ excluded });
  } catch (e) {
    console.error('/api/v1/account-spending PUT error:', safeError(e));
    res.status(500).json({ error: 'Could not update this account.' });
  }
});
// ─── end Accounts page ─────────────────────────────────────────────────────

// ─── Manual account net-worth fields ────────────────────────────────────────
const MANUAL_NET_WORTH_TABLES = new Set([
  'cash_accounts', 'investments', 'properties', 'debts', 'super_accounts', 'other_assets',
]);

const READ_ONLY_TABLES = new Set(['linked_accounts', 'transactions']);

// Tables whose rows can be mirrored from a bank-feed provider (see PROVIDER_SOURCES).
// Users may not forge provenance via `source` / `account_reference`, and may only
// toggle include_in_net_worth on provider-mirrored rows; other edits and deletes
// apply to user-owned rows only. Provider syncs own those fields.
const PROVIDER_MIRRORED_TABLES = new Set(['cash_accounts', 'investments', 'debts', 'super_accounts', 'properties']);
const PROVIDER_SOURCES_SQL = `COALESCE(source, 'manual') NOT IN (${[...require('../lib/data-quality').PROVIDER_SOURCES].map((s) => `'${s}'`).join(', ')})`;
const PROVIDER_ROW_EDITABLE = new Set(['include_in_net_worth']);
// HEL-346: the server sets these. Values a client sends for them are ignored.
const SERVER_SET_COLUMNS = new Set(['id', 'user_id', 'created_at', 'updated_at']);

router.all('/v1/:table', async (req, res) => {
  if (!req.session?.userId) return res.status(401).json({ error: 'Not authenticated' });
  const { table } = req.params;
  if (!ASSET_TABLES.has(table)) return res.status(404).json({ error: 'Not found' });

  const uid = req.session.userId;
  const ucol = 'user_id';
  const mirrored = PROVIDER_MIRRORED_TABLES.has(table);
  const writableColumns = (body) => Object.keys(body).filter((key) => /^\w+$/.test(key) && !SERVER_SET_COLUMNS.has(key.toLowerCase())
    && !(mirrored && ['source', 'account_reference'].includes(key.toLowerCase())));
  // HEL-177: CDR-sourced tables are read-only here (CLAUDE.md: never alter
  // transactions / linked_accounts). Their writes go through dedicated routes.
  if (READ_ONLY_TABLES.has(table) && req.method !== 'GET') {
    return res.status(403).json({ error: 'This table is read-only.' });
  }
  const raw = req.query.filter;
  const parsed = parseFilters(raw);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const { where, vals } = parsed;
  if ((req.method === 'PATCH' || req.method === 'DELETE') && !parsed.hasIdFilter) {
    return res.status(400).json({ error: 'An id filter is required.' });
  }
  const isSingle = req.query.single === '1';

  if (MANUAL_NET_WORTH_TABLES.has(table) && (req.method === 'POST' || req.method === 'PATCH')) {
    const { start_date: start, include_in_net_worth: included } = req.body || {};
    if (start != null && !require('../lib/data-quality').parsePostingDate(start)) {
      return res.status(400).json({ error: 'Start date must be a valid YYYY-MM-DD date.' });
    }
    if (included != null && typeof included !== 'boolean') {
      return res.status(400).json({ error: 'Show in net worth must be true or false.' });
    }
    const settings = require('../lib/account-settings');
    const owner = settings.validateOwner((req.body || {}).owner);
    if (!owner.ok) return res.status(400).json({ error: owner.error });
    const detail = settings.validateAccountDetail((req.body || {}).account_detail);
    if (!detail.ok) return res.status(400).json({ error: detail.error });
  }

  try {
    if (req.method === 'GET') {
      let q = `SELECT * FROM ${table} WHERE ${ucol} = $1${where} ORDER BY id ASC`;
      if (req.query.limit) q += ` LIMIT ${parseInt(req.query.limit, 10) || 100}`;
      const { rows } = await pool.query(q, [uid, ...vals]);
      return res.json(isSingle ? (rows[0] || null) : rows);
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const keys = [...writableColumns(body), ucol];
      const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ');
      const { rows } = await pool.query(
        `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${placeholders}) RETURNING *`,
        keys.map(k => k === ucol ? uid : body[k])
      );
      return res.json(rows[0] || { ok: true });
    }

    if (req.method === 'PATCH') {
      const body = req.body || {};
      const keys = writableColumns(body);
      if (!keys.length) return res.json({ ok: true });
      const setClause = keys.map((k, i) => `${k} = $${i + 2}`).join(', ');
      // BUG-3 FIX: SET uses $2..$N+1 (N body keys, $1=uid), so filters start at
      // $N+2. Same parser as above (already validated), just offset.
      const { where: whereExtra, vals: filterVals } = parseFilters(raw, keys.length + 2);
      const onlyProviderSafe = keys.every((k) => PROVIDER_ROW_EDITABLE.has(k.toLowerCase()));
      const userOwned = mirrored && !onlyProviderSafe ? ` AND ${PROVIDER_SOURCES_SQL}` : '';
      const { rows } = await pool.query(
        `UPDATE ${table} SET ${setClause}, updated_at = NOW() WHERE ${ucol} = $1${whereExtra}${userOwned} RETURNING *`,
        [uid, ...keys.map(k => body[k]), ...filterVals]
      );
      return res.json(isSingle ? (rows[0] || null) : rows);
    }

    if (req.method === 'DELETE') {
      await pool.query(
        `DELETE FROM ${table} WHERE ${ucol} = $1${where}${mirrored ? ` AND ${PROVIDER_SOURCES_SQL}` : ''}`,
        [uid, ...vals]
      );
      return res.json({ ok: true });
    }

    res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    console.error(`api /v1/${table} ${req.method} error:`, safeError(e));
    if (req.method === 'POST') {
      const badField = unknownColumnMessage(e, table);
      if (badField) return res.status(400).json({ error: badField });
    }
    const badValue = badValueMessage(e);
    if (badValue) return res.status(400).json({ error: badValue });
    res.status(500).json({ error: 'An internal error occurred' });
  }
});

// Keep unknown API paths on the same authentication and JSON error contract.
router.all(['/v1', '/v1/{*splat}'], (req, res) => {
  if (!req.session?.userId) return res.status(401).json({ error: 'Not authenticated' });
  return res.status(404).json({ error: 'Not found' });
});

module.exports = router;
