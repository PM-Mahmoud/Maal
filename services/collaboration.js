'use strict';

const { safeError } = require('../lib/safe-log');
const crypto = require('crypto');
const collaborationDb = require('../db/collaboration');
const householdShares = require('../db/household-shares');
const access = require('./access');
const { familyAccess } = require('../lib/membership');
const { sendFamilyInvite } = require('./family-invites');
const { findUserById } = require('../db/users');
const { ACCOUNT_TABLES, isShareable, normalizeShare, householdWealth } = require('../lib/household-shares');
const { listAccountRows, getAssetSummary, wealthTotalsFromSummary } = require('../db/assets');
const { loadTaxReadyExport } = require('../db/financial-export');
const { serializeFinancialExport } = require('../lib/financial-export');
const {
  READ_SCOPES,
  OWNERSHIP_SUBJECT_TYPES,
  normalizeHouseholdName,
  normalizeOwnership,
  normalizeOwnershipAllocations,
  normalizeHouseholdInvite,
  normalizeGrant,
  isDeletionConfirmed,
} = require('../lib/collaboration');

function currentUserId(req, res) {
  if (!req.session.userId) {
    res.status(401).json({ error: 'Not authenticated' });
    return null;
  }
  return req.session.userId;
}

function positiveId(value, label = 'id') {
  const text = String(value || '');
  if (!/^\d+$/.test(text) || Number(text) < 1) throw new Error(`Invalid ${label}.`);
  return text;
}

function bodyData(req) {
  return req.body && req.body.data && typeof req.body.data === 'object' ? req.body.data : (req.body || {});
}

function sendError(res, error, fallback = 'Could not update collaboration settings.') {
  const status = error.statusCode || (/^(Household name|Ownership|Household ownership|At least one household|Each ownership|A household member|A valid (grantee|invitee)|Grant role|Grant scopes|Grant expiry|Tax year|Document type|Invalid)/.test(error.message) ? 400 : 500);
  if (status >= 500) console.error('[collaboration]', safeError(error));
  res.status(status).json({ error: status < 500 ? error.message : fallback });
}

async function listHouseholdsHandler(req, res) {
  const userId = currentUserId(req, res); if (!userId) return;
  try { res.json(await collaborationDb.listHouseholds(userId)); } catch (error) { sendError(res, error, 'Could not load households.'); }
}

async function createHouseholdHandler(req, res) {
  const userId = currentUserId(req, res); if (!userId) return;
  try {
    const data = bodyData(req);
    res.status(201).json(await collaborationDb.createHousehold(userId, normalizeHouseholdName(data.name)));
  } catch (error) { sendError(res, error); }
}

async function getHouseholdHandler(req, res) {
  const userId = currentUserId(req, res); if (!userId) return;
  try {
    const household = await collaborationDb.getHousehold(positiveId(req.params.householdId, 'household id'), userId);
    if (!household) return res.status(404).json({ error: 'Household not found.' });
    // Whether the first person's membership covers the others: a free trial doesn't.
    const owner = household.role === 'owner' && await findUserById(userId);
    const covers = owner ? !!familyAccess([owner], process.env.PAYWALL_EXEMPT_EMAILS)
      : !!(await access.forUser(await findUserById(userId))).coveredByFamily;
    res.json({ ...household, covers });
  } catch (error) { sendError(res, error, 'Could not load household.'); }
}

// Invites by email; the invitee becomes a member only by accepting.
async function addMemberHandler(req, res) {
  const actorId = currentUserId(req, res); if (!actorId) return;
  try {
    const invite = normalizeHouseholdInvite(bodyData(req));
    // The person who invites is the one who pays, so their access has to be live.
    const actor = await findUserById(actorId);
    const own = await access.forUser(actor);
    if (own.coveredByFamily) return res.status(409).json({ error: 'You already share with the person who pays for your membership.' });
    if (own.paywalled) {
      return res.status(402).json({ error: 'Join HelloMaal in Settings › Membership to invite someone.', code: 'membership_needed' });
    }
    const row = await collaborationDb.inviteMember(
      positiveId(req.params.householdId, 'household id'), actorId, invite.email,
      // Percentages are set on the website only.
      req.appSignIn ? undefined : invite.ownership
    );
    if (!row) return res.status(403).json({ error: 'Only the household owner can invite members.' });
    // To the address as typed: the stored one is the form sign-up uses.
    const emailed = await sendFamilyInvite({ from: actor, to: invite.email });
    res.status(201).json({ ...row, emailed });
  } catch (error) { sendError(res, error); }
}

