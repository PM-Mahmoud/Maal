// Advisor composer drafts live in localStorage. They are keyed by account so a
// draft written by one person is never restored for another on a shared browser.
export const LEGACY_DRAFT_PREFIX = "maal_draft_"; // pre-account keys: wiped, never restored
export const DRAFT_PREFIX = "maal_advisor_draft:";
export const AUTOSEND_PREFIX = "maal_autosend_";

export const advisorDraftKey = (accountId, threadId) =>
  `${DRAFT_PREFIX}${encodeURIComponent(accountId)}:${encodeURIComponent(threadId)}`;

// The unfinished Zakat calculation lives in sessionStorage, keyed the same way.
export const ZAKAT_DRAFT_PREFIX = "maal.zakat.draft.";
export const zakatDraftKey = (accountId) => `${ZAKAT_DRAFT_PREFIX}v2:${encodeURIComponent(accountId)}`;

/** Remove every key that starts with one of the prefixes. Storage errors are ignored. */
export function clearStoredKeys(storage, ...prefixes) {
  try {
    for (const key of Object.keys(storage)) {
      if (prefixes.some((prefix) => key.startsWith(prefix))) storage.removeItem(key);
    }
  } catch { /* storage unavailable */ }
}