async function revokeHouseholdInviteHandler(req, res) {
  const actorId = currentUserId(req, res); if (!actorId) return;
  try {
    const row = await collaborationDb.revokeHouseholdInvite(
      positiveId(req.params.householdId, 'household id'), actorId,
      positiveId(req.params.inviteId, 'invite id')
    );
    if (!row) return res.status(404).json({ error: 'Pending invite not found.' });
    res.json(row);
  } catch (error) { sendError(res, error, 'Could not withdraw the invite.'); }
}

async function listHouseholdInvitesHandler(req, res) {
  const userId = currentUserId(req, res); if (!userId) return;
  try { res.json(await collaborationDb.listHouseholdInvites(userId)); }
  catch (error) { sendError(res, error, 'Could not load household invites.'); }
}

async function acceptHouseholdInviteHandler(req, res) {
  const userId = currentUserId(req, res); if (!userId) return;
  try {
    const row = await collaborationDb.acceptHouseholdInvite(positiveId(req.params.inviteId, 'invite id'), userId);
    if (!row) return res.status(404).json({ error: 'Pending invite not found.' });
    res.json(row);
  } catch (error) { sendError(res, error, 'Could not accept the invite.'); }
}

async function declineHouseholdInviteHandler(req, res) {
  const userId = currentUserId(req, res); if (!userId) return;
  try {
    const row = await collaborationDb.declineHouseholdInvite(positiveId(req.params.inviteId, 'invite id'), userId);
    if (!row) return res.status(404).json({ error: 'Pending invite not found.' });
    res.json(row);
  } catch (error) { sendError(res, error, 'Could not decline the invite.'); }
}

async function leaveHouseholdHandler(req, res) {
  const userId = currentUserId(req, res); if (!userId) return;
  try {
    const row = await collaborationDb.leaveHousehold(positiveId(req.params.householdId, 'household id'), userId);
    if (!row) return res.status(404).json({ error: 'Household membership not found.' });
    res.json({ ok: true });
  } catch (error) { sendError(res, error, 'Could not leave the household.'); }
}

async function updateMemberHandler(req, res) {
  const actorId = currentUserId(req, res); if (!actorId) return;
  try {
    const data = bodyData(req);
    const row = await collaborationDb.updateMemberOwnership(
      positiveId(req.params.householdId, 'household id'), actorId,
      positiveId(req.params.userId, 'member user id'), normalizeOwnership(data.ownership)
    );
    if (!row) return res.status(403).json({ error: 'Only the household owner can update member ownership.' });
    res.json(row);
  } catch (error) { sendError(res, error); }
}

async function removeMemberHandler(req, res) {
  const actorId = currentUserId(req, res); if (!actorId) return;
  try {
    const row = await collaborationDb.removeMember(
      positiveId(req.params.householdId, 'household id'), actorId,
      positiveId(req.params.userId, 'member user id')
    );
    if (!row) return res.status(403).json({ error: 'Only the household owner can remove a member.' });
    res.json({ ok: true });
  } catch (error) { sendError(res, error); }
}

async function replaceOwnershipHandler(req, res) {
  const actorId = currentUserId(req, res); if (!actorId) return;
  try {
    const data = bodyData(req);
    const subjectType = String(data.subjectType || data.subject_type || '').trim().toLowerCase();
    if (!OWNERSHIP_SUBJECT_TYPES.includes(subjectType)) throw new Error('Invalid ownership subject type.');
    const subjectKey = String(data.subjectKey || data.subject_key || '').trim().slice(0, 240);
    if (!subjectKey) throw new Error('Invalid ownership subject key.');
    const rows = await collaborationDb.replaceHouseholdOwnership(
      positiveId(req.params.householdId, 'household id'), actorId,
      positiveId(data.subjectOwnerUserId || data.subject_owner_user_id, 'subject owner user id'),
      subjectType, subjectKey, normalizeOwnershipAllocations(data.allocations)
    );
    if (!rows) return res.status(403).json({ error: 'Only an active member can allocate their own assets to this household.' });
    res.json({ ownershipInterests: rows });
  } catch (error) { sendError(res, error); }
}

/** The accounts people in the household share, and their total. */
async function householdWealthHandler(req, res) {
  const userId = currentUserId(req, res); if (!userId) return;
  try {
    const shares = await householdShares.listShared(positiveId(req.params.householdId, 'household id'), userId);
    if (!shares) return res.status(404).json({ error: 'Household not found.' });
    res.json(householdWealth(shares, userId));
  } catch (error) { sendError(res, error, 'Could not load household wealth.'); }
}

/** Every account the member has, with what their household sees of it. */
async function listSharesHandler(req, res) {
  const userId = currentUserId(req, res); if (!userId) return;
  try {
    const shares = await householdShares.listOwnShares(positiveId(req.params.householdId, 'household id'), userId);
    if (!shares) return res.status(404).json({ error: 'Household not found.' });
    const saved = new Map(shares.map((s) => [`${s.account_table}:${s.account_id}`, s]));
    const rows = await listAccountRows(userId);
    res.json({
      accounts: Object.entries(ACCOUNT_TABLES).flatMap(([table, [kind, list]]) => (rows[list] || []).map((row) => {
        const canShare = isShareable(row);
        const share = canShare ? saved.get(`${table}:${row.id}`) : null;
        return {
          table, id: String(row.id), kind, name: row.name || row.label, canShare,
          // Hidden from net worth counts nowhere, the household included.
          hidden: row.include_in_net_worth === false,
          level: share ? share.level : 'private',
          shareId: share ? String(share.id) : null,
          sameAs: share && share.same_as !== null ? String(share.same_as) : null,
        };
      })),
    });
  } catch (error) { sendError(res, error, 'Could not load what you share.'); }
}

async function setShareHandler(req, res) {
  const userId = currentUserId(req, res); if (!userId) return;
  try {
    const share = normalizeShare(req.params.table, req.params.accountId, bodyData(req));
    const result = await householdShares.setShare(positiveId(req.params.householdId, 'household id'), userId, share);
    if (result === 'not_found') return res.status(404).json({ error: 'Account not found.' });
    if (result === 'connected') return res.status(409).json({ error: 'Connected accounts can’t be shared yet.', code: 'connected_account' });
    if (result === 'bad_joint') return res.status(409).json({ error: 'That account can’t be matched with this one.', code: 'bad_joint' });
    res.json({ level: share.level });
  } catch (error) { sendError(res, error, 'Could not save what you share.'); }
}

async function listGrantsHandler(req, res) {
  const userId = currentUserId(req, res); if (!userId) return;
  try {
    const [outgoing, incoming] = await Promise.all([
      collaborationDb.listGrants(userId), collaborationDb.listIncomingGrants(userId),
    ]);
    res.json({ outgoing, incoming });
  } catch (error) { sendError(res, error, 'Could not load access grants.'); }
}

async function createGrantHandler(req, res) {
  const userId = currentUserId(req, res); if (!userId) return;
  try {
    const row = await collaborationDb.createGrant(userId, normalizeGrant(bodyData(req)));
    if (!row) return res.status(400).json({ error: 'You cannot grant access to yourself.' });
    res.status(201).json(row);
  } catch (error) { sendError(res, error); }
}

async function acceptGrantHandler(req, res) {
  const userId = currentUserId(req, res); if (!userId) return;
  try {
    const row = await collaborationDb.acceptGrant(positiveId(req.params.grantId, 'grant id'), userId);
    if (!row) return res.status(404).json({ error: 'Pending grant not found or expired.' });
    res.json(row);
  } catch (error) { sendError(res, error, 'Could not accept access grant.'); }
}

async function revokeGrantHandler(req, res) {
  const userId = currentUserId(req, res); if (!userId) return;
  try {
    const row = await collaborationDb.revokeGrant(userId, positiveId(req.params.grantId, 'grant id'));
    if (!row) return res.status(404).json({ error: 'Access grant not found.' });
    res.json(row);
  } catch (error) { sendError(res, error, 'Could not revoke access grant.'); }
}

async function listDocumentsHandler(req, res) {
  const userId = currentUserId(req, res); if (!userId) return;
  try { res.json(await collaborationDb.listDocuments(userId, req.query.taxYear || req.query.tax_year)); }
  catch (error) { sendError(res, error, 'Could not load supporting documents.'); }
}

async function linkDocumentHandler(req, res) {
  const userId = currentUserId(req, res); if (!userId) return;
  try {
    const data = bodyData(req);
    const row = await collaborationDb.linkDocument(userId, {
      vaultFileId: positiveId(data.vaultFileId || data.vault_file_id, 'Vault file id'),
      taxYear: data.taxYear === undefined ? data.tax_year : data.taxYear,
      documentType: data.documentType || data.document_type,
      entityType: data.entityType || data.entity_type,
      entityId: data.entityId || data.entity_id,
    });
    if (!row) return res.status(404).json({ error: 'Vault document not found.' });
    res.status(201).json(row);
  } catch (error) { sendError(res, error); }
}

async function unlinkDocumentHandler(req, res) {
  const userId = currentUserId(req, res); if (!userId) return;
  try {
    const row = await collaborationDb.unlinkDocument(userId, positiveId(req.params.documentId, 'document id'));
    if (!row) return res.status(404).json({ error: 'Supporting document not found.' });
    res.json({ ok: true });
  } catch (error) { sendError(res, error, 'Could not unlink supporting document.'); }
}

async function sharedScope(req, res, scope) {
  const requesterId = currentUserId(req, res); if (!requesterId) return null;
  const ownerId = positiveId(req.params.ownerUserId, 'owner user id');
  if (!READ_SCOPES.includes(scope)) {
    res.status(404).json({ error: 'Unknown collaboration scope.' });
    return null;
  }
  const access = await collaborationDb.getReadAccess(requesterId, ownerId, scope);
  if (!access) {
    res.status(403).json({ error: 'This read-only scope has not been granted.' });
    return null;
  }
  return { requesterId, ownerId, access };
}

// Scopes this generic route serves. tax_export has its own route (with its own
// documents rule), so it must not fall through to the documents listing here.
const GENERIC_READ_SCOPES = new Set(['overview', 'transactions', 'documents']);

async function sharedReadHandler(req, res) {
  try {
    const scope = String(req.params.scope || '').toLowerCase();
    if (!GENERIC_READ_SCOPES.has(scope)) return res.status(404).json({ error: 'Unknown collaboration scope.' });
    const context = await sharedScope(req, res, scope); if (!context) return;
    if (scope === 'overview') {
      const components = await getAssetSummary(context.ownerId);
      return res.json({ ownerUserId: context.ownerId, scope, totals: wealthTotalsFromSummary(components), components });
    }
    if (scope === 'transactions') return res.json({ ownerUserId: context.ownerId, scope, transactions: await collaborationDb.listSharedTransactions(context.ownerId, req.query.limit) });
    if (scope !== 'documents') return res.status(404).json({ error: 'Unknown collaboration scope.' });
    return res.json({
      ownerUserId: context.ownerId, scope: 'documents',
      documents: (await collaborationDb.listDocuments(context.ownerId, req.query.taxYear || req.query.tax_year)).map((document) => ({
        ...document, downloadUrl: `/api/v1/collaboration/shared/${context.ownerId}/documents/${document.id}`,
      })),
    });
  } catch (error) { sendError(res, error, 'Could not load shared financial data.'); }
}

async function sharedDocumentHandler(req, res) {
  try {
    const context = await sharedScope(req, res, 'documents'); if (!context) return;
    const document = await collaborationDb.getSharedDocument(context.ownerId, positiveId(req.params.documentId, 'document id'));
    if (!document) return res.status(404).json({ error: 'Supporting document not found.' });
    const filename = (document.filename || 'document').replace(/[^a-zA-Z0-9._-]/g, '_');
    // HEL-311: files in object storage have no bytea content; read and decrypt them.
    const content = await require('../db/vault').readContent(document);
    res.setHeader('Content-Type', document.mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(content);
  } catch (error) { sendError(res, error, 'Could not load supporting document.'); }
}

async function taxExportHandler(req, res) {
  try {
    const context = await sharedScope(req, res, 'tax_export'); if (!context) return;
    const format = String(req.query.format || 'json').toLowerCase();
    if (!['json', 'csv'].includes(format)) return res.status(400).json({ error: 'Format must be json or csv.' });
    const taxYear = Number(req.query.taxYear || req.query.tax_year);
    const taxData = await loadTaxReadyExport(context.ownerId, taxYear, {
      // Document metadata needs the separate `documents` grant.
      includeDocuments: Array.isArray(context.access.scopes) && context.access.scopes.includes('documents'),
    });
    const { tax_year, tax_year_start, tax_year_end, ...data } = taxData;
    const bundle = {
      exported_at: new Date().toISOString(), schema_version: 1,
      export_type: 'tax_ready', tax_year, tax_year_start, tax_year_end, data,
    };
    const content = serializeFinancialExport(bundle, format);
    return res.json({
      filename: `maal-tax-ready-${taxYear}.${format}`,
      mime: format === 'json' ? 'application/json' : 'text/csv',
      base64: Buffer.from(content, 'utf8').toString('base64'),
      sha256: crypto.createHash('sha256').update(content).digest('hex'),
    });
  } catch (error) { sendError(res, error, 'Could not export tax-ready data.'); }
}

async function dataPortabilityHandler(req, res) {
  const userId = currentUserId(req, res); if (!userId) return;
  try {
    const format = String(req.query.format || bodyData(req).format || 'json').toLowerCase();
    if (!['json', 'csv'].includes(format)) return res.status(400).json({ error: 'Format must be json or csv.' });
    // Same streamed, concurrency-capped export as /v1/financial-export.
    req.body = { format };
    await require('./financial-export').financialExportHandler(req, res);
  } catch (error) { sendError(res, error, 'Could not export portable data.'); }
}

async function deleteAccountHandler(req, res) {
  const userId = currentUserId(req, res); if (!userId) return;
  if (!isDeletionConfirmed(bodyData(req).confirmation)) {
    return res.status(400).json({ error: 'Type DELETE MY ACCOUNT to confirm permanent deletion.' });
  }
  try {
    // Same canonical erasure as POST /api/account/delete: cancels Stripe billing
    // first, removes Vault files from object storage, purges other sessions,
    // then deletes the user. Fails closed (nothing deleted) if bank consents,
    // billing or storage cannot be cleaned up.
    const result = await require('./account-deletion').deleteAccount(userId);
    if (!result.deleted) return req.session.destroy(() => res.status(404).json({ error: 'Account not found.' }));
    req.session.destroy((error) => {
      if (error) return res.status(500).json({ error: 'Account was deleted but the session could not be closed.' });
      res.json({ ok: true });
    });
  } catch (error) {
    if (error.code === 'billing_cancel_failed') {
      return res.status(502).json({ error: "We couldn't cancel your membership, so nothing has been deleted. Please try again, or contact support." });
    }
    if (error.code === 'bank_consent_failed') {
      return res.status(502).json({ error: "We couldn't disconnect your bank, so nothing has been deleted. Please try again, or contact support." });
    }
    if (error.code === 'storage_delete_failed') {
      return res.status(502).json({ error: "We couldn't remove your stored documents, so nothing has been deleted. Please try again, or contact support." });
    }
    sendError(res, error, 'Could not delete account.');
  }
}

module.exports = {
  listHouseholdsHandler, createHouseholdHandler, getHouseholdHandler,
  addMemberHandler, updateMemberHandler, removeMemberHandler,
  revokeHouseholdInviteHandler, listHouseholdInvitesHandler,
  acceptHouseholdInviteHandler, declineHouseholdInviteHandler, leaveHouseholdHandler,
  replaceOwnershipHandler, householdWealthHandler, listSharesHandler, setShareHandler,
  listGrantsHandler, createGrantHandler, acceptGrantHandler, revokeGrantHandler,
  listDocumentsHandler, linkDocumentHandler, unlinkDocumentHandler,
  sharedReadHandler, sharedDocumentHandler, taxExportHandler,
  dataPortabilityHandler, deleteAccountHandler,
};
